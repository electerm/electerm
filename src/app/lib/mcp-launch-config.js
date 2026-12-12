const { constants, promises: fs } = require('fs')
const { isIP } = require('net')
const { widgetInfo } = require('../widgets/widget-mcp-server')

async function readMcpConfig (path) {
  // A pipe or device supplied by mistake must not hang desktop startup.
  const file = await fs.open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  let config
  try {
    if (!(await file.stat()).isFile()) throw new Error('Expected a regular MCP config file')
    const json = await file.readFile('utf8')
    try {
      config = JSON.parse(json)
    } catch {
      // SyntaxError can quote nearby input, including the API key.
      throw new Error('Expected valid JSON in the MCP config file')
    }
  } finally {
    await file.close()
  }

  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('Expected a JSON object of MCP widget options')
  }
  for (const [name, value] of Object.entries(config)) {
    const field = widgetInfo.configs.find(field => field.name === name)
    if (!field) throw new Error('Unrecognized MCP widget option')
    if (name === 'autoRun') throw new Error('Set autoRun in the widget UI. --mcp applies to one launch.')
    if (typeof value !== typeof field.default) throw new Error(`Invalid type for MCP option ${name}`)
    if (field.type === 'number' && (!Number.isSafeInteger(value) || value < 1)) {
      throw new Error(`Expected a positive integer for MCP option ${name}`)
    }
    if (name === 'commandBlacklist' || name === 'commandWhitelist') {
      try {
        for (const line of value.split('\n')) RegExp(line.trim())
      } catch {
        throw new Error(`Invalid regular expression in MCP option ${name}`)
      }
    }
  }
  if (config.port > 65535) throw new Error('MCP port must be between 1 and 65535')
  if (config.host !== undefined && config.host !== 'localhost' &&
    config.host !== '::1' && !(isIP(config.host) === 4 && config.host.startsWith('127.'))) {
    throw new Error('MCP startup host must be a loopback address')
  }
  if (config.apiKey !== undefined) config.apiKey = config.apiKey.trim()
  return config
}

module.exports = { readMcpConfig }
