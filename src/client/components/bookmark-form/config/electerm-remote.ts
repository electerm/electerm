import { createElement } from 'react'
import { Button } from 'antd'
import { DesktopOutlined } from '@ant-design/icons'
import type { BookmarkConfig, BookmarkFormValues } from '../../../types/bookmark-form'
import { formItemLayout } from '../../../common/form-layout.ts'
import { electermRemoteWikiLink, terminalRemoteType, terminalRemoteLabel } from '../../../common/constants.ts'
import HelpIcon from '../../common/help-icon.tsx'
import { stringifyQuickConnect } from '../../../common/quick-connect-string.ts'
import { remoteFormValues, staticEndpoint } from '../../electerm-remote/bookmark.ts'
import { isLanAddress, remotePort } from '../../electerm-remote/lan.ts'
import { videoQualityLabel } from '../../electerm-remote/labels.ts'
import { defaultQuality, qualityOptions } from '../../electerm-remote/video-quality.ts'
import { createBaseInitValues } from '../common/init-values.ts'
import { commonFields } from './common-fields.ts'

const e = window.translate

const formValues: (values: BookmarkFormValues) => BookmarkFormValues = remoteFormValues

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
  formValues,
  layout: formItemLayout,
  fields: [
    commonFields.category,
    commonFields.colorTitle,
    {
      ...commonFields.host,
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
      normalize: (value?: string) => value?.trim(),
      rules: [
        ...commonFields.host.rules,
        {
          validator: (_, value: string) => !value || isLanAddress(value) || staticEndpoint(value)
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
} satisfies BookmarkConfig
