// Load the same validation templates through Ant Design's Node entry point.
module.exports = function resolvePageSettings (name, context, next) {
  const parent = context.parentURL || ''
  if (parent.endsWith('/setting-panel/page-settings.ts') && name === 'antd/es/locale/en_US') {
    const { Form } = require('antd/lib/locale/en_US').default
    const source = 'export default ' + JSON.stringify({ Form })
    return { url: 'data:text/javascript,' + encodeURIComponent(source), shortCircuit: true }
  }
  return next(name, context)
}
