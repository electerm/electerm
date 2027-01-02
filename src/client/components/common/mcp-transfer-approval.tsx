/**
 * Approval dialog for a local file transfer requested by an MCP client.
 *
 * The transfer tools are reachable by any connected MCP/AI client, and an MCP
 * client can be steered by content it just read (a remote file it was asked to
 * summarise, terminal output). A local write or a credential read therefore
 * needs the human to see the two paths and say yes, exactly like the transfer
 * conflict dialog does for an overwrite.
 *
 * The copy is looked up by key, but a missing key falls back to the English
 * string instead of rendering the key name: this dialog is a security gate, so
 * a locale package that has not picked the keys up yet must not make it
 * unreadable.
 */

import Modal from './modal'
import './mcp-transfer-approval.styl'
import type { decideTransferApproval } from '../../common/mcp-transfer-guard'
import type { McpTransferSpec } from '../../types/mcp-transfer'

interface TransferDialog extends Omit<McpTransferSpec, 'conflictPolicy'> {
  reasons: ReturnType<typeof decideTransferApproval>['reasons']
}

// window.translate() falls back to the key name (capitalised), which would put
// "McpTransferConfirmTitle" in a security dialog. Read the dictionary instead
// and use the English string until the locale package ships the key.
const t = (key: string, fallback: string) => {
  const lang = typeof window.getLang === 'function' ? window.getLang() : null
  const val = lang && lang[key]
  return val || fallback
}

const reasonText = (code: TransferDialog['reasons'][number]['code']) => {
  switch (code) {
    case 'sensitive-write':
      return t(
        'mcpTransferSensitiveWrite',
        'This path is run by the system (shell rc, ssh trust store or an autostart entry). Writing it lets the other side execute code on this machine.'
      )
    case 'sensitive-read':
      return t(
        'mcpTransferSensitiveRead',
        'This path holds credentials or private keys. Uploading it hands them to the remote server.'
      )
    case 'strict-mode':
      return t(
        'mcpTransferStrictMode',
        'A command whitelist is configured, so every transfer started by an MCP client is reviewed.'
      )
    case 'directory':
      return t(
        'mcpTransferDirectory',
        'This transfer uses a local folder. Check which files will be sent or saved there. They may include shell startup files, SSH keys or autostart entries.'
      )
    default:
      return ''
  }
}

export default function confirmMcpTransfer ({
  direction = 'download',
  fromPath = '',
  toPath = '',
  reasons = [],
  host = ''
}: TransferDialog): Promise<boolean> {
  return new Promise((resolve) => {
    const download = direction === 'download'
    const title = t('mcpTransferConfirmTitle', 'MCP file transfer needs your approval')
    const fromLabel = download
      ? t('mcpTransferFromRemote', 'From remote')
      : t('mcpTransferFromLocal', 'From local')
    const toLabel = download
      ? t('mcpTransferToLocal', 'To local')
      : t('mcpTransferToRemote', 'To remote')
    const body = (
      <div className='mcp-transfer-confirm'>
        <div className='mcp-transfer-row'>
          <span>{t('mcpTransferIntro', 'An MCP client requested a file transfer. Nothing has been transferred yet.')}</span>
        </div>
        <div className='mcp-transfer-row'>
          <span className='mcp-transfer-label'>{fromLabel}{Array.isArray(fromPath) && ` (${fromPath.length})`}</span>
          {Array.isArray(fromPath)
            ? (
              <ol className='mcp-transfer-sources'>
                {fromPath.map((path, index) => (
                  <li key={index}><bdi className='mcp-transfer-path'>{path}</bdi></li>
                ))}
              </ol>
              )
            : <span className='mcp-transfer-path'>{fromPath}</span>}
        </div>
        <div className='mcp-transfer-row'>
          <span className='mcp-transfer-label'>{toLabel}</span>
          <span className='mcp-transfer-path'>{toPath}</span>
        </div>
        {!!host && (
          <div className='mcp-transfer-row'>
            <span className='mcp-transfer-label'>{t('host', 'host')}</span>
            <span className='mcp-transfer-path'>{host}</span>
          </div>
        )}
        {reasons.map(reason => {
          const text = reasonText(reason.code)
          return text
            ? <div key={reason.code} className='mcp-transfer-warn'>{text}</div>
            : null
        })}
      </div>
    )
    Modal.confirm({
      title,
      content: body,
      width: 520,
      okText: t('ok', 'OK'),
      cancelText: t('cancel', 'Cancel'),
      onOk: () => resolve(true),
      onCancel: () => resolve(false)
    })
  })
}
