const { contract } = require('../ai/model/ridge_temperature_metadata.json')

module.exports = {
  overheatThresholdC: 38,
  forecastStepMinutes: contract.step_minutes,
}
