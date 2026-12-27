import { createElement } from 'react'
import { formItemLayout } from '../../../common/form-layout.js'
import { electermRemoteWikiLink, terminalRemoteType, terminalRemoteLabel } from '../../../common/constants.js'
import HelpIcon from '../../common/help-icon.jsx'
import { isLanAddress, remotePort } from '../../electerm-remote/lan.js'
import { createBaseInitValues } from '../common/init-values.js'
import { commonFields } from './common-fields.js'

const e = window.translate

export default {
  key: terminalRemoteType,
  type: terminalRemoteType,
  label: terminalRemoteLabel,
  desktopOnly: true,
  testConnection: false,
  initValues: props => createBaseInitValues(props, terminalRemoteType, { port: remotePort }),
  layout: formItemLayout,
  fields: [
    commonFields.category,
    commonFields.colorTitle,
    {
      ...commonFields.host,
      props: { placeholder: '192.168.1.10' },
      extra: createElement('span', null,
        e('On the other computer, open Settings → Electerm Remote and start sharing.'),
        createElement(HelpIcon, { link: electermRemoteWikiLink })
      ),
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
    {
      ...commonFields.password,
      extra: e('Save a static password here, or leave blank to enter a password when connecting.')
    },
    commonFields.description,
    commonFields.type
  ]
}
