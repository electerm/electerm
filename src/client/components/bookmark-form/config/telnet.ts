import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { terminalTelnetType, authTypeMap } from '../../../common/constants.ts'
import defaultSettings from '../../../common/default-setting.ts'
import {
  createBaseInitValues,
  getSshDefaults,
  getTerminalBackgroundDefaults,
  getAuthTypeDefault
} from '../common/init-values.ts'
import { telnetAuthFields, getTerminalSettings, lineEndingFields, commonFields, quickCommandsTab, triggersTab } from './common-fields.ts'

const e = window.translate

const telnetConfig = {
  key: 'telnet',
  type: terminalTelnetType,
  initValues: (props) => {
    return createBaseInitValues(props, terminalTelnetType, {
      port: 23,
      id: '',
      username: 'root',
      password: 'guest',
      authType: authTypeMap.password,
      term: defaultSettings.terminalType,
      txLineEnding: '\r',
      rxLineEnding: 'none',
      ...getSshDefaults(),
      ...getTerminalBackgroundDefaults(defaultSettings),
      ...getAuthTypeDefault()
    })
  },
  layout: formItemLayout,
  tabs: () => [
    {
      key: 'auth',
      label: e('auth'),
      fields: telnetAuthFields
    },
    {
      key: 'settings',
      label: e('advanced'),
      // Line endings sit with the rest of the terminal behaviour, and the
      // background picker stays last - it is the one field that renders a
      // whole sub-form
      fields: [
        ...getTerminalSettings(),
        ...lineEndingFields,
        commonFields.terminalBackground
      ]
    },
    quickCommandsTab(),
    triggersTab()
  ]
} satisfies BookmarkConfig

export default telnetConfig
