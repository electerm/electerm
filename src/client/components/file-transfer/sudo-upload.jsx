import { createTitleTag } from '../../common/create-title'
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Input, Modal, Select } from 'antd'
import { KeyOutlined, LockOutlined, SafetyCertificateOutlined } from '@ant-design/icons'
import PasswordOption from '../common/password-option'
import { passwordKey, preparePassword, readPassword } from './sudo-password'
import { notification } from '../common/notification'
import { passwordSuggestions, selectedPassword } from '../../common/password-suggestions'

const actions = {
  list: ['查看目录', 'View folder', '仅读取此目录的文件列表。打开文件或修改内容时需另行确认。', 'List this folder. Reading files or making changes requires separate approval.'],
  touch: ['新建文件', 'Create file', '将创建一个由管理员所有的空文件，不覆盖已有文件。', 'Create an empty file owned by the administrator without replacing existing files.'],
  mkdir: ['新建目录', 'Create folder', '将创建一个由管理员所有的目录，不修改上级目录的权限。', 'Create a folder owned by the administrator. Parent permissions stay unchanged.'],
  rename: ['重命名', 'Rename', '仅更改名称。新名称已存在时停止，不覆盖已有文件。', 'Rename this item without replacing any existing item.'],
  mv: ['移动', 'Move', '仅移动到指定位置。目标已存在时停止，不覆盖已有文件。', 'Move only to the specified destination. Existing items will not be replaced.'],
  rm: ['删除文件', 'Delete file', '将永久删除此文件或链接，无法撤销。', 'Permanently delete this file or link. This cannot be undone.'],
  rmdir: ['删除目录', 'Delete folder', '将永久删除此目录及其中的所有文件和子目录，无法撤销。', 'Permanently delete this folder and all its contents. This cannot be undone.'],
  chmod: ['修改权限', 'Change permissions', '仅修改所选项目的访问权限，不递归修改目录内容。', 'Change permissions for this item only. Contents of folders are unaffected.']
}

export default function SudoUpload ({ prompt, onAnswer }) {
  const { host, port, username, remotePath, localPath } = prompt
  const zh = /^zh/i.test(window.store.config.language || window.initLanguage)
  const reading = prompt.preview || prompt.downloading
  const readAction = prompt.preview
    ? (zh ? '使用 sudo 打开' : 'Open with sudo')
    : (zh ? '使用 sudo 下载' : 'Download with sudo')
  const writeAction = prompt.editing
    ? (zh ? '使用 sudo 保存' : 'Save with sudo')
    : (zh ? '使用 sudo 上传' : 'Upload with sudo')
  const detail = actions[prompt.operation]
  const deleting = ['rm', 'rmdir'].includes(prompt.operation)
  const action = detail
    ? (zh ? '使用 sudo ' + detail[0] : detail[1] + ' with sudo')
    : reading ? readAction : writeAction
  const label = detail ? (zh ? '路径' : 'Path') : reading ? (zh ? '读取' : 'Source') : (zh ? '写入' : 'Target')
  const targetLabel = prompt.operation === 'chmod' ? (zh ? '新权限' : 'New mode') : (zh ? '目标' : 'Destination')
  const key = passwordKey(prompt)
  const [password, setPassword] = useState('')
  const [source, setSource] = useState('')
  const [saved, setSaved] = useState(false)
  const [remember, setRemember] = useState(false)
  const canReuse = prompt.operation === 'list' || prompt.preview
  const [reuse, setReuse] = useState(true)
  const [busy, setBusy] = useState(false)
  const edited = useRef(false)
  const remembered = useRef('')
  const canRemember = key && password && !source
  const failure = () => notification.warning({
    message: zh ? '无法安全保存密码，本次未记住。' : 'Could not save this password securely.'
  })

  useEffect(() => {
    if (!key) return
    let active = true
    readPassword(key).then(value => {
      if (!active || !value) return
      remembered.current = value
      setSaved(true)
      if (edited.current) return
      setPassword(value)
      setSource('saved')
    }).catch(() => {
      if (active) setSaved(true)
    })
    return () => { active = false }
  }, [key])

  const resolve = item => window.store.applyProfile(item)
  const options = passwordSuggestions(window.store.bookmarks, prompt, resolve, !!remembered.current).map(item => ({
    disabled: item.disabled,
    item,
    value: item.id,
    label: [item.current && (zh ? '当前连接' : 'Current'), item.title, item.hint].filter(Boolean).join(' · ') || window.translate('bookmark')
  }))
  const selected = options.find(o => o.value === source)?.item
  const choose = value => {
    edited.current = true
    const item = options.find(o => o.value === value)?.item
    setPassword(item?.remembered ? remembered.current : selectedPassword(window.store, item))
    setSource(item?.remembered ? 'saved' : value || '')
    setRemember(false)
  }
  const forget = () => {
    window.localStorage.removeItem(key)
    remembered.current = ''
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
    }), !!canReuse && reuse)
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
      okButtonProps={{ disabled: !host, danger: deleting }}
    >
      <div className='sudo-upload'>
        <div className='sudo-target'>
          <strong>{username && username + '@'}{host}{port && ':' + port}</strong>
          <div><span>{label}</span><code>{remotePath}</code></div>
          {detail && prompt.target && <div><span>{targetLabel}</span><code>{prompt.target}</code></div>}
          {localPath && <div><span>{zh ? '本地' : 'Local'}</span><code>{localPath}</code></div>}
        </div>
        <div className='sudo-note'>
          {detail
            ? detail[zh ? 2 : 3]
            : prompt.preview
              ? (zh ? '仅读取此文件。保存或下载时需另行确认。' : 'Preview this file only. Saving or downloading requires separate approval.')
              : reading
                ? (zh ? '当前账号没有读取权限。仅为本次读取申请 sudo，不会修改远程文件或其权限。' : 'Read access denied. Use sudo for this read only. The remote file and permissions will stay unchanged.')
                : zh ? '当前账号没有写入权限。继续将以管理员身份写入，同名文件会被替换。' : 'Write access denied. Writing as administrator will replace any existing file.'}
        </div>
        {canReuse && (
          <Checkbox checked={reuse} disabled={busy} onChange={event => setReuse(event.target.checked)}>
            {prompt.preview
              ? (zh ? '本次连接中，5 分钟内再次预览此文件免确认' : 'Skip confirmation for this file preview for 5 minutes in this session')
              : (zh ? '本次连接中，5 分钟内刷新此目录免确认' : 'Skip confirmation for this folder listing for 5 minutes in this session')}
          </Checkbox>
        )}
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
        {!reading && !detail && (
          <details>
            <summary>{zh ? '如何写入文件？' : 'How is the file written?'}</summary>
            {zh
              ? 'sudo 提供写入权限。Electerm 使用远端的系统命令将内容写入临时文件，确认大小正确后再替换目标文件，避免上传中断时损坏原文件。'
              : 'sudo grants write access. Electerm uses standard shell tools on the server to stage the upload and check its size before replacing the file.'}
          </details>
        )}
      </div>
    </Modal>
  )
}
