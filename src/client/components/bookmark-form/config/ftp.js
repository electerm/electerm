import { createElement } from 'react'
import { formItemLayout } from '../../../common/form-layout.js'
import { terminalFtpType } from '../../../common/constants.js'
import HelpIcon from '../../common/help-icon.jsx'
import { createBaseInitValues, getAuthTypeDefault } from '../common/init-values.js'
import { commonFields } from './common-fields.js'
import { isEmpty } from 'lodash-es'

const e = window.translate
const passiveModeHelp = {
  label: createElement(HelpIcon, { link: 'https://github.com/electerm/electerm/wiki/FTP-passive-mode' }),
  labelPosition: 'before',
  labelClickToggle: false
}

const ftpConfig = {
  key: 'ftp',
  type: terminalFtpType,
  initValues: (props) => {
    return createBaseInitValues(props, terminalFtpType, {
      port: 21,
      user: '',
      password: '',
      secure: false,
      ignorePasvIp: false,
      disableEpsv: false,
      encode: 'utf-8',
      ...getAuthTypeDefault(props)
    })
  },
  layout: formItemLayout,
  tabs: ({ hasProxy } = {}) => [
    {
      key: 'auth',
      label: e('auth'),
      fields: [
        commonFields.category,
        commonFields.colorTitle,
        { type: 'input', name: 'host', label: () => e('host'), rules: [{ required: true, message: e('host') + ' required' }] },
        commonFields.port,
        { type: 'profileItem', name: '__profile__', label: '', profileFilter: d => !isEmpty(d.ftp) },
        { type: 'input', name: 'user', label: () => e('username') },
        { type: 'password', name: 'password', label: () => e('password') },
        commonFields.usePasswordManager,
        { type: 'switch', name: 'secure', label: () => e('secure'), valuePropName: 'checked' },
        {
          type: 'switch',
          name: 'ignorePasvIp',
          label: () => e('ignore') + ' PASV IP',
          valuePropName: 'checked',
          props: { ...passiveModeHelp, disabled: hasProxy }
        },
        {
          type: 'switch',
          name: 'disableEpsv',
          label: () => e('skip') + ' EPSV (IPv4)',
          valuePropName: 'checked',
          props: { ...passiveModeHelp, disabled: hasProxy }
        },
        commonFields.encode,
        commonFields.proxy,
        commonFields.type
      ]
    }
  ]
}

export default ftpConfig
