import { notification } from '../components/common/notification'
import Link from '../components/common/external-link'
import { packInfo } from './constants'
import { nodePtyDownload } from './node-pty-download'

export function notifyNodePtyUnavailable () {
  if (window.et.isWebApp || window.et.hideLocalTerminal) return
  const { file, url } = nodePtyDownload(window.store.installSrc, packInfo.version)
  const key = 'node-pty-unavailable'
  notification.destroy(key)
  notification.warning({
    key,
    duration: 0,
    message: window.translate('localTerminalUnavailable'),
    description: (
      <Link to={url}>
        {window.translate('downloadCompatibleClient')}
        {file && <><br />{file}</>}
      </Link>
    )
  })
}
