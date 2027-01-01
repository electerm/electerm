import {
  namedOptions, pageSettings, resolveField, select, validateValue, type SettingField
} from '../../client/components/setting-panel/page-settings.ts'

const catalog = pageSettings()
catalog satisfies Record<string, SettingField>
catalog.cursorBlink.type satisfies 'boolean'
catalog.customCss.type satisfies 'string'
catalog.scrollback.type satisfies 'integer'
catalog.theme.options()[0].appearance satisfies 'dark' | 'light'
catalog.language.options()[0].value.toUpperCase()
catalog.fontFamily.suggestions()[0].toUpperCase()
catalog.leftSideBarIcons.options.push('remoteHost')
const language = resolveField(catalog.language)
language.reloadRequired satisfies true
declare const input: unknown
validateValue('language', input, language)
validateValue('autoSyncInterval', input, { type: 'number', options: [{ value: 0, label: 'On change' }] })
select(() => namedOptions(window.store.workspaces))
// @ts-expect-error The catalog lists only settings exposed by the editor.
resolveField(catalog.syncSetting)
// @ts-expect-error Resolving the field evaluates its options provider.
language.options?.()
// @ts-expect-error A choice must have a value.
select([{ label: 'Dark' }])
// @ts-expect-error Bounds are numeric.
validateValue('fontSize', input, { type: 'number', min: '5' })
