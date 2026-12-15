// Đo khoảng cách từ HC-SR04 đến vật cản, đơn vị cm.
float readDistanceCm() {
  // Đưa TRIG về LOW rồi phát xung HIGH 10 µs để bắt đầu một lần đo.
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);

  // Đo thời gian ECHO ở mức HIGH. Nếu hết 30.000 µs (30 ms) mà
  // chưa nhận đủ một xung, pulseIn trả về 0 để báo lỗi cho updateSensors.
  const unsigned long echoUs = pulseIn(ECHO_PIN, HIGH, 30000UL);
  // Âm thanh đi khoảng 0,0343 cm mỗi µs. Chia 2 vì sóng đi tới vật rồi quay về.
  return echoUs * 0.0343f / 2.0f;
}

// ESP32 tự điều khiển đèn ngay cả khi mất kết nối MQTT.
void updateLight(uint32_t now) {
  // Đọc quang trở mỗi 250 ms.
  static uint32_t lastRead = 0;
  if (now - lastRead < 250) return;
  lastRead = now;

  const int raw = analogRead(PHOTO_PIN);
  const bool wasOn = lightOn;

  if (raw > DARK_THRESHOLD) {
    digitalWrite(LIGHT_PIN, HIGH);  // Bật đèn
    lightOn = true;
  } else {
    digitalWrite(LIGHT_PIN, LOW);   // Tắt đèn
    lightOn = false;
  }

  // Chỉ báo cho MQTT khi đèn đổi trạng thái.
  if (lightOn != wasOn) {
    outputsChanged = true;
  }
}

// Đọc nhiệt độ (°C) và độ ẩm (%) từ DHT11 rồi gửi cho Node-RED qua MQTT.
void updateEnvironment(uint32_t now) {
  // Lần đầu đọc sau 2,5 giây kể từ khi khởi động. Các lần sau tùy kết quả gửi.
  static uint32_t last = 0, interval = 2500;
  if (now - last < interval) return;
  last = now;
  // Đặt trước chu kỳ thử lại 5 giây để xử lý cả lỗi đọc và lỗi gửi.
  interval = 5000;
  const float temp = dht.readTemperature(), hum = dht.readHumidity();
  // Bỏ mẫu nếu cảm biến trả về NaN, vô cực hoặc độ ẩm ngoài 0–100%.
  if (!isfinite(temp) || !isfinite(hum) || hum < 0 || hum > 100) {
    return;
  }
  // snprintf tạo chuỗi JSON trong buf. %.1f giữ một chữ số sau dấu thập phân.
  // Ví dụ {"temp":31.5,"hum":70.0,"source":"dht11"}
  char buf[100];
  snprintf(buf, sizeof(buf), "{\"temp\":%.1f,\"hum\":%.1f,\"source\":\"dht11\"}", temp, hum);
  // Chỉ gọi publish khi đã kết nối. false là không giữ lại bản tin (retain).
  // ENV_TOPIC là parking/basement/env. Gửi thành công thì chờ 1 phút mới đọc tiếp.
  const bool sent = mqtt.connected() && mqtt.publish(ENV_TOPIC, buf, false);
  if (sent) interval = 60000;
}

// loop() gọi hàm này liên tục. Mỗi cảm biến tự kiểm tra đã đến lúc đọc chưa.
void updateSensors() {
  static uint32_t lastRead = 0;
  // millis() trả về số mili giây từ khi ESP32 khởi động.
  const uint32_t now = millis();
  updateLight(now);
  updateEnvironment(now);

  // Chỉ phần đo khoảng cách bên dưới mới bị giới hạn ở một lần mỗi giây.
  if (now - lastRead < DISTANCE_INTERVAL_MS) return;
  lastRead = now;

  const float cm = readDistanceCm();
  JsonDocument data;
  if (cm >= 2.0f && cm <= 400.0f) {
    // Làm tròn đến 0,1 cm trước khi so với ngưỡng phát hiện xe.
    const float rounded = roundf(cm * 10.0f) / 10.0f;
    data["distance"] = rounded;
    // Từ 30 cm trở xuống thì báo có xe. Cờ này không tự mở barie.
    data["has_car"] = rounded <= CAR_THRESHOLD_CM;
  } else {
    // null nghĩa là chưa biết có xe hay không. false mới là cổng trống.
    // no_echo là thiếu xung phản hồi, out_of_range là ngoài khoảng 2–400 cm.
    data["distance"] = nullptr;
    data["has_car"] = nullptr;
    data["error"] = cm == 0 ? "no_echo" : "out_of_range";
  }
  data["source"] = "hc-sr04";
  // Chuyển đối tượng JSON thành chuỗi để gửi lên parking/entry/distance.
  // Ví dụ {"distance":25.3,"has_car":true,"source":"hc-sr04"}
  char payload[128];
  serializeJson(data, payload, sizeof(payload));
  if (mqtt.connected()) mqtt.publish(DISTANCE_TOPIC, payload, false);
}
