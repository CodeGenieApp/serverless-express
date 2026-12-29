const { AsyncLocalStorage } = require('async_hooks')

// Several invocations can be in flight in the same process (e.g. Azure Functions), so each one
// gets its own store rather than sharing module-level state.
const currentInvokeStorage = new AsyncLocalStorage()

function getCurrentInvoke () {
  return currentInvokeStorage.getStore() || {}
}

function runWithCurrentInvoke ({ event, context }, callback) {
  return currentInvokeStorage.run({ event, context }, callback)
}

module.exports = {
  getCurrentInvoke,
  runWithCurrentInvoke
}
