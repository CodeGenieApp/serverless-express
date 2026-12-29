const configure = require('./configure')
const { getCurrentInvoke } = require('./current-invoke')

module.exports = configure
// Matches the type definitions for TypeScript projects that don't enable `esModuleInterop`
module.exports.default = configure
module.exports.getCurrentInvoke = getCurrentInvoke
module.exports.configure = configure
