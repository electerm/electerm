import { getOrCreateApiKey, rememberApiKey, withPersistedApiKeys } from '../../client/common/widget-api-key.ts'
import { rememberedValues, rememberValues } from '../../client/common/widget-form-memory.ts'
import { localizeWidgetInfo, sanitizeWidgetI18n } from '../../client/common/widget-i18n.ts'
import { installRegistryWidget, loadWidgetRegistry, registrySourceUrl } from '../../client/common/widget-registry.ts'

const fields = [{ name: 'host' }, { name: 'key', showGenerator: true }] as const
rememberValues('server', fields, { host: 'localhost' })
const values = rememberedValues('server', fields)
// @ts-expect-error A remembered field needs narrowing before use.
values.host.trim()
const config = withPersistedApiKeys('server', fields, values)
rememberApiKey('server', 'key', getOrCreateApiKey('server', 'key', config.key))
// @ts-expect-error Only a string can be stored as an API key.
rememberApiKey('server', 'key', 123)
// @ts-expect-error Each field needs a storage name.
rememberValues('server', [{ type: 'password' }], {})

declare const input: unknown
const i18n = sanitizeWidgetI18n(input)
i18n.zh_cn?.configs?.host?.choices?.all?.trim()
// @ts-expect-error Translations cannot change a field's behavior.
i18n.zh_cn?.configs?.host?.showGenerator satisfies boolean | undefined
const localized = localizeWidgetInfo({ id: 'server', name: 'Server', configs: fields, i18n } as const)
localized.id satisfies 'server'
// @ts-expect-error The translated name can differ from the original literal.
localized.name satisfies 'Server'

const form = localizeWidgetInfo({
  name: 'Example',
  configs: [
    {
      type: 'file',
      name: 'source',
      label: 'Source',
      default: 'demo.txt',
      required: true,
      filters: [{ name: 'Text', extensions: ['txt'] }]
    },
    { type: 'select', name: 'mode', choices: [{ value: 'all', label: 'All' }] }
  ]
} as const)
form.name.trim()
const [file, mode] = form.configs
file.default.trim()
file.required satisfies true
file.filters[0].extensions[0] satisfies 'txt'
mode.choices[0].value satisfies 'all'
// @ts-expect-error Translated config labels may differ from their original literals.
file.label satisfies 'Source'
// @ts-expect-error Choice labels can also change.
mode.choices[0].label satisfies 'All'

const { widgets, revocations } = await loadWidgetRegistry()
const widget = widgets[0]
registrySourceUrl(widget).trim()
widget.fileCount.toFixed()
widget.tags.map(tag => tag.trim())
revocations[0].reason.trim()
// @ts-expect-error Browsing the index does not fetch file manifests.
widget.files satisfies unknown[]
// @ts-expect-error Installing requires the full record, including the file list.
window.pre.runGlobalAsync('importWidgetFromRegistry', widget, false)
const reply = await installRegistryWidget(widget.id)
if (reply.needOverwrite) {
  reply.source.trim()
  // @ts-expect-error An overwrite prompt is not a successful installation.
  reply.success satisfies true
} else {
  reply.success satisfies true
}
