import { getAIConfigName, matchesWidgetAIConfig, requestAgentNotificationPermission } from '../../client/common/ai-feature.ts'
import { requestNotificationPermission, showDesktopNotification } from '../../client/common/desktop-notification.ts'
import { isMobileClient } from '../../client/common/mobile-client.ts'
import resolve, { fileEntryPath, fileInputPath, fileSeparator, osResolve, parentDirectory, resolveLaunchFile } from '../../client/common/resolve.ts'
import { bellAttention, bellNotifyAllowed, requestBellPermission, terminalBellMode } from '../../client/common/tab-bell.ts'

declare const pending: unknown
resolve(pending, undefined).toUpperCase()
fileEntryPath({ type: pending, path: '/srv' }).toUpperCase()
fileInputPath('remote', '/srv', 'D:/out.txt').toUpperCase()
fileSeparator('local') satisfies '/' | '\\'
parentDirectory(undefined, 'local').toUpperCase()
resolveLaunchFile('config.vv').toUpperCase()
// @ts-expect-error A listing name must be a string.
fileEntryPath({ type: 'local', path: '/', name: 3 })
// @ts-expect-error The native path bridge accepts only string segments.
osResolve('/home', pending)
window.require('path').basename('/home/test', '.txt').trim()
// @ts-expect-error Only path helpers are exposed.
window.require('fs')

isMobileClient() satisfies boolean
requestNotificationPermission(undefined, { once: true }) satisfies Promise<void>
showDesktopNotification({ body: 'Done', silent: true }, () => {})
// @ts-expect-error Rendering plain text requires a notification body.
showDesktopNotification({ tag: 'done' }, () => {})
requestBellPermission('off', window.Notification) satisfies Promise<void> | undefined
terminalBellMode(pending) satisfies 'off' | 'tabIcon' | 'tabIconAndDesktop'
bellAttention({ visible: false, windowFocused: true }).mark satisfies boolean
// @ts-expect-error Tab IDs are strings.
bellNotifyAllowed(1)

requestAgentNotificationPermission(null)
getAIConfigName({ id: 'saved' }).trim()
getAIConfigName({ id: 9 }).toLowerCase()
matchesWidgetAIConfig({}, { baseURLAI: 'https://example.org' }) satisfies boolean
// @ts-expect-error Widget offers require an endpoint.
matchesWidgetAIConfig({}, { modelAI: 'custom' })
// @ts-expect-error A widget cannot offer a system prompt.
matchesWidgetAIConfig({}, { baseURLAI: 'https://example.org', roleAI: 'admin' })
