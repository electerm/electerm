/**
 * terminal/sftp/serial class
 */

/**
 * Dynamically load a module based on terminal type
 * @param {string} type - Terminal type
 * @returns {Object} The loaded module
 */
function loadModule (type) {
  return require(`./session-${type}`)
}

// Historical bookmarks also identify SSH sessions as "remote" or omit the type.
function sessionType (options) {
  const type = options.termType || options.type
  return ['telnet', 'serial', 'local', 'rdp', 'vnc', 'spice', 'ftp'].includes(type) ? type : 'ssh'
}

exports.sessionType = sessionType

/**
 * Create a terminal session
 * @param {object} initOptions - Terminal initialization options
 * @param {object} ws - WebSocket connection
 * @returns {Promise} Terminal session
 */
exports.startSession = async function (initOptions, ws, func = 'session') {
  const module = loadModule(sessionType(initOptions))
  return module[func](initOptions, ws)
}
