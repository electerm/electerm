import { useEffect, useState } from 'react'
import { Button, Popconfirm, Space } from 'antd'
import { SafetyCertificateOutlined } from '@ant-design/icons'
import { maskIPv4 } from '../../common/is-ip.js'
import { SettingsSection } from '../setting-panel/settings-layout'
import message from '../common/message'

function labels () {
  const zh = (window.store.config.language || window.initLanguage || '').startsWith('zh')
  return zh
    ? {
        title: '验证服务器指纹',
        hint: '请通过服务器控制台或 SSH 核对完整的公钥指纹。仅在两者完全一致时信任此服务器。',
        trust: '信任并记住',
        list: '受信任的服务器',
        forget: '移除信任',
        confirm: '移除后，下次手动连接时需重新验证。'
      }
    : {
        title: 'Verify server fingerprint',
        hint: 'Compare the full public key fingerprint with the server console or SSH session. Trust this server only if they match.',
        trust: 'Trust and remember',
        list: 'Trusted servers',
        forget: 'Forget',
        confirm: 'Forget this key and verify again on the next manual connection?'
      }
}

function Identity ({ server, fingerprint, hideIP }) {
  return (
    <div className='remote-session-info'>
      <strong>{hideIP ? maskIPv4(server) : server}</strong>
      <code className='remote-fingerprint'>SHA256:{fingerprint}</code>
    </div>
  )
}

export function VerifyServer ({ identity, hideIP, onTrust, onCancel }) {
  const text = labels()
  return (
    <div className='remote-verify' role='group' aria-label={text.title}>
      <strong><SafetyCertificateOutlined /> {text.title}</strong>
      <Identity {...identity} hideIP={hideIP} />
      <span>{text.hint}</span>
      <Space wrap>
        <Button onClick={onCancel}>{window.translate('cancel')}</Button>
        <Button type='primary' onClick={() => onTrust(identity.fingerprint)}>{text.trust}</Button>
      </Space>
    </div>
  )
}

export function TrustedServers ({ revision, hideIP }) {
  const [servers, setServers] = useState([])
  useEffect(() => {
    let stale = false
    window.pre.runGlobalAsync('remoteDesktop', 'trustedServers').then(items => {
      if (!stale) setServers(items)
    }).catch(err => message.error(err.message))
    return () => { stale = true }
  }, [revision])
  if (!servers.length) return null
  const text = labels()
  return (
    <SettingsSection title={text.list}>
      {servers.map(item => (
        <div className='preferences-row' key={item.server}>
          <Identity {...item} hideIP={hideIP} />
          <Popconfirm
            title={text.confirm} okText={text.forget}
            onConfirm={() => window.pre.runGlobalAsync('remoteDesktop', 'forgetServer', null, item).catch(err => message.error(err.message))}
          >
            <Button danger>{text.forget}</Button>
          </Popconfirm>
        </div>
      ))}
    </SettingsSection>
  )
}
