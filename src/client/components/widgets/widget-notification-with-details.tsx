import type { ReactNode } from 'react'
import type { HostWidgetInstance } from '../../types/widgets'
import { notification } from '../common/notification'
import message from '../common/message'
import { CopyOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { maskUrl } from '../../common/mask-url'

export function showMsg (
  text: string | undefined,
  type: 'success' | 'error' = 'success',
  serverInfo: HostWidgetInstance['serverInfo'] = null,
  duration = 10,
  description = ''
) {
  if (type === 'success' && !serverInfo && !description) {
    message.success(<span className='widget-run-message'>{text || window.translate('finished')}</span>, duration)
    return
  }

  const handleCopy = () => {
    if (serverInfo && serverInfo.url) {
      copy(serverInfo.url)
    }
  }

  let desc: ReactNode = description
  if (serverInfo) {
    desc = (
      <div>
        {description && <div>{description}</div>}
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span>URL: {maskUrl(serverInfo.url)}</span>
          <CopyOutlined
            className='pointer mg1l'
            onClick={handleCopy}
          />
        </div>
        <div>Path: {serverInfo.path}</div>
      </div>
    )
  }

  notification[type]({
    message: text,
    description: desc,
    duration
  })
}
