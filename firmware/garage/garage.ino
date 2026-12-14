#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <driver/gpio.h>
#include "secrets.h"

constexpr uint8_t SERVO_PIN = 14;
constexpr uint8_t TRIG_PIN = 8;
constexpr uint8_t ECHO_PIN = 9;  // BOOT, dùng chia áp nếu ECHO là 5 V.
constexpr uint8_t RELAY_PIN = 2;
constexpr uint8_t PHOTO_PIN = 3;
constexpr uint8_t DHT_PIN = 4;
constexpr uint8_t LIGHT_PIN = 15;
constexpr uint16_t DARK_ON = 1200;
constexpr uint16_t BRIGHT_OFF = 1800;
constexpr bool DARK_READS_LOW = true;
constexpr char GATE_TOPIC[] = "parking/entry/gate";
constexpr char ENV_TOPIC[] = "parking/basement/env";
constexpr char STATUS_TOPIC[] = "parking/device/status";
constexpr char OUTPUT_TOPIC[] = "parking/device/outputs";
DHT dht(DHT_PIN, DHT11);
bool fanOn = false, lightOn = false, gateOpen = false, gateKnown = false;
bool outputsChanged = true;
constexpr bool RELAY_ACTIVE_LOW = false;
constexpr char DISTANCE_TOPIC[] = "parking/entry/distance";
constexpr float CAR_THRESHOLD_CM = 30.0f; // Điều chỉnh theo vị trí lắp cảm biến.
constexpr uint32_t DISTANCE_INTERVAL_MS = 1000;
constexpr char FAN_TOPIC[] = "parking/basement/fan";
constexpr uint32_t MQTT_RETRY_MS = 5000;

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

void onMessage(char* topic, byte* payload, unsigned int length) {
  const bool gate = strcmp(topic, GATE_TOPIC) == 0;
  if (!gate && strcmp(topic, FAN_TOPIC) != 0) return;

  JsonDocument message;
  if (deserializeJson(message, payload, length)) {
    Serial.println("Bo qua: JSON khong hop le");
    return;
  }
  if (gate) {
    if (message["gate"] == "OPEN") setGateOpen(true);
    else if (message["gate"] == "CLOSE") setGateOpen(false);
    else Serial.println("Lenh barie khong hop le");
  } else if (message["fan"] == "ON") {
    setFanOn(true);
  } else if (message["fan"] == "OFF") {
    setFanOn(false);
  } else {
    Serial.println("Bo qua: fan phai la ON hoac OFF");
  }
}

void setup() {
  gpio_set_level(static_cast<gpio_num_t>(RELAY_PIN), RELAY_ACTIVE_LOW ? HIGH : LOW);
  pinMode(RELAY_PIN, OUTPUT);
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  pinMode(ECHO_PIN, INPUT);
  pinMode(PHOTO_PIN, INPUT);
  analogReadResolution(12);
  pinMode(LIGHT_PIN, OUTPUT);
  digitalWrite(LIGHT_PIN, LOW);
  dht.begin();
  setFanOn(false);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  mqtt.setServer(MQTT_HOST, 1883);
  mqtt.setCallback(onMessage);
  mqtt.setSocketTimeout(3);
  Serial.println("Dang ket noi Wi-Fi...");
}

void serviceMqtt() {
  static uint32_t lastAttempt = 0;
  static bool retryNow = true;
  static uint32_t lastWifiRetry = 0;
  if (WiFi.status() != WL_CONNECTED) {
    if (!retryNow) wifiClient.stop();
    retryNow = true;
    if (millis() - lastWifiRetry >= 15000) {
      lastWifiRetry = millis();
      Serial.println("Dang thu lai Wi-Fi...");
      WiFi.reconnect();
    }
    return;
  }
  if (mqtt.connected()) {
    mqtt.loop();
    return;
  }

  const uint32_t now = millis();
  if (!retryNow && now - lastAttempt < MQTT_RETRY_MS) return;
  retryNow = false;
  lastAttempt = now;

  const String clientId = String("garage-c6-") + WiFi.macAddress();
  if (!mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASSWORD, STATUS_TOPIC, 0, true, "{\"online\":false}")) {
    Serial.printf("MQTT %s:1883 loi %d; thu lai sau 5 giay\n", MQTT_HOST, mqtt.state());
    return;
  }
  if (!mqtt.subscribe(FAN_TOPIC) || !mqtt.subscribe(GATE_TOPIC)) {
    Serial.println("Gui yeu cau subscribe that bai; se ket noi lai");
    mqtt.disconnect();
    return;
  }
  mqtt.publish(STATUS_TOPIC, "{\"online\":true}", true);
  outputsChanged = true;
  Serial.printf("MQTT san sang: %s va %s\n", FAN_TOPIC, GATE_TOPIC);
}

void loop() {
  serviceMqtt();
  updateSensors();
  if (outputsChanged && mqtt.connected()) {
    JsonDocument state;
    state["fan"] = fanOn ? "ON" : "OFF";
    state["light"] = lightOn;
    if (gateKnown) state["gate"] = gateOpen ? "OPEN" : "CLOSE";
    char buf[96];
    serializeJson(state, buf, sizeof(buf));
    outputsChanged = !mqtt.publish(OUTPUT_TOPIC, buf, false);
  }
  delay(1);
}
