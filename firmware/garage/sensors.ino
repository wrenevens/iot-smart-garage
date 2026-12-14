// HC-SR04: thời gian phản hồi là thời gian sóng đi và về.
float readDistanceCm() {
  digitalWrite(TRIG_PIN, LOW);
  delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  const unsigned long echoUs = pulseIn(ECHO_PIN, HIGH, 30000UL);
  return echoUs * 0.0343f / 2.0f;
}

void updateLight(uint32_t now) {
  static uint32_t last = 0, logAt = 0;
  if (now - last < 250) return;
  last = now;
  const int raw = analogRead(PHOTO_PIN);
  const int value = DARK_READS_LOW ? raw : 4095 - raw;
  const bool next = lightOn ? value < BRIGHT_OFF : value <= DARK_ON;
  if (next != lightOn) {
    lightOn = next;
    digitalWrite(LIGHT_PIN, next ? HIGH : LOW);
    outputsChanged = true;
  }
  if (now - logAt >= 2500) {
    logAt = now;
    Serial.printf("LDR: %d | LED GPIO15: %s\n", raw, lightOn ? "ON" : "OFF");
  }
}

void updateEnvironment(uint32_t now) {
  static uint32_t last = 0, interval = 2500;
  if (now - last < interval) return;
  last = now;
  interval = 5000;  // Thử lại nếu lỗi hoặc chưa kết nối
  const float temp = dht.readTemperature(), hum = dht.readHumidity();
  if (!isfinite(temp) || !isfinite(hum) || hum < 0 || hum > 100) {
    Serial.println("DHT11: loi doc");
    return;
  }
  char buf[100];
  snprintf(buf, sizeof(buf), "{\"temp\":%.1f,\"hum\":%.1f,\"source\":\"dht11\"}", temp, hum);
  const bool sent = mqtt.connected() && mqtt.publish(ENV_TOPIC, buf, false);
  if (sent) interval = 60000;
  Serial.printf("[%s] %s %s\n", sent ? "TX" : "MQTT loi", ENV_TOPIC, buf);
}

void updateSensors() {
  static uint32_t lastRead = 0;
  const uint32_t now = millis();
  updateLight(now);
  updateEnvironment(now);
  if (now - lastRead < DISTANCE_INTERVAL_MS) return;
  lastRead = now;

  const float cm = readDistanceCm();
  JsonDocument data;
  if (cm >= 2.0f && cm <= 400.0f) {
    const float rounded = roundf(cm * 10.0f) / 10.0f;
    data["distance"] = rounded;
    data["has_car"] = rounded <= CAR_THRESHOLD_CM;
  } else {
    // Không biến mất tín hiệu thành xe ở 0 cm hoặc báo cổng trống.
    data["distance"] = nullptr;
    data["has_car"] = nullptr;
    data["error"] = cm == 0 ? "no_echo" : "out_of_range";
  }
  data["source"] = "hc-sr04";
  char payload[128];
  serializeJson(data, payload, sizeof(payload));
  const bool sent = mqtt.connected() && mqtt.publish(DISTANCE_TOPIC, payload, false);
  Serial.printf("[%s] %s %s\n", sent ? "TX" : "MQTT loi", DISTANCE_TOPIC, payload);
}
