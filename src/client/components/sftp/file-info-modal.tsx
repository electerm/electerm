/**
 * file props
 */

import React from 'react'
import { Button } from 'antd'
import Modal from '../common/modal'
import { fileEntryPath } from '../../common/resolve'
import { formatFileTime } from '../../common/time'
import { update } from 'lodash-es'
import { mode2permission, permission2mode } from '../../common/mode2permission'
import renderPermission, { type TogglePermission } from './permission-render'
import FileIcon from './file-icon'
import { formatFileSize } from './file-size'
import { runCmd } from '../terminal/terminal-apis'
import {
  isWin,
  typeMap
} from '../../common/constants'
import { filesRef } from '../common/ref'
import type { SftpOperations } from '../../types/sftp'
import type { DirectoryFile } from '../../types/sftp-view'
import type { StoreTab } from '../../store/init-state'

export interface FileContext {
  tab: StoreTab
  uidTree: Record<string, string>
  gidTree: Record<string, string>
}

type Request = FileContext & { visible: boolean, pid?: string }
interface State extends Partial<Request> {
  fileId: string
  file: (DirectoryFile & { permission?: string }) | null
  loading: boolean
  size: number
  editPermission: boolean
}

const e = window.translate

export default class FileMode extends React.PureComponent<{}, State> {
  declare remoteExecPid?: string
  declare remoteExecPlatform?: string | null
  declare remoteExecPlatformPromise?: Promise<string> | null

  state: State = {
    fileId: '',
    loading: false,
    visible: false,
    pid: '',
    size: 0,
    file: null,
    editPermission: false
  }

  setStateProxy = <K extends keyof State> (state: Pick<State, K> & Partial<State>, cb?: () => void) => {
    if (state && typeof state.file !== 'undefined') {
      window.store.showFileModal = !!state.file?.id
    }
    return this.setState<K>(state, cb)
  }

  showFileInfoModal (data: Request & { file: DirectoryFile }, sftp?: Pick<SftpOperations, 'stat'> | null) {
    if (data.pid !== this.remoteExecPid) {
      this.remoteExecPid = data.pid
      this.remoteExecPlatform = null
      this.remoteExecPlatformPromise = null
    }
    this.setStateProxy({
      ...data,
      size: 0,
      editPermission: false
    }, () => {
      const { file } = data
      if (!file.rawModifyTime || !sftp) return
      sftp.stat(fileEntryPath(file)).then(stat => {
        if (!Number.isFinite(stat.modifyTime)) return
        this.setState(current => current.visible && current.file === file
          ? { file: { ...file, modifyTime: stat.modifyTime } }
          : null)
      }).catch(() => {}) // Keep the listing text if the server cannot provide a precise time.
    })
  }

  showFileModeModal = (data: Request, file: DirectoryFile, fileId: string) => {
    if (file.mode == null) return
    this.setStateProxy({
      ...data,
      file: this.addPermission(file),
      fileId,
      editPermission: true
    })
  }

  addPermission = (file: DirectoryFile) => {
    const perms = mode2permission(file.mode ?? 0)
    const permission = permission2mode(perms)
    const mode = Number('0o' + '10' + permission)
    return {
      ...file,
      permission,
      mode
    }
  }

  onChangePermission: TogglePermission = (name, permName) => {
    if (!this.state.editPermission || !this.state.file) {
      return
    }
    const { file } = this.state
    const perms = mode2permission(file.mode ?? 0)
    const i = perms.findIndex(p => p.name === name)
    update(
      perms,
      `[${i}].permission.${permName}`,
      b => !b
    )
    const permission = permission2mode(perms)
    const mode = Number('0o' + '10' + permission)
    this.setStateProxy({
      file: {
        ...file,
        permission,
        mode
      }
    })
  }

  onClose = () => {
    this.setStateProxy({
      file: null,
      visible: false
    })
  }

  getSize = (str: string | { stdout: string } | void = '') => {
    if (!str) return 0
    if (typeof str !== 'string') {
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
  b64Folder = (value: string) => {
    const bytes = new TextEncoder().encode(String(value))
    let bin = ''
    for (const b of bytes) {
      bin += String.fromCharCode(b)
    }
    return btoa(bin)
  }

  escapePosixShellArg = (value: string) => {
    // Within single quotes, the only special character is the single quote itself.
    // Escape it by closing the quote, inserting an escaped quote, and reopening:
    //   '  ->  '\''
    return String(value).replace(/'/g, "'\\''")
  }

  normalizeRemoteWindowsPath = (value: string) => {
    return String(value).replace(/^\/([a-zA-Z]:)/, '$1')
  }

  getRemoteExecPlatform = async () => {
    if (!this.state.pid) return 'posix'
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

  calcRemoteWin = async (folder: string) => {
    if (!this.state.pid) return 0
    const winFolder = this.normalizeRemoteWindowsPath(folder)
    const folderB64 = this.b64Folder(winFolder)
    const cmd = `powershell.exe -NoLogo -NonInteractive -NoProfile -Command "$result = Get-ChildItem -LiteralPath ([System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${folderB64}'))) -Recurse -File | Measure-Object -Property Length -Sum; if ($null -eq $result.Sum) { 0 } else { [int64]$result.Sum }"`
    const result = await runCmd(this.state.pid, cmd).catch(window.store.onError)
    return parseInt(String(result), 10) || 0
  }

  calcLocal = async (folder: string) => {
    if (isWin) {
      const folderB64 = this.b64Folder(folder)
      const cmd = `$p=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${folderB64}'));Get-ChildItem -LiteralPath $p -Recurse | Measure-Object -Property Length -Sum`
      const res = await window.fs.runWinCmd?.(cmd).catch(window.store.onError)
      return this.getSize(res)
    }
    const safeFolder = this.escapePosixShellArg(folder)
    const res = await window.fs.run?.(`du -sk '${safeFolder}'`).catch(window.store.onError)
    return this.getSize(res)
  }

  calcRemote = async (folder: string) => {
    if (!this.state.pid) return 0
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
    return parseInt(String(r), 10) * 1024 || 0
  }

  handleCalc = async () => {
    const { file } = this.state
    if (!file) return
    const { type } = file
    this.setStateProxy({
      loading: true
    })
    const fp = fileEntryPath(file)
    const size = type === typeMap.local
      ? await this.calcLocal(fp)
      : await this.calcRemote(fp)
    this.setState({
      loading: false,
      size
    })
  }

  handleSubmit = () => {
    const { fileId, file } = this.state
    if (file?.permission) filesRef.get(fileId)?.changeFileMode({ ...file, permission: file.permission })
    this.onClose()
  }

  renderFooter () {
    if (!this.state.editPermission) {
      return null
    }
    return (
      <Button
        type='primary'
        onClick={this.handleSubmit}
      >
        {e('submit')}
      </Button>
    )
  }

  getFileSize = () => {
    if (!this.state.file) return
    const { isDirectory, size } = this.state.file
    if (isDirectory) {
      return formatFileSize(this.state.size, window.store.config.sftpFileSizeUnit)
    }
    return formatFileSize(size, window.store.config.sftpFileSizeUnit, true)
  }

  renderSizeRow = () => {
    const size = this.getFileSize()
    if (this.state.editPermission) {
      return (
        <>
          <p className='bold'>{e('size')}:</p>
          <p className='pd1b'>{size}</p>
        </>
      )
    }
    return (
      <>
        <p className='bold'>{e('size')}:</p>
        <p className='pd1b'>{size}{this.renderCalc()}</p>
      </>
    )
  }

  renderCalc () {
    if (this.state.file?.isDirectory) {
      const { loading } = this.state
      return (
        <Button
          onClick={this.handleCalc}
          loading={loading}
          disabled={loading}
          className='mg1l'
        >
          {e('calculate')}
        </Button>
      )
    }
    return undefined
  }

  render () {
    const {
      visible,
      tab,
      uidTree = {},
      gidTree = {},
      file,
      editPermission
    } = this.state
    if (!visible || !file || !tab) {
      return null
    }
    const {
      name,
      accessTime,
      modifyTime,
      isDirectory,
      isSymbolicLink,
      mode,
      type,
      owner,
      group
    } = file
    const {
      host,
      port,
      username
    } = tab
    const iconType = isDirectory ? 'folder' : 'file'
    const title = editPermission
      ? `${e('edit')} ` + e(iconType) + ` ${e('permission')}`
      : e(iconType) + ` ${e('attributes')}`
    const ps = {
      open: visible,
      width: 500,
      title,
      footer: this.renderFooter(),
      onCancel: this.onClose
    }
    const fp = fileEntryPath(file)
    const ffp = type === 'local'
      ? fp
      : `${username}@${host}:${port}:${fp}`

    const perms = mode == null ? [] : mode2permission(mode)
    const permission = perms.length ? permission2mode(perms) : '—'

    return (
      <Modal
        {...ps}
      >
        <div className='file-props-wrap relative'>
          <FileIcon
            className='file-icon'
            file={file}
            height={50}
          />
          <div className='file-props'>
            <p className='bold'>{e(iconType)} {e('name')}:</p>
            <p className='pd1b'>
              {
                isSymbolicLink
                  ? <sup className='color-blue symbolic-link-icon'>*</sup>
                  : null
              }
              {name}
            </p>
            <p className='bold'>{e('mode')}: ({permission})</p>
            <div className='pd1b'>
              {
                perms.map((perm) => {
                  return renderPermission(
                    perm,
                    this.onChangePermission
                  )
                })
              }
            </div>
            <p className='bold'>{e('fullPath')}:</p>
            <p className='pd1b'>{ffp}</p>
            <p className='bold'>{e('owner')}</p>
            <p className='pd1b'>{uidTree['' + owner]}</p>
            <p className='bold'>{e('group')}</p>
            <p className='pd1b'>{gidTree['' + group]}</p>
            {this.renderSizeRow()}
            <p className='bold'>{e('accessTime')}:</p>
            <p className='pd1b'>{formatFileTime(accessTime)}</p>
            <p className='bold'>{e('modifyTime')}:</p>
            <p className='pd1b'>{formatFileTime(modifyTime, file.rawModifyTime)}</p>
          </div>
        </div>
      </Modal>
    )
  }
}
