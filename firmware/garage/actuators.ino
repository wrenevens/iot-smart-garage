void setGateOpen(bool open) {
  static bool attached = false;
  if (!attached) attached = ledcAttach(SERVO_PIN, 50, 14);
  const uint32_t pulseUs = open ? 2000 : 1000;
  if (!attached || !ledcWrite(SERVO_PIN, (pulseUs * 16384UL + 10000UL) / 20000UL)) {
    Serial.println("Servo: loi PWM");
    return;
  }
  gateOpen = open;
  gateKnown = true;
  outputsChanged = true;
  Serial.printf("Barie: %s\n", open ? "OPEN" : "CLOSE");
}

void setFanOn(bool on) {
  const bool high = RELAY_ACTIVE_LOW ? !on : on;
  digitalWrite(RELAY_PIN, high ? HIGH : LOW);
  fanOn = on;
  outputsChanged = true;
  Serial.println(on ? "Quat: ON" : "Quat: OFF");
}
