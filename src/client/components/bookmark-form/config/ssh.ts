// SSH config using common fields
import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { connectionMap, authTypeMap, defaultEnvLang } from '../../../common/constants.ts'
import defaultSetting from '../../../common/default-setting.ts'
import { createBaseInitValues, getTerminalDefaults, getSshDefaults, getTerminalBackgroundDefaults, getAuthTypeDefault } from '../common/init-values.ts'
import { sshAuthFields, sshSettings, quickCommandsTab, triggersTab, watchersTab, sshTunnelTab, connectionHoppingTab } from './common-fields.ts'

const e = window.translate

const sshConfig = {
  key: connectionMap.ssh,
  type: connectionMap.ssh,
  initValues: (props) => {
    const { store } = props
    return createBaseInitValues(props, connectionMap.ssh, {
      port: 22,
      authType: authTypeMap.password,
      id: '',
      envLang: defaultEnvLang,
      enableSftp: true,
      sshTunnels: [],
      connectionHoppings: [],
      watchers: [],
      useSshAgent: true,
      sshAgent: '',
      agentForward: false,
      kex: [],
      hmac: [],
      serverHostKey: [],
      cipher: [],
      compress: [],
      ...getTerminalDefaults(store),
      ...getSshDefaults(),
      ...getTerminalBackgroundDefaults(defaultSetting),
      ...getAuthTypeDefault()
    })
  },
  layout: formItemLayout,
  tabs: () => [
    {
      key: 'auth',
      label: e('auth'),
      fields: sshAuthFields
    },
    {
      key: 'settings',
      label: e('advanced'),
      fields: sshSettings
    },
    quickCommandsTab(),
    triggersTab(),
    watchersTab(),
    sshTunnelTab(),
    connectionHoppingTab()
  ]
} satisfies BookmarkConfig
export default sshConfig
