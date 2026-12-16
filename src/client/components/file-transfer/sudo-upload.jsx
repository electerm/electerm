import { createTitleTag } from '../../common/create-title'
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input, Modal, Select } from 'antd'
import { KeyOutlined, LockOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import PasswordOption from '../common/password-option'
import { passwordKey, preparePassword, readPassword } from './sudo-password'
import { notification } from '../common/notification'
import { passwordSuggestions } from '../../common/password-suggestions'

export default function SudoUpload ({ prompt, onAnswer }) {
  const { host, port, username, srcId, remotePath, localPath } = prompt
  const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
  const action = prompt.editing
    ? (zh ? '使用 sudo 保存' : 'Save with sudo')
    : (zh ? '使用 sudo 上传' : 'Upload with sudo')
  const key = passwordKey(prompt)
  const [password, setPassword] = useState('')
  const [source, setSource] = useState('')
  const [saved, setSaved] = useState(false)
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const edited = useRef(false)
  const canRemember = key && password && !source
  const failure = () => notification.warning({
    message: zh ? '无法安全保存密码，本次未记住。' : 'Could not save this password securely.'
  })

  useEffect(() => {
    if (!key) return
    let active = true
    readPassword(key).then(value => {
      if (!active || !value) return
      setSaved(true)
      if (edited.current) return
      setPassword(value)
      setSource('saved')
    }).catch(() => {
      if (active) setSaved(true)
    })
    return () => { active = false }
  }, [key])

  const options = passwordSuggestions(window.store.bookmarks, srcId).map(item => ({
    item,
    value: item.id,
    label: [item.current && (zh ? '当前连接' : 'Current'), item.title, item.hint].filter(Boolean).join(' · ') || window.translate('bookmark')
  }))
  const selected = options.find(o => o.value === source)?.item
  const choose = value => {
    edited.current = true
    const bookmark = window.store.bookmarks.find(b => 'PW:' + b.id === value)
    setPassword(bookmark?.password || '')
    setSource(value || '')
    setRemember(false)
  }
  const forget = () => {
    window.localStorage.removeItem(key)
    setSaved(false)
    if (source === 'saved') choose()
  }
  const confirm = async () => {
    if (busy || !host) return
    setBusy(true)
    let commit
    if (remember && canRemember) {
      try {
        commit = await preparePassword(key, password)
      } catch {
        failure()
      }
    }
    onAnswer(password, commit && (() => {
      try { commit() } catch { failure() }
    }))
  }

  return (
    <Modal
      open
      centered
      width={510}
      className='sudo-dialog'
      title={<span className='sudo-title'><SafetyCertificateOutlined />{action}</span>}
      okText={action}
      cancelText={window.translate('cancel')}
      onOk={confirm}
      onCancel={() => onAnswer(null)}
      mask={{ closable: false }}
      confirmLoading={busy}
      okButtonProps={{ disabled: !host }}
    >
      <div className='sudo-upload'>
        <div className='sudo-target'>
          <strong>{username && username + '@'}{host}{port && ':' + port}</strong>
          <div><span>{zh ? '写入' : 'Target'}</span><code>{remotePath}</code></div>
          {localPath && <div><span>{zh ? '本地' : 'Local'}</span><code>{localPath}</code></div>}
        </div>
        <div className='sudo-note'>
          {zh ? '当前账号没有写入权限。继续将以管理员身份写入，同名文件会被替换。' : 'Write access denied. Writing as administrator will replace any existing file.'}
        </div>
        <div className='sudo-label'>
          <strong>{zh ? '身份验证' : 'Authentication'}</strong>
          <span>{zh ? '免密 sudo 可留空' : 'Leave blank for passwordless sudo'}</span>
        </div>
        <Select
          allowClear
          showSearch={{ optionFilterProp: 'label' }}
          options={options}
          optionRender={option => <PasswordOption item={option.data.item} />}
          labelRender={() => [selected?.title, selected?.hint].filter(Boolean).join(' · ') || window.translate('bookmark')}
          virtual={false}
          value={source.startsWith('PW:') ? source : undefined}
          onChange={choose}
          prefix={(selected && createTitleTag(selected)) || <KeyOutlined />}
          placeholder={zh ? '搜索书签、账号或主机' : 'Find a password by bookmark, user or host'}
          aria-label={zh ? '快捷填充' : 'Quick fill'}
          classNames={{ popup: { root: 'sudo-options' } }}
          disabled={busy}
        />
        <Input.Password
          autoComplete='new-password'
          aria-label='sudo password'
          prefix={<LockOutlined />}
          placeholder={zh ? '输入 sudo 密码' : 'Enter sudo password'}
          value={password}
          disabled={busy}
          onChange={event => {
            edited.current = true
            setSource('')
            setPassword(event.target.value)
            if (!event.target.value) setRemember(false)
          }}
        />
        {key && (
          <div className='sudo-memory'>
            {source === 'saved'
              ? <span>{zh ? '已填入本机记住的 sudo 密码' : 'Using remembered sudo password'}</span>
              : (
                <Checkbox checked={remember} disabled={busy || !canRemember} onChange={event => setRemember(event.target.checked)}>
                  {zh ? '在本机记住此账号的 sudo 密码' : 'Remember this sudo password on this device'}
                </Checkbox>
                )}
            {saved && <Button type='link' size='small' disabled={busy} onClick={forget}>{zh ? '忘记密码' : 'Forget password'}</Button>}
          </div>
        )}
        <details>
          <summary>{zh ? '如何写入文件？' : 'How is the file written?'}</summary>
          {zh
            ? 'sudo 提供写入权限。Electerm 使用远端的系统命令将内容写入临时文件，确认大小正确后再替换目标文件，避免上传中断时损坏原文件。'
            : 'sudo grants write access. Electerm uses standard shell tools on the server to stage the upload and check its size before replacing the file.'}
        </details>
      </div>
    </Modal>
  )
}
