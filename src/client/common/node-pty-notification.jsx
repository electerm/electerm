import { notification } from '../components/common/notification'
import Link from '../components/common/external-link'
import { packInfo } from './constants'
import { nodePtyDownload } from './node-pty-download'

export function notifyNodePtyUnavailable () {
  if (window.et.isWebApp || window.et.hideLocalTerminal) return
  const { installSrc, config } = window.store
  const zh = config.language?.startsWith('zh')
  const { hint, file, url } = nodePtyDownload(installSrc, packInfo.version, config.language)
  const key = 'node-pty-unavailable'
  notification.destroy(key)
  notification.warning({
    key,
    duration: 0,
    message: zh ? '本地终端不可用' : 'Local terminal unavailable',
    description: (
      <>
        <div>{zh ? '无法加载 node-pty。' : 'Could not load node-pty. '}{hint}</div>
        <Link to={url}>{window.translate('download')}{file && ' ' + file}</Link>
      </>
    )
  })
}
