import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { terminalRdpType } from '../../../common/constants.ts'
import { createBaseInitValues, getAuthTypeDefault } from '../common/init-values.ts'
import { isEmpty } from 'lodash-es'
import { commonFields, connectionHoppingTab } from './common-fields.ts'

const e = window.translate

const rdpConfig = {
  key: 'rdp',
  type: terminalRdpType,
  initValues: (props) => {
    return createBaseInitValues(props, terminalRdpType, {
      port: 3389,
      nla: true,
      connectionHoppings: [],
      ...getAuthTypeDefault()
    })
  },
  layout: formItemLayout,
  tabs: () => [
    {
      key: 'auth',
      label: e('auth'),
      fields: [
        {
          type: 'helpLink',
          name: 'rdp-limitation-warning',
          link: 'https://docs.electerm.org/desktops/#rdp-compatibility'
        },
        commonFields.category,
        commonFields.colorTitle,
        { type: 'input', name: 'host', label: () => e('host'), rules: [{ required: true, message: e('host') + ' required' }] },
        commonFields.port,
        // manual, never on connect: see host-check.jsx
        { type: 'hostCheck', name: '__hostCheck__', label: 'Host check' },
        // the bookmark's decision, not something the client negotiates:
        // without NLA nothing authenticates the server, so no password is sent
        { type: 'switch', name: 'nla', label: 'Network level authentication (NLA)', valuePropName: 'checked' },
        {
          type: 'switch',
          name: 'nativeRdp',
          label: e('openWithLocalRdp') + ' (Windows Only)',
          valuePropName: 'checked'
        },
        { type: 'profileItem', name: '__profile__', label: '', profileFilter: d => !isEmpty(d.rdp) },
        commonFields.username,
        commonFields.password,
        commonFields.usePasswordManager,
        commonFields.description,
        { type: 'input', name: 'domain', label: () => e('domain') },
        commonFields.proxy,
        commonFields.type
      ]
    },
    connectionHoppingTab()
  ]
} satisfies BookmarkConfig

export default rdpConfig
