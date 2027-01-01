import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { terminalLocalType } from '../../../common/constants.ts'
import {
  createBaseInitValues,
  getTerminalDefaults,
  getSshDefaults,
  getTerminalBackgroundDefaults
} from '../common/init-values.ts'
import defaultSettings from '../../../common/default-setting.ts'
import { commonFields, triggersTab } from './common-fields.ts'

const e = window.translate

const localConfig = {
  key: 'local',
  type: terminalLocalType,
  initValues: (props) => {
    const { store } = props
    return createBaseInitValues(props, terminalLocalType, {
      ...getTerminalDefaults(store),
      ...getSshDefaults(),
      ...getTerminalBackgroundDefaults(defaultSettings)
    })
  },
  layout: formItemLayout,
  tabs: () => [
    {
      key: 'auth',
      label: e('auth'),
      fields: [
        commonFields.category,
        commonFields.colorTitle,
        commonFields.description,
        commonFields.enableTerminalImage,
        commonFields.runScripts,
        // where the shell starts; also the base a ctrl+clicked relative path is
        // resolved against, and the pty's own cwd (#4737)
        commonFields.startDirectoryLocal,
        { type: 'input', name: 'type', label: 'type', hidden: true }
      ]
    },
    {
      key: 'settings',
      label: e('advanced'),
      fields: [
        commonFields.terminalType,
        commonFields.displayRaw,
        commonFields.fontFamily,
        commonFields.fontSize,
        commonFields.keepaliveInterval,
        commonFields.terminalBackground,
        // Exec settings - stored as flat properties on bookmark
        { type: 'execSettings' }
      ]
    },
    {
      key: 'quickCommands',
      label: e('quickCommands'),
      fields: [
        commonFields.quickCommands
      ]
    },
    triggersTab()
  ]
} satisfies BookmarkConfig

export default localConfig
