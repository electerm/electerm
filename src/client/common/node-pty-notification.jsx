import { notification } from '../components/common/notification'
import Link from '../components/common/external-link'
import { nodePtyDownload } from './node-pty-download'

export function notifyNodePtyUnavailable () {
  if (window.et.isWebApp || window.et.hideLocalTerminal) return
  const key = 'node-pty-unavailable'
  notification.destroy(key)
  notification.warning({
    key,
    duration: 0,
    message: window.translate('localTerminalUnavailable'),
    description: (
      <Link to={nodePtyDownload(window.store.installSrc)}>
        {window.translate('downloadCompatibleClient')}
      </Link>
    )
  })
}
