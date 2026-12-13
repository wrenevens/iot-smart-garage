#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <driver/gpio.h>
#include "secrets.h"

constexpr uint8_t RELAY_PIN = 8;
constexpr bool RELAY_ACTIVE_LOW = false;
constexpr char FAN_TOPIC[] = "parking/basement/fan";
constexpr uint32_t MQTT_RETRY_MS = 5000;

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

void onMessage(char* topic, byte* payload, unsigned int length) {
  if (strcmp(topic, FAN_TOPIC) != 0) return;

  JsonDocument message;
  if (deserializeJson(message, payload, length)) {
    Serial.println("Bo qua: JSON khong hop le");
    return;
  }
  if (message["fan"] == "ON") {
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
  if (!mqtt.connect(clientId.c_str(), MQTT_USER, MQTT_PASSWORD)) {
    Serial.printf("MQTT %s:1883 loi %d; thu lai sau 5 giay\n", MQTT_HOST, mqtt.state());
    return;
  }
  if (!mqtt.subscribe(FAN_TOPIC)) {
    Serial.println("Gui yeu cau subscribe that bai; se ket noi lai");
    mqtt.disconnect();
    return;
  }
  Serial.printf("MQTT san sang: %s\n", FAN_TOPIC);
}

void loop() {
  serviceMqtt();
  updateSensors();
  delay(1);
}
