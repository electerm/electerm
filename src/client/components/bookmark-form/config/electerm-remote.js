import { formItemLayout } from '../../../common/form-layout.js'
import { terminalRemoteType, terminalRemoteLabel } from '../../../common/constants.js'
import { isLanAddress, remotePort } from '../../electerm-remote/lan.js'
import { createBaseInitValues } from '../common/init-values.js'
import { commonFields } from './common-fields.js'

const e = window.translate

export default {
  key: terminalRemoteType,
  type: terminalRemoteType,
  label: terminalRemoteLabel,
  desktopOnly: true,
  // Connecting requires approval on the host.
  testConnection: false,
  initValues: props => createBaseInitValues(props, terminalRemoteType, { port: remotePort }),
  layout: formItemLayout,
  fields: [
    commonFields.category,
    commonFields.colorTitle,
    {
      ...commonFields.host,
      props: { placeholder: '192.168.1.10' },
      extra: e('On the other computer, open the main menu → Electerm Remote and start sharing.'),
      normalize: value => value?.trim(),
      rules: [
        ...commonFields.host.rules,
        {
          validator: (_, value) => !value || isLanAddress(value)
            ? Promise.resolve()
            : Promise.reject(new Error(e('Enter a private LAN IPv4 address.')))
        }
      ]
    },
    {
      ...commonFields.port,
      rules: [{ type: 'integer', required: true, min: 1, max: 65535 }]
    },
    commonFields.description,
    commonFields.type
  ]
}
