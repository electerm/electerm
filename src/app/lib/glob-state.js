// src/app/lib/global-state.js

class GlobalState {
  constructor () {
    this._state = {
      win: null,
      config: {},
      serverInited: false,
      quitting: false,
      timer: null,
      childPid: null,
      app: null,
      rawArgs: null,
      loadTime: null,
      initTime: null,
      serverPort: null,
      isSecondInstance: false,
      pendingDeepLink: null,
      pendingVvFile: null
    }
  }

  get (key) {
    return this._state[key]
  }

  set (key, value) {
    this._state[key] = value
  }

  update (key, updates) {
    this._state[key] = { ...this._state[key], ...updates }
  }
}

module.exports = new GlobalState()
