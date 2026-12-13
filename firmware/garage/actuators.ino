void setGateOpen(bool open) {
  // parking/entry/gate: OPEN hoặc CLOSE -> servo SG90.
}

void setFanOn(bool on) {
  const bool high = RELAY_ACTIVE_LOW ? !on : on;
  digitalWrite(RELAY_PIN, high ? HIGH : LOW);
  Serial.println(on ? "Quat: ON" : "Quat: OFF");
}
