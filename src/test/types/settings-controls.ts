import type { ComponentProps } from 'react'
import type HotkeySetting from '../../client/components/setting-panel/hotkey.tsx'
import type LogDirectory from '../../client/components/setting-panel/log-directory.tsx'
import type NumberConfig from '../../client/components/setting-panel/number-config.tsx'
import type StartSessionSelect from '../../client/components/setting-panel/start-session-select.tsx'

declare const sessions: ComponentProps<typeof StartSessionSelect>
sessions.onChangeStartSessions(['bookmark', 42])
sessions.onChangeStartSessions('workspace')
sessions.onChangeStartSessions(undefined)
// @ts-expect-error Only a bookmark list can contain a numeric ID.
sessions.onChangeStartSessions(42)

declare const hotkey: ComponentProps<typeof HotkeySetting>
hotkey.onSaveConfig({ hotkey: 'Control+2' })
hotkey.onSaveConfig({ hotkey: '' })
// @ts-expect-error Clearing the shortcut saves an empty accelerator.
hotkey.onSaveConfig({ hotkey: null })

declare const filter: ComponentProps<typeof NumberConfig>
filter.onChange(null)
filter.onChange(0.5)
// @ts-expect-error The number input parses formatted text before confirming.
filter.onChange('Opacity: 0.5')

const { store, pre } = window
const directory: ComponentProps<typeof LogDirectory> = {
  id: 'log-directory', value: store.config.sessionLogPath, store
}
// @ts-expect-error Folder selection commits a single directory.
directory.value = ['/tmp']

const protocols = await pre.runGlobalAsync('checkProtocolRegistration')
protocols.ssh satisfies boolean
const registration = await pre.runGlobalAsync('registerDeepLink', true)
if (!registration.registered) registration.reason.toUpperCase()
// @ts-expect-error The host expects a force flag.
pre.runGlobalAsync('registerDeepLink', 'force')
pre.runGlobalAsync('unregisterDeepLink') satisfies Promise<Record<string, boolean>>

const menu = await pre.runGlobalAsync('explorerContextMenu', 'status')
menu?.installed satisfies boolean | undefined
// @ts-expect-error Unpackaged builds have no Explorer integration.
menu.present satisfies boolean
// @ts-expect-error Only status, install, and uninstall are supported.
pre.runGlobalAsync('explorerContextMenu', 'refresh')

const command = await pre.runGlobalAsync('getElectermCommandStatus')
command.binDir.toUpperCase()
for (const action of ['installElectermCommand', 'uninstallElectermCommand'] as const) {
  const result = await pre.runGlobalAsync(action)
  if (!result.ok) result.message?.trim()
}
pre.runGlobalAsync('setPassword', '') satisfies Promise<boolean>
// @ts-expect-error Clearing the host password requires an empty string.
pre.runGlobalAsync('setPassword', null)
