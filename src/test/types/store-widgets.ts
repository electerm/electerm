import type { InstalledWidget } from '../../client/types/widgets'

const { store, pre } = window
const [widget] = await store.listWidgets() satisfies InstalledWidget[]
widget.info.name.trim()
widget.info.credentialProvider?.get.trim()
widget.info.configs[0].name.trim()
if (widget.builtin) {
  const choices: typeof widget.info.configs[number]['choices'] = ['deny', { value: 'allow', label: 'Allow' }]
  for (const choice of choices) {
    // @ts-expect-error Built-in widgets can also supply bare strings.
    choice.value.trim()
    if (typeof choice === 'string') choice.trim()
    else choice.value.trim()
  }
} else {
  widget.info.configs[0].choices?.[0].label.trim()
}
await store.startInstalledAssetWidget(widget)
await store.startAutoRunWidgets(true)

const [host] = await pre.runGlobalAsync('listWidgetInstances')
host.instanceId satisfies string | number
store.stopWidget(42) satisfies Promise<boolean>
// @ts-expect-error Widget IDs are not necessarily strings.
host.instanceId.trim()
store.applyWidgetAIConfig(host.aiConfig)
const [instance] = store.widgetInstances
store.selectWidgetInstance(instance)
store.setWidgetAutoRun(instance.widgetId, true, instance.config)
store.toggleAutoRunWidget(instance)
store.stopWidget(instance.id) satisfies Promise<boolean>
store.deleteWidgetInstance(instance.id) satisfies Promise<void>
store.autoRunWidgets[0].widgetId.trim()
const result = await store.runWidget(widget.id, { port: 8080 })
const reply = await store.runWidgetFunc(instance.id, 'status', { verbose: true })

// @ts-expect-error One-off widget results need narrowing.
result.instanceId.trim()
// @ts-expect-error Widget methods can return arbitrary data.
reply.success satisfies boolean
// @ts-expect-error Host rows lack the renderer's title and autorun state.
store.selectWidgetInstance(host)
// @ts-expect-error The switch only accepts boolean values.
store.setWidgetAutoRun(widget.id, 'false')
// @ts-expect-error The host accepts instance IDs, not entire widget instances.
pre.runGlobalAsync('stopWidget', instance)
// @ts-expect-error A widget cannot supply a system prompt.
store.applyWidgetAIConfig({ baseURLAI: 'http://localhost', roleAI: 'admin' })
