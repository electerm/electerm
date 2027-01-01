import type { BookmarkConfig } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { terminalSpiceType } from '../../../common/constants.ts'
import { createBaseInitValues, getAuthTypeDefault } from '../common/init-values.ts'
import { isEmpty } from 'lodash-es'
import { commonFields } from './common-fields.ts'

const e = window.translate

const spiceConfig = {
  key: 'spice',
  type: terminalSpiceType,
  initValues: (props) => {
    return createBaseInitValues(props, terminalSpiceType, {
      port: 5900,
      tls: false,
      ca: '',
      hostSubject: '',
      viewOnly: false,
      scaleViewport: true,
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
        commonFields.category,
        commonFields.colorTitle,
        { type: 'vvFile', name: '__vv__', label: '' },
        { type: 'input', name: 'host', label: () => e('host'), rules: [{ required: true, message: e('host') + ' required' }] },
        commonFields.port,
        { type: 'switch', name: 'tls', label: 'TLS', valuePropName: 'checked' },
        {
          type: 'textarea',
          name: 'ca',
          label: 'CA certificate (PEM)',
          props: {
            autoSize: { minRows: 2, maxRows: 8 },
            placeholder: '-----BEGIN CERTIFICATE-----'
          }
        },
        {
          type: 'input',
          name: 'hostSubject',
          label: 'Certificate subject',
          props: {
            placeholder: 'CN=pve1,O=Proxmox Virtual Environment'
          }
        },
        { type: 'switch', name: 'viewOnly', label: () => e('viewOnly'), valuePropName: 'checked' },
        { type: 'switch', name: 'scaleViewport', label: () => e('scaleViewport'), valuePropName: 'checked' },
        { type: 'profileItem', name: '__profile__', label: '', profileFilter: d => !isEmpty(d.spice) },
        commonFields.password,
        commonFields.usePasswordManager,
        commonFields.description,
        commonFields.proxy,
        commonFields.type
      ]
    }
  ]
} satisfies BookmarkConfig

export default spiceConfig
