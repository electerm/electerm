const resolveClientImport = require('./resolve-client-import')
// Load the real preference definitions and validation in the sync store tests.
// The renderer constants import image assets, and Node needs explicit extensions.
module.exports = function resolvePageSettings (name, context, next) {
  const parent = context.parentURL || ''
  const stub = source => ({ url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true })
  if (parent.endsWith('/setting-panel/page-settings.js')) {
    if (name === 'antd/es/locale/en_US') {
      const { Form } = require('antd/lib/locale/en_US').default
      return stub('export default ' + JSON.stringify({ Form }))
    }
    if (name === '../../common/constants') {
      return stub("export const rendererTypes = { dom: 'dom', webGL: 'webGL' }, terminalTypes = []")
    }
    if (name.startsWith('../../common/')) return resolveClientImport(name, context, next)
  }
  if (name === './constants' && /\/common\/(setting-options|left-sidebar-icon-defs)\.js$/.test(parent)) {
    return stub('export const isWin = false, webAppHiddenSettings = [], settingMap = {}, noTerminalBgValue = "", textTerminalBgValue = "", terminalRemoteLabel = ""')
  }
  return next(name, context)
}
