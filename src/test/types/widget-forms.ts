import { configInitialValues } from '../../client/components/widgets/config-fields'
import { isRecord, widgetActionResult, widgetAIConfigFromResult } from '../../client/components/widgets/widget-result'

const values = configInitialValues([
  { name: 'mode', choices: ['deny', { value: 'allow', label: 'Allow' }] },
  { name: 'path', type: 'file', required: true, filters: [{ name: 'Text', extensions: ['txt'] }] }
])
// @ts-expect-error A manifest default can be any widget value.
values.mode.trim()
// @ts-expect-error Native filters take a list of extensions.
configInitialValues([{ name: 'path', filters: [{ name: 'Text', extensions: 'txt' }] }])

const reply = await window.pre.runGlobalAsync('callWidgetFunc', 'demo', 'run', values)
widgetAIConfigFromResult(reply)?.baseURLAI.trim()
// @ts-expect-error A widget can return a scalar in place of a result object.
widgetActionResult(reply)
if (isRecord(reply)) {
  const view = widgetActionResult(reply)
  view.messageType satisfies 'success' | 'warning' | 'error' | 'info'
  view.table?.rowButtons[0].action?.trim()
  const row = view.table?.rows[0]
  if (row) {
    const value = Array.isArray(row) ? row[0] : row.name
    // @ts-expect-error Cell contents are supplied by the widget.
    value.trim()
  }
  // @ts-expect-error Secret details do not have to be strings.
  view.details[0].value.trim()
}
