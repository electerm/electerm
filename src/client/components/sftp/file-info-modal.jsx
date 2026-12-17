/**
 * file props
 */

import React from 'react'
import { Button } from 'antd'
import Modal from '../common/modal'
import resolve from '../../common/resolve'
import { formatFileTime } from '../../common/time'
import { update } from 'lodash-es'
import { mode2permission, permission2mode } from '../../common/mode2permission'
import renderPermission from './permission-render'
import FileIcon from './file-icon'
import { formatFileSize } from './file-size'
import { runCmd } from '../terminal/terminal-apis'
import {
  isWin,
  typeMap
} from '../../common/constants'
import { refsStatic, refs } from '../common/ref'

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

  componentDidMount () {
    refsStatic.add('file-modal', this)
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
      size: 0,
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
      file: this.addPermission(file),
      fileId,
      editPermission: true
    })
  }

  addPermission = file => {
    const perms = mode2permission(file.mode)
    const permission = permission2mode(perms)
    const mode = Number('0o' + '10' + permission)
    return {
      ...file,
      permission,
      mode
    }
  }

  onChangePermission = (name, permName) => {
    if (!this.state.editPermission) {
      return
    }
    const { file } = this.state
    const perms = mode2permission(file.mode)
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
      file: {},
      visible: false
    })
    if (this.state.fileId) {
      refs.get(this.state.fileId)?.clearRef()
    }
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
    this.setState({
      loading: false,
      size
    })
  }

  handleSubmit = () => {
    refs.get(this.state.fileId)?.changeFileMode(this.state.file)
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
    const { isDirectory } = this.state.file
    if (isDirectory) {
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
  }

  render () {
    const {
      visible,
      tab,
      uidTree,
      gidTree,
      file,
      editPermission
    } = this.state
    if (!visible) {
      return null
    }
    const {
      name,
      accessTime,
      modifyTime,
      isDirectory,
      isSymbolicLink,
      path,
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
    const fp = resolve(path, name)
    const ffp = type === 'local'
      ? fp
      : `${username}@${host}:${port}:${fp}`

    const perms = mode2permission(mode)
    const permission = permission2mode(perms)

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
