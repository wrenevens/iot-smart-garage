// Keep the user's palette, credentials and existing runtime settings.
const path = require('node:path')
const fs = require('node:fs')
const userDir = path.join(require('node:os').homedir(), '.node-red')
const file = path.join(userDir, 'settings.js')
const base = fs.existsSync(file) ? require(file) : {}
module.exports = {
  ...base,
  userDir,
  functionGlobalContext: {
    ...base.functionGlobalContext,
    garageDashboard: require('./dashboard.cjs').createDashboard(),
    garageBackend: require('./backend.cjs').createBackend(),
    garageChat: require('./chat.cjs'),
  },
}
