import type { ComponentProps } from 'react'
import type SettingsPage from '../../client/components/setting-panel/settings-page.tsx'
import { pageSettings } from '../../client/components/setting-panel/page-settings.ts'
import { applySettingsPatch, parseSettingsPatch, settingValue } from '../../client/components/setting-panel/settings-patch.ts'
import type { SettingRow } from '../../client/types/settings-page'

const { store } = window
const { config } = store
const fields = pageSettings()
const page: ComponentProps<typeof SettingsPage> = { store, config, terminal: true }
settingValue(page.config, 'fontSize', fields.fontSize).toFixed()
settingValue({}, 'keywords', fields.keywords)[0].keyword.toUpperCase()
settingValue(config, 'theme', fields.theme) satisfies string | number
settingValue(config, 'loginPassword', undefined) satisfies undefined
// @ts-expect-error A control must use its own field definition.
settingValue(config, 'fontSize', fields.cursorBlink)

const { patch, checkTheme } = parseSettingsPatch('{}', config, fields)
patch.fontSize?.toFixed()
applySettingsPatch(store, patch, applied => {
  applied.hotkey?.toUpperCase()
}, checkTheme) satisfies void | Promise<void>
// @ts-expect-error The JSON editor excludes local controls.
patch.loginPassword satisfies undefined
// @ts-expect-error Editor field names must be in the page catalog.
parseSettingsPatch('{}', {}, { installCommand: fields.cursorBlink })
// @ts-expect-error A boolean field cannot be used for a numeric setting.
parseSettingsPatch('{}', {}, { fontSize: fields.cursorBlink })
// @ts-expect-error A patch must preserve the type of each saved preference.
applySettingsPatch(store, { scrollback: '1000' })

const font: SettingRow = {
  key: 'fontFamily',
  render ({ value, onChange }) {
    onChange(value.trim())
    // @ts-expect-error The font picker persists the joined string.
    onChange(['Monaco'])
    return null
  }
}
font.key satisfies 'fontFamily'
// @ts-expect-error Local controls supply their own renderer.
;({ key: 'registerDeepLink' } satisfies SettingRow)
