/**
 * file props
 */

import React from 'react'
import { Button } from 'antd'
import Modal from '../common/modal'
import resolve from '../../common/resolve'
import { formatFileTime } from '../../common/time'
import { CopyOutlined, SafetyCertificateOutlined, InfoCircleOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { DecisionName } from './file-decision'
import './file-info-modal.styl'
import { mode2permission, permission2mode } from '../../common/mode2permission'
import PermissionMatrix from './permission-render'
import FileIcon from './file-icon'
import { formatFileSize } from './file-size'
import { runCmd } from '../terminal/terminal-apis'
import {
  isWin,
  typeMap
} from '../../common/constants'
import { filesRef } from '../common/ref'

const e = window.translate

export default class FileMode extends React.PureComponent {
  state = {
    fileId: '',
    loading: false,
    tab: null,
    pid: '',
    size: 0,
    file: {},
    editPermission: false
  }

  setStateProxy = (state, cb) => {
    if (state && typeof state.file !== 'undefined') {
      window.store.showFileModal = !!state.file.id
    }
    return this.setState(state, cb)
  }

  showFileInfoModal (data, sftp) {
    if (data.pid !== this.remoteExecPid) {
      this.remoteExecPid = data.pid
      this.remoteExecPlatform = null
      this.remoteExecPlatformPromise = null
    }
    this.setStateProxy({
      ...data,
      loading: false,
      size: null,
      editPermission: false
    }, () => {
      const { file } = data
      if (!file.rawModifyTime || !sftp) return
      sftp.stat(resolve(file.path, file.name)).then(stat => {
        if (!Number.isFinite(stat.modifyTime)) return
        this.setState(current => current.visible && current.file === file
          ? { file: { ...file, modifyTime: stat.modifyTime } }
          : null)
      }).catch(() => {}) // Keep the listing text if the server cannot provide a precise time.
    })
  }

  showFileModeModal = (data, file, fileId) => {
    this.setStateProxy({
      ...data,
      file,
      loading: false,
      size: null,
      original: permission2mode(mode2permission(file.mode)),
      permission: permission2mode(mode2permission(file.mode)),
      fileId,
      editPermission: true
    })
  }

  handlePermission = permission => {
    this.setState({ permission })
  }

  handleClose = () => {
    this.setStateProxy({
      file: {},
      visible: false
    })
  }

  getSize = (str = '') => {
    if (isWin) {
      const s = (str.stdout || '').split('\n').find(s => s.trim().startsWith('Sum'))
      return s ? parseInt(s.split(':')[1], 10) : 0
    } else {
      return parseInt(str, 10) * 1024
    }
  }

  // Local Windows paths are transported base64-encoded and decoded inside the
  // PowerShell script, exactly like the remote ones below. Escaping the ASCII
  // apostrophe is not enough: PowerShell also accepts the typographic quotes
  // U+2018/U+2019/U+201A/U+201B as string delimiters, so a folder name holding
  // one of them closes the literal and runs as code. See GHSA-h4v2-5hq4-wc2g.
  b64Folder = (value) => {
    const bytes = new TextEncoder().encode(String(value))
    let bin = ''
    for (const b of bytes) {
      bin += String.fromCharCode(b)
    }
    return btoa(bin)
  }

  escapePosixShellArg = (value) => {
    // Within single quotes, the only special character is the single quote itself.
    // Escape it by closing the quote, inserting an escaped quote, and reopening:
    //   '  ->  '\''
    return String(value).replace(/'/g, "'\\''")
  }

  normalizeRemoteWindowsPath = (value) => {
    return String(value).replace(/^\/([a-zA-Z]:)/, '$1')
  }

  getRemoteExecPlatform = async () => {
    if (this.remoteExecPid === this.state.pid && this.remoteExecPlatform) {
      return this.remoteExecPlatform
    }
    if (this.remoteExecPid !== this.state.pid) {
      this.remoteExecPid = this.state.pid
      this.remoteExecPlatform = null
      this.remoteExecPlatformPromise = null
    }
    if (!this.remoteExecPlatformPromise) {
      this.remoteExecPlatformPromise = runCmd(this.state.pid, 'cmd.exe /d /s /c ver')
        .then(output => {
          return String(output).toLowerCase().includes('windows')
            ? 'windows'
            : 'posix'
        })
        .catch(() => 'posix')
        .then(platform => {
          this.remoteExecPlatform = platform
          return platform
        })
    }
    return this.remoteExecPlatformPromise
  }

  calcRemoteWin = async (folder) => {
    const winFolder = this.normalizeRemoteWindowsPath(folder)
    const folderB64 = this.b64Folder(winFolder)
    const cmd = `powershell.exe -NoLogo -NonInteractive -NoProfile -Command "$result = Get-ChildItem -LiteralPath ([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${folderB64}'))) -Recurse -File | Measure-Object -Property Length -Sum; if ($null -eq $result.Sum) { 0 } else { [int64]$result.Sum }"`
    const result = await runCmd(this.state.pid, cmd).catch(window.store.onError)
    return parseInt(result, 10) || 0
  }

  calcLocal = async (folder) => {
    if (isWin) {
      const folderB64 = this.b64Folder(folder)
      const cmd = `$p=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${folderB64}'));Get-ChildItem -LiteralPath $p -Recurse | Measure-Object -Property Length -Sum`
      const res = await window.fs.runWinCmd(cmd).catch(window.store.onError)
      return this.getSize(res)
    }
    const safeFolder = this.escapePosixShellArg(folder)
    const res = await window.fs.run(`du -sk '${safeFolder}'`).catch(window.store.onError)
    return this.getSize(res)
  }

  calcRemote = async (folder) => {
    const platform = await this.getRemoteExecPlatform()
    if (platform === 'windows') {
      return this.calcRemoteWin(folder)
    }
    const safeFolder = this.escapePosixShellArg(folder)
    const cmd = `du -sk '${safeFolder}'`
    const r = await runCmd(
      this.state.pid,
      cmd
    ).catch(window.store.onError)
    return parseInt(r, 10) * 1024 || 0
  }

  handleCalc = async () => {
    const { file } = this.state
    const { type, path, name } = file
    this.setStateProxy({
      loading: true
    })
    const fp = resolve(path, name)
    const size = type === typeMap.local
      ? await this.calcLocal(fp)
      : await this.calcRemote(fp)
    this.setState(current => current.visible && current.file.id === file.id
      ? { loading: false, size }
      : null)
  }

  handleSubmit = () => {
    const { fileId, file, permission, original } = this.state
    if (!/^[0-7]{3}$/.test(permission) || permission === original) return
    filesRef.get(fileId)?.changeFileMode({ ...file, permission })
    this.handleClose()
  }

  render () {
    const { visible, tab, uidTree, gidTree, file, editPermission, original, loading } = this.state
    if (!visible) return null
    const { name, path, mode, type, owner, group, isDirectory, isSymbolicLink } = file
    const kind = e(isDirectory ? 'folder' : 'file')
    const title = editPermission
      ? [e('edit'), kind, e('permission')].join(' ')
      : [kind, e('attributes')].join(' ')
    const Icon = editPermission ? SafetyCertificateOutlined : InfoCircleOutlined
    const fp = resolve(path, name)
    const location = type === typeMap.local ? path : tab.username + '@' + tab.host + ':' + tab.port + ':' + path
    const permission = editPermission ? this.state.permission : permission2mode(mode2permission(mode))
    const valid = /^[0-7]{3}$/.test(permission)
    const size = isDirectory ? this.state.size : file.size
    const footer = editPermission && (
      <div className='mode-actions'>
        <Button onClick={this.handleClose}>{e('cancel')}</Button>
        <Button type='primary' disabled={!valid || permission === original} onClick={this.handleSubmit}>{e('save')}</Button>
      </div>
    )
    return (
      <Modal
        open width={536} className='mode-dialog' confirmOnEnter={false}
        title={<span className='mode-title'><Icon />{title}</span>}
        footer={footer} onCancel={this.handleClose}
      >
        <div className='file-props'>
          <div className='mode-file'>
            <FileIcon file={file} height={36} />
            <div>
              <strong>{isSymbolicLink && '↗ '}<DecisionName name={name} /></strong>
              <div className='mode-location'><DecisionName name={location || fp} /></div>
            </div>
            <Button type='text' title={e('copyFilePath')} aria-label={e('copyFilePath')} icon={<CopyOutlined />} onClick={() => copy(fp)} />
          </div>
          <PermissionMatrix
            value={permission} original={editPermission ? original : permission}
            owner={uidTree?.[owner] ?? owner} group={gidTree?.[group] ?? group}
            directory={isDirectory} onChange={editPermission ? this.handlePermission : undefined}
          />
          <dl className='mode-details'>
            <dt>{e('size')}</dt>
            <dd>
              {size == null ? '—' : formatFileSize(size, window.store.config.sftpFileSizeUnit, !isDirectory)}
              {isDirectory && !editPermission && <Button type='link' size='small' loading={loading} onClick={this.handleCalc}>{e('calculate')}</Button>}
            </dd>
            <dt>{e('modifyTime')}</dt><dd>{formatFileTime(file.modifyTime, file.rawModifyTime)}</dd>
            <dt>{e('accessTime')}</dt><dd>{formatFileTime(file.accessTime)}</dd>
          </dl>
        </div>
      </Modal>
    )
  }
}
