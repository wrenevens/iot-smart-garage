// ESP32-C6 Super Mini. Mở file này trong Arduino IDE.
void setup() {
  Serial.begin(115200);
  // Khởi tạo chân theo sơ đồ lắp thật, rồi kết nối Wi-Fi và MQTT.
}

void loop() {
  // Duy trì kết nối MQTT và xử lý lệnh đến trước khi đọc cảm biến.
  updateSensors();
}
