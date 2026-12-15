void setGateOpen(bool open) {
  static bool attached = false;
  if (!attached) attached = ledcAttach(SERVO_PIN, 50, 14);
  const uint32_t pulseUs = open ? GATE_OPEN_US : GATE_CLOSED_US;
  if (!attached || !ledcWrite(SERVO_PIN, (pulseUs * 16384UL + 10000UL) / 20000UL)) {
    return;
  }
  gateOpen = open;
  gateKnown = true;
  outputsChanged = true;
}

void setFanOn(bool on) {
  const bool high = RELAY_ACTIVE_LOW ? !on : on;
  digitalWrite(RELAY_PIN, high ? HIGH : LOW);
  fanOn = on;
  outputsChanged = true;
}
