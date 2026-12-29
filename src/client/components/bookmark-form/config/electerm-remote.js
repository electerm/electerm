import { createElement } from 'react'
import { Button } from 'antd'
import { DesktopOutlined } from '@ant-design/icons'
import { formItemLayout } from '../../../common/form-layout.js'
import { electermRemoteWikiLink, terminalRemoteType, terminalRemoteLabel } from '../../../common/constants.js'
import HelpIcon from '../../common/help-icon.jsx'
import { stringifyQuickConnect } from '../../../common/quick-connect-string.js'
import { remoteFormValues, staticEndpoint } from '../../electerm-remote/bookmark.js'
import { isLanAddress, remotePort } from '../../electerm-remote/lan.js'
import { videoQualityLabel } from '../../electerm-remote/labels.js'
import { defaultQuality, qualityOptions } from '../../electerm-remote/video-quality.js'
import { createBaseInitValues } from '../common/init-values.js'
import { commonFields } from './common-fields.js'

const e = window.translate

export default {
  key: terminalRemoteType,
  type: terminalRemoteType,
  label: terminalRemoteLabel,
  desktopOnly: true,
  testConnection: false,
  initValues: props => {
    const values = createBaseInitValues(props, terminalRemoteType, {
      port: remotePort,
      videoQuality: defaultQuality,
      swapCtrlCmd: false
    })
    if (values.remoteRoom) values.host = stringifyQuickConnect(values)
    return values
  },
  formValues: remoteFormValues,
  layout: formItemLayout,
  fields: [
    commonFields.category,
    commonFields.colorTitle,
    {
      ...commonFields.host,
      props: { placeholder: 'LAN IPv4 or static link' },
      label: () => createElement('span', null,
        e('host'),
        createElement(HelpIcon, { link: electermRemoteWikiLink })
      ),
      extra: !window.et.isWebApp && createElement(Button, {
        type: 'link',
        size: 'small',
        icon: createElement(DesktopOutlined, { 'aria-hidden': true }),
        title: `${e('setting')} → ${terminalRemoteLabel}`,
        onClick: () => window.store.openRemoteHost()
      }, createElement('span', { className: 'under-line' }, `${terminalRemoteLabel} Host`)),
      normalize: value => value?.trim(),
      rules: [
        ...commonFields.host.rules,
        {
          validator: (_, value) => !value || isLanAddress(value) || staticEndpoint(value)
            ? Promise.resolve()
            : Promise.reject(new Error('Enter a private IPv4 address or a static Electerm Remote link.'))
        }
      ]
    },
    {
      ...commonFields.port,
      showWhen: values => !staticEndpoint(values.host),
      rules: [{ type: 'integer', required: true, min: 1, max: 65535 }]
    },
    commonFields.password,
    { type: 'select', name: 'videoQuality', label: videoQualityLabel, options: qualityOptions },
    { type: 'switch', name: 'swapCtrlCmd', label: 'Ctrl ⇄ Cmd', valuePropName: 'checked' },
    commonFields.description,
    commonFields.type
  ]
}
