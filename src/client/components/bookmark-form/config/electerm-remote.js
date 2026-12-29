import { createElement } from 'react'
import { Button } from 'antd'
import { DesktopOutlined } from '@ant-design/icons'
import { formItemLayout } from '../../../common/form-layout.js'
import { electermRemoteWikiLink, terminalRemoteType, terminalRemoteLabel } from '../../../common/constants.js'
import HelpIcon from '../../common/help-icon.jsx'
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
  initValues: props => createBaseInitValues(props, terminalRemoteType, {
    port: remotePort,
    videoQuality: defaultQuality,
    swapCtrlCmd: false
  }),
  layout: formItemLayout,
  fields: [
    commonFields.category,
    commonFields.colorTitle,
    {
      ...commonFields.host,
      props: { placeholder: '192.168.1.10' },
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
          validator: (_, value) => !value || isLanAddress(value)
            ? Promise.resolve()
            : Promise.reject(new Error(e('remotePrivateIpRequired')))
        }
      ]
    },
    {
      ...commonFields.port,
      rules: [{ type: 'integer', required: true, min: 1, max: 65535 }]
    },
    commonFields.password,
    { type: 'select', name: 'videoQuality', label: videoQualityLabel, options: qualityOptions },
    { type: 'switch', name: 'swapCtrlCmd', label: 'Ctrl ⇄ Cmd', valuePropName: 'checked' },
    commonFields.description,
    commonFields.type
  ]
}
