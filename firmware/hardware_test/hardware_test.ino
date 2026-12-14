// ESP32-C6 Super Mini | Arduino-ESP32 3.x/4.x | Serial Monitor 115200
// Cài DHT sensor library (Adafruit) và Adafruit Unified Sensor.
// Test riêng, không cần Wi-Fi, MQTT hoặc secrets.h.
#include <DHT.h>
#include <driver/gpio.h>

constexpr uint8_t SERVO_PIN = 14;
constexpr uint8_t TRIG_PIN = 8;
constexpr uint8_t ECHO_PIN = 9;  // BOOT, dùng chia áp nếu ECHO là 5 V.
constexpr uint8_t RELAY_PIN = 2;
constexpr uint8_t PHOTO_PIN = 3;  // AO của module 3V3 hoặc điểm giữa LDR và 10k
constexpr uint8_t DHT_PIN = 4;
constexpr uint8_t LIGHT_PIN = 15; // LED rời nối tiếp 330 ohm
constexpr bool RELAY_ACTIVE_LOW = false;  // true nếu module ghi LOW trigger

DHT dht(DHT_PIN, DHT11);
bool relayOn = false;
bool servoAttached = false;
uint32_t relayStart = 0;
uint32_t lastSample = 0;

void setRelay(bool on) {
  digitalWrite(RELAY_PIN, (on != RELAY_ACTIVE_LOW) ? HIGH : LOW);
  relayOn = on;
  if (on) relayStart = millis();
  Serial.println(on ? "Relay: lenh BAT 3 giay" : "Relay: lenh TAT");
}

// Góc barie tính từ vị trí nằm ngang. Chỉnh hai mốc theo cách gắn tay servo.
constexpr int GATE_DOWN_US = 1000;
constexpr int GATE_UP_US = 2000;

void testServo(int angle) {
  angle = constrain(angle, 0, 90);
  const uint32_t pulseUs = map(angle, 0, 90, GATE_DOWN_US, GATE_UP_US);
  // SG90 dùng chu kỳ 20 ms (50 Hz). Thử quanh vị trí giữa, tránh ép hai đầu.
  if (!servoAttached) servoAttached = ledcAttach(SERVO_PIN, 50, 14);
  const uint32_t duty = (pulseUs * 16384UL + 10000UL) / 20000UL;
  if (!servoAttached || !ledcWrite(SERVO_PIN, duty)) {
    Serial.println("Servo: khong tao duoc PWM");
    return;
  }
  Serial.printf("Barie: muc tieu %d do (%lu us)\n", angle, (unsigned long)pulseUs);
}

void stopOutputs() {
  setRelay(false);
  digitalWrite(LIGHT_PIN, LOW);
  if (servoAttached) {
    ledcDetach(SERVO_PIN);
    servoAttached = false;
    pinMode(SERVO_PIN, OUTPUT);
    digitalWrite(SERVO_PIN, LOW);
  }
  Serial.println("LED tat, da ngat xung servo.");
}

void printHelp() {
  Serial.println("\n--- TEST ESP32-C6 ---");
  Serial.println("a / s / d : barie 0 (ha) / 45 / 90 (nang) do");
  Serial.println("r : bat relay 3 giay | 0 : tat relay");
  Serial.println("1 / 2 : bat / tat LED roi");
  Serial.println("x : tat relay, LED va ngat xung servo | ? : huong dan");
  Serial.println("Cam bien tu dong in ket qua moi 2.5 giay.");
}

void readSensors() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  const unsigned long echoUs = pulseIn(ECHO_PIN, HIGH, 30000UL);
  if (echoUs == 0) {
    Serial.print("HC-SR04: khong co echo");
  } else {
    const float cm = echoUs * 0.0343f / 2.0f;
    Serial.printf("HC-SR04: %.1f cm", cm);
    if (cm < 2 || cm > 400) Serial.print(" (ngoai tam do)");
  }

  Serial.printf(" | LDR: %d/4095", analogRead(PHOTO_PIN));
  const float humidity = dht.readHumidity();
  const float temp = dht.readTemperature();
  if (isnan(temp) || isnan(humidity)) {
    Serial.println(" | DHT11: loi doc, kiem tra DATA, nguon va dien tro keo len");
  } else {
    Serial.printf(" | DHT11: %.1f C, %.1f %%\n", temp, humidity);
  }
}

void setup() {
  // Đặt mức tắt trước khi bật ngõ ra. Thử relay khi chưa nối tải.
  gpio_set_level(static_cast<gpio_num_t>(RELAY_PIN), RELAY_ACTIVE_LOW ? 1 : 0);
  pinMode(RELAY_PIN, OUTPUT);
  pinMode(TRIG_PIN, OUTPUT);
  digitalWrite(TRIG_PIN, LOW);
  pinMode(ECHO_PIN, INPUT);
  pinMode(PHOTO_PIN, INPUT);
  analogReadResolution(12);
  pinMode(LIGHT_PIN, OUTPUT);
  digitalWrite(LIGHT_PIN, LOW);
  pinMode(SERVO_PIN, OUTPUT);
  digitalWrite(SERVO_PIN, LOW);
  dht.begin();
  Serial.begin(115200);
  delay(1200);
  printHelp();
  lastSample = millis();
}

void loop() {
  if (Serial.available()) {
    switch (Serial.read()) {
      case 'a': testServo(0); break;
      case 's': testServo(45); break;
      case 'd': testServo(90); break;
      case 'r': setRelay(true); break;
      case '0': setRelay(false); break;
      case '1': digitalWrite(LIGHT_PIN, HIGH); Serial.println("LED: BAT"); break;
      case '2': digitalWrite(LIGHT_PIN, LOW); Serial.println("LED: TAT"); break;
      case 'x': stopOutputs(); break;
      case '?': printHelp(); break;
    }
  }
  if (relayOn && millis() - relayStart >= 3000) setRelay(false);
  if (millis() - lastSample >= 2500) {
    lastSample = millis();
    readSensors();
  }
  delay(2);
}
