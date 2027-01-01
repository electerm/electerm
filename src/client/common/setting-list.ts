import {
  settingSyncId,
  settingRemoteId,
  settingShortcutsId,
  settingTerminalId,
  settingAIId,
  settingPasswordsId
} from './constants/settings.ts'
import { terminalRemoteLabel } from './constants/connection.ts'
import { isAIDisabled } from './ai-feature.js'

const e = window.translate

export default () => {
  return [
    {
      id: settingTerminalId,
      title: e('terminal')
    },
    ...(isAIDisabled() ? [] : [{ id: settingAIId, title: 'AI' }] as const),
    {
      id: settingShortcutsId,
      title: e('settingShortcuts')
    },
    {
      id: settingSyncId,
      title: e('settingSync')
    },
    ...(window.et.isWebApp ? [] : [{ id: settingRemoteId, title: terminalRemoteLabel }] as const),
    {
      id: settingPasswordsId,
      title: e('password')
    }
  ] as const
}
