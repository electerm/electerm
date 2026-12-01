/**
 * file section
 */

import React from 'react'
import ExtIcon from './file-icon'
import {
  FolderOutlined,
  FileOutlined,
  ArrowRightOutlined
} from '@ant-design/icons'
import classnames from 'classnames'
import copy from 'json-deep-copy'
import { pick, some } from 'lodash-es'
import Input from '../common/input-auto-focus'
import resolve from '../../common/resolve'
import normalizeRemotePath from '../../common/normalize-remote-path'
import { addClass, removeClass } from '../../common/class'
import {
  mode2permission,
  permission2mode
} from '../../common/mode2permission'
import wait from '../../common/wait'
import {
  fileOperationsMap,
  isWin, transferTypeMap, typeMap,
  paneMap,
  isMacJs, maxEditFileSize, ctrlOrCmd
} from '../../common/constants'
import sorter from '../../common/index-sorter'
import { getFolderFromFilePath, getLocalFileInfo } from './file-read'
import { readClipboard, copy as copyToClipboard, hasFileInClipboardText } from '../../common/clipboard'
import { getDropFileList } from '../../common/file-drop-utils'
import { formatFileTime } from '../../common/time'
import { filesize } from 'filesize'
import { createTransferProps } from './transfer-common'
import generate from '../../common/uid'
import sanitizeFilename from '../../common/sanitize-filename'
import {
  clickRenameDelay,
  shouldArmClickRename
} from '../../common/click-rename'
import { openTextEditor } from '../text-editor/open-text-editor'
import { refsStatic, refs, filesRef } from '../common/ref'
import iconsMap from '../sys-menu/icons-map'
import message from '../common/message'

const e = window.translate

const fileItemCls = 'sftp-item'
const onDragCls = 'sftp-ondrag'
const onDragOverCls = 'sftp-dragover'
const onMultiDragCls = 'sftp-dragover-multi'

export default class FileSection extends React.Component {
  constructor (props) {
    super(props)
    this.state = {
      file: props.file,
      overwriteStrategy: '',
      dropdownOpen: false
    }
    // Create ref
    this.domRef = React.createRef()
    this.id = 'file-' + this.props.file.id
  }

  componentDidMount () {
    filesRef.add(this.id, this)
    this.applyStyle()
  }

  componentDidUpdate (prevProps, prevState) {
    if (
      !prevState.file.id &&
      this.state.file.id
    ) {
      this.applyStyle()
    }
  }

  componentWillUnmount () {
    filesRef.remove(this.id)
    clearTimeout(this.timer)
    this.timer = null
    this.cancelClickRename()
    this.domRef = null
    this.dropTarget = null
    this.removeFileEditEvent()
  }

  clearRef = () => {
    refs.remove(this.id)
  }

  get editor () {
    return refsStatic.get('text-editor')
  }

  // handleDropdownOpenChange = (open) => {
  //   if (open) {
  //     this.forceUpdate()
  //   }
  // }

  applyStyle = () => {
    if (!this.domRef) {
      return
    }
    const {
      id,
      type
    } = this.props
    const headers = document.querySelectorAll(
      `#id-${id} .${type} .sftp-file-table-header .sftp-header-box`
    )
    this.domRef.current?.querySelectorAll('.sftp-file-prop').forEach((n, i) => {
      const h = headers[i]
      if (h) {
        const s = pick(h.style, ['width', 'left'])
        Object.assign(n.style, s)
      }
    })
  }

  onCopy = (targetFiles, isCut) => {
    const { file } = this.state
    const selected = this.isSelected(file.id)
    const files = targetFiles ||
      (
        selected
          ? this.props.getSelectedFiles()
          : [file]
      )
    const prefix = file.type === typeMap.remote
      ? 'remote:'
      : ''
    const textToCopy = files.map(f => {
      return prefix + resolve(f.path, f.name)
    }).join('\n')
    copyToClipboard(textToCopy)
    window.store.fileOperation = isCut ? fileOperationsMap.mv : fileOperationsMap.cp
  }

  onCopyPath = (targetFiles) => {
    const { file } = this.state
    const selected = this.isSelected(file.id)
    const files = targetFiles ||
      (
        selected
          ? this.props.getSelectedFiles()
          : [file]
      )
    const textToCopy = files.map(f => {
      return resolve(f.path, f.name)
    }).join('\n')
    copyToClipboard(textToCopy)
  }

  onCut = (targetFiles) => {
    this.onCopy(targetFiles, true)
  }

  getTransferType = fileType => {
    return fileType !== typeMap.local
      ? transferTypeMap.upload
      : transferTypeMap.download
  }

  onPaste = async () => {
    const { type } = this.state.file
    const path = this.props[type + 'Path']
    const clickBoardText = readClipboard()
    const fileNames = clickBoardText.split('\n')
    const res = []
    const operation = this.props.fileOperation || fileOperationsMap.cp
    for (let i = 0, len = fileNames.length; i < len; i++) {
      const item = fileNames[i]
      const isRemote = item.startsWith('remote:')
      const fromPath = isRemote
        ? item.replace(/^remote:/, '')
        : item
      const { name } = getFolderFromFilePath(fromPath, isRemote)
      const toPath = resolve(path, sanitizeFilename(name))
      res.push({
        typeFrom: isRemote ? typeMap.remote : typeMap.local,
        typeTo: type,
        fromPath,
        toPath,
        id: generate(),
        host: this.props.tab?.host,
        tabType: this.props.tab?.type,
        ...createTransferProps(this.props),
        operation
      })
    }
    this.props.addTransferList(res)
  }

  onDragStart = e => {
    this.cancelClickRename()
    this.props.modifier({
      onDrag: true
    })
    const cls = this.props.selectedFiles.size > 1
      ? onDragCls + ' ' + onMultiDragCls
      : onDragCls
    addClass(this.domRef.current, cls)
    const transferProps = createTransferProps(this.props)
    const selected = this.isSelected(this.props.file.id)
    const dragFiles = selected
      ? this.props.getSelectedFiles()
      : [this.props.file]
    const filesWithMeta = dragFiles.map(file => {
      return {
        ...file,
        host: this.props.tab?.host,
        tabType: this.props.tab?.type,
        tabId: transferProps.tabId,
        title: transferProps.title
      }
    })
    e.dataTransfer.setData('fromFile', JSON.stringify(filesWithMeta))
  }

  getDropFileList = data => {
    return getDropFileList(data)
  }

  onDragEnd = () => {
    this.props.modifier({
      onDrag: false
    })
    removeClass(this.domRef.current, onDragCls, onMultiDragCls)
    document.querySelectorAll('.' + onDragOverCls).forEach((d) => {
      removeClass(d, onDragOverCls)
    })
  }

  onDrop = async e => {
    e.preventDefault()
    const fromFileManager = !!e?.dataTransfer?.files?.length
    let { target } = e
    if (!target) {
      return
    }
    const fromFiles = this.getDropFileList(e.dataTransfer)
    if (!fromFiles) {
      return
    }

    while (!target.className.includes(fileItemCls)) {
      target = target.parentNode
    }
    const id = target.getAttribute('data-id')
    const type = target.getAttribute('data-type')
    if (!type) {
      return
    }
    let toFile = this.props[type + 'FileTree'].get(id) || {}
    if (!toFile.id || !toFile.isDirectory) {
      toFile = {
        type,
        ...getFolderFromFilePath(this.props[type + 'Path'], type === typeMap.remote),
        isDirectory: false
      }
    }
    this.onDropFile(fromFiles, toFile, fromFileManager)
  }

  onDropFile = async (fromFiles, toFile, fromFileManager) => {
    const { type: fromType } = fromFiles[0]
    const {
      id,
      type: toType,
      isDirectory: isDirectoryTo
    } = toFile

    let operation = ''
    const targetHost = this.props.tab?.host
    const isCrossHostRemoteDrop = !fromFileManager &&
      fromType === typeMap.remote &&
      toType === typeMap.remote &&
      fromFiles.every(file => file?.host && file.host !== targetHost)

    if (isCrossHostRemoteDrop) {
      const handled = refsStatic.get('remote2remote-handlers')?.onRemote2RemoteDrop({
        fromFiles,
        toFile,
        targetTab: this.props.tab
      })
      if (handled) {
        return
      }
    }

    // same side and drop to file = drop to folder
    if (!fromFileManager && fromType === toType && !isDirectoryTo) {
      return
    }

    // drop from file manager
    if (fromFileManager && toType === typeMap.local) {
      operation = fileOperationsMap.cp
      if (id) {
        toFile = {
          ...toFile,
          ...getFolderFromFilePath(this.getDropTargetPath(toFile)),
          id: undefined
        }
      }
    }

    // same side and drop to folder, do mv
    if (fromType === toType && isDirectoryTo && !fromFileManager) {
      operation = fileOperationsMap.mv
    }

    // other side, do transfer
    let files = fromFiles
    if (fromFileManager) {
      files = await this.filterFiles(fromFiles)
    }
    this.transferDrop(files, toFile, operation)
  }

  filterFiles = async (files) => {
    const res = []
    for (const file of files) {
      const { name, path } = file
      const info = await getLocalFileInfo(
        resolve(path, name)
      ).catch(console.log)
      if (info) {
        res.push(info)
      }
    }
    return res
  }

  // The row a file is dropped on is not always a folder: a plain file row, the
  // "empty" placeholder row (name: '', not in the file tree) and the
  // file-system root all mean "put it in the folder I am looking at". Resolving
  // an empty name gives a literal `unnamed` folder
  // (`resolve('', sanitizeFilename('')) === '/unnamed'`), and at the root there
  // is no name to resolve at all, so use the current path in those cases.
  getDropTargetPath = (toFile) => {
    const { name, path, type } = toFile
    if (!name) {
      return this.props[type + 'Path'] || path || '/'
    }
    return resolve(path, sanitizeFilename(name))
  }

  transferDrop = (fromFiles, toFile, operation) => {
    const files = this.isSelected(fromFiles[0]?.id)
      ? this.props.getSelectedFiles()
      : fromFiles
    return this.doTransferSelected(
      null,
      files,
      this.getDropTargetPath(toFile),
      toFile.type,
      operation
    )
  }

  isSelected = (fileId = '') => {
    return this.props.selectedFiles.has(fileId)
  }

  doRename = () => {
    const file = copy(this.state.file)
    file.nameTemp = file.name
    file.isEditing = true
    this.props.modifier({
      onEditFile: true
    })
    this.setState({
      file
    })
  }

  cancelClickRename = () => {
    clearTimeout(this.renameTimer)
    this.renameTimer = null
  }

  // Click an already selected item to rename it, like the OS file managers.
  // The rename is delayed by the double-click interval so a double click
  // (open file / enter directory) cancels it instead.
  armClickRename = () => {
    this.cancelClickRename()
    this.renameTimer = setTimeout(this.commitClickRename, clickRenameDelay)
  }

  commitClickRename = () => {
    this.renameTimer = null
    // Selection may have moved on while the timer was pending
    if (!shouldArmClickRename({
      file: this.state.file,
      selectedIds: this.props.selectedFiles,
      isMobile: !!window.store.isMobile
    })) {
      return
    }
    this.doRename()
  }

  editPermission = () => {
    this.openFileModeModal(this.state.file)
  }

  showInfo = () => {
    const { type } = this.props
    refsStatic.get('file-modal')?.showFileInfoModal({
      file: this.state.file,
      tab: this.props.tab,
      visible: true,
      pid: this.props.pid,
      uidTree: this.props[`${type}UidTree`],
      gidTree: this.props[`${type}GidTree`]
    }, this.props.sftp)
  }

  getExt = (name = '') => {
    const parts = String(name).split('.')
    if (parts.length < 2) {
      return ''
    }
    return parts[parts.length - 1].toLowerCase()
  }

  showCompare = () => {
    const { type } = this.props
    const selected = this.props.getSelectedFiles().filter(f => !f.isDirectory)
    if (selected.length !== 2) {
      return
    }
    refsStatic.get('file-compare-modal')?.showFileCompareModal({
      file1: selected[0],
      file2: selected[1],
      tab: this.props.tab,
      uidTree: this.props[`${type}UidTree`],
      gidTree: this.props[`${type}GidTree`]
    })
  }

  canCompare = () => {
    const { selectedFiles } = this.props
    if (!selectedFiles || selectedFiles.size !== 2) {
      return false
    }
    const selected = this.props.getSelectedFiles()
    if (selected.length !== 2) {
      return false
    }
    if (selected.some(f => f.isDirectory || !f.id)) {
      return false
    }
    const ext1 = this.getExt(selected[0].name)
    const ext2 = this.getExt(selected[1].name)
    return ext1 === ext2
  }

  cancelNew = (type) => {
    let list = this.props[type]
    list = list.filter(p => p.id)
    this.props.modifier({
      [type]: list
    })
  }

  localCreateNew = async file => {
    const { nameTemp, isDirectory } = file
    const { localPath } = this.props
    const p = resolve(localPath, nameTemp)
    const func = isDirectory
      ? window.fs.mkdir
      : window.fs.touch
    const res = await func(p)
      .then(() => true)
      .catch(window.store.onError)
    if (res) {
      this.props.localList()
    }
  }

  remoteCreateNew = async file => {
    const { nameTemp, isDirectory } = file
    const { remotePath, sftp } = this.props
    const p = resolve(remotePath, nameTemp)
    const func = isDirectory
      ? sftp.mkdir
      : sftp.touch
    const res = await func(p)
      .then(() => true)
      .catch(window.store.onError)
    if (res) {
      await wait(500)
      await this.props.remoteList()
    }
  }

  selectAll = (e) => {
    const { type } = this.props.file
    this.props.selectAll(type, e)
  }

  createNew = file => {
    const { type } = file
    return this[`${type}CreateNew`](file)
  }

  getShiftSelected (file, type) {
    const indexs = this.props.getSelectedFiles().map(
      this.props.getIndex
    )
    const i = this.props.getIndex(file)
    const lastI = this.props.getIndex(this.props.lastClickedFile)
    const arr = [...indexs, i].sort(sorter)
    const last = arr.length - 1
    const from = arr[0]
    const to = arr[last]
    let [start, end] = [from, to]
    if (indexs.includes(i)) {
      const other = lastI > i ? from : to
      ;[start, end] = [other, i].sort(sorter)
    }
    return this.props.getFileList(type).slice(start, end + 1)
  }

  onClick = e => {
    const { file } = this.state
    const {
      id,
      type,
      isParent,
      isEmpty
    } = file
    if (isEmpty || isParent) {
      this.cancelClickRename()
      return this.props.modifier({
        selectedFiles: new Set()
      })
    }
    // Selection before this click decides whether this is the "second click"
    const selectedBefore = this.props.selectedFiles
    this.props.modifier({
      lastClickedFile: file
    })
    this.onDragEnd(e)
    const selectedFilesOld = this.props.getSelectedFiles()
    const isSameSide = selectedFilesOld.length &&
      type === selectedFilesOld[0].type
    let selectedFiles = [file]
    if (isSameSide) {
      if (
        (e.ctrlKey && !isMacJs) ||
        (e.metaKey && isMacJs)
      ) {
        const isSelected = some(
          selectedFilesOld,
          s => s.id === id
        )
        selectedFiles = isSelected
          ? selectedFilesOld.filter(s => s.id !== id)
          : [
              ...copy(selectedFilesOld),
              file
            ]
      } else if (e.shiftKey) {
        selectedFiles = this.getShiftSelected(file, type)
      }
    }
    this.props.modifier({
      selectedFiles: new Set(selectedFiles.map(f => f.id)),
      selectedType: type,
      lastClickedFile: file
    })
    if (shouldArmClickRename({
      file,
      selectedIds: selectedBefore,
      modifierKey: e.ctrlKey || e.metaKey || e.shiftKey,
      isMobile: !!window.store.isMobile
    })) {
      this.armClickRename()
    } else {
      this.cancelClickRename()
    }
  }

  changeFileMode = async (file) => {
    this.clearRef()
    const { permission, type, path, name } = file
    const func = type === typeMap.local
      ? window.fs.chmod
      : this.props.sftp.chmod
    const p = resolve(path, name)
    await func(p, permission).catch(window.store.onError)
    this.props[type + 'List']()
  }

  openFileModeModal = () => {
    const { type } = this.props
    refs.add(this.id, this)
    refsStatic.get('file-modal')?.showFileModeModal(
      {
        tab: this.props.tab,
        visible: true,
        uidTree: this.props[`${type}UidTree`],
        gidTree: this.props[`${type}GidTree`]
      },
      this.state.file,
      this.id
    )
  }

  handleBlur = () => {
    const file = copy(this.state.file)
    const { nameTemp, name, type, id } = this.state.file
    if (name === nameTemp) {
      // Edit ended without a change, so nothing will refresh the list and
      // clear the flag that turns off type-to-filter/Enter while editing.
      if (!id) {
        this.props.modifier({
          onEditFile: false
        })
        return this.cancelNew(type)
      }
      delete file.nameTemp
      delete file.isEditing
      this.props.modifier({
        onEditFile: false
      })
      return this.setState({
        file
      })
    }
    if (!id) {
      return this.createNew(file)
    }
    this.rename(name, nameTemp)
  }

  rename = (oldname, newname) => {
    const { type } = this.props.file
    return this[`${type}Rename`](oldname, newname)
  }

  localRename = async (oldname, newname) => {
    const { localPath } = this.props
    const p1 = resolve(localPath, oldname)
    const p2 = resolve(localPath, newname)
    await window.fs.rename(p1, p2).catch(window.store.onError)
    this.props.localList()
  }

  remoteRename = async (oldname, newname) => {
    const { remotePath, sftp } = this.props
    const p1 = resolve(remotePath, oldname)
    const p2 = resolve(remotePath, newname)
    const res = await sftp.rename(p1, p2)
      .catch(window.store.onError)
      .then(() => true)
    if (res) {
      this.props.remoteList()
    }
  }

  handleChange = e => {
    const nameTemp = e.target.value
    const file = copy(this.state.file)
    file.nameTemp = nameTemp
    this.setState({
      file
    })
  }

  enterDirectory = (e, file = this.state.file) => {
    e && e.stopPropagation && e.stopPropagation()
    this.cancelClickRename()
    const { type, name, isParent } = file
    const n = `${type}Path`
    const path = isParent ? file.path : this.props[n]
    let np = resolve(path, name)
    if (type === typeMap.remote) {
      np = normalizeRemotePath(np)
    }
    const op = this.props[type + 'Path']
    this.props.modifier({
      [n]: np,
      [n + 'Temp']: np
    }, () => this.props[`${type}List`](
      undefined,
      undefined,
      op
    ))
  }

  openFile = file => {
    const filePath = resolve(file.path, file.name)
    window.fs.openFile(filePath)
      .catch(window.store.onError)
  }

  removeFileEditEvent = () => {
    this.clearRef()
    if (this.watchingFile) {
      window.pre.ipcOffEvent('file-change', this.onFileChange)
      window.pre.runGlobalAsync('unwatchFile', this.watchingFile)
      window.fs.unlink(this.watchingFile).catch(console.log)
      delete this.watchingFile
    }
  }

  editWithSystemEditor = async (text) => {
    const {
      path,
      name,
      type
    } = this.state.file
    let tempPath = ''
    if (type === typeMap.local) {
      tempPath = window.pre.resolve(path, name)
    } else {
      const id = generate()
      const safeName = sanitizeFilename(name)
      tempPath = window.pre.resolve(
        window.pre.tempDir, `electerm-temp-${id}-${safeName}`
      )
      // Defense-in-depth: verify the resolved path stays within tempDir
      if (!tempPath.startsWith(window.pre.tempDir + window.pre.sep)) {
        message.error(e('invalidTempFilePath'))
        return
      }
      await window.fs.writeFile(tempPath, text)
    }
    this.watchingFile = tempPath
    this.watchFile(tempPath)
  }

  editWithCustomEditor = async (text, editorCommand) => {
    const {
      path,
      name,
      type
    } = this.state.file
    let tempPath = ''
    if (type === typeMap.local) {
      tempPath = window.pre.resolve(path, name)
    } else {
      const id = generate()
      const safeName = sanitizeFilename(name)
      tempPath = window.pre.resolve(
        window.pre.tempDir, `electerm-temp-${id}-${safeName}`
      )
      // Defense-in-depth: verify the resolved path stays within tempDir
      if (!tempPath.startsWith(window.pre.tempDir + window.pre.sep)) {
        message.error(e('invalidTempFilePath'))
        return
      }
      await window.fs.writeFile(tempPath, text)
    }
    this.watchingFile = tempPath
    window.pre.runGlobalAsync('watchFile', tempPath)
    await window.pre.runGlobalAsync('openFileWithEditor', tempPath, editorCommand)
    window.pre.ipcOnEvent('file-change', this.onFileChange)
  }

  onFileChange = (e, text) => {
    this.editor?.editWithSystemEditorDone({
      id: this.id,
      text
    })
  }

  watchFile = async (tempPath) => {
    window.pre.runGlobalAsync('watchFile', tempPath)
    window.fs.openFile(tempPath)
      .catch(window.store.onError)
    window.pre.showItemInFolder(tempPath)
    window.pre.ipcOnEvent('file-change', this.onFileChange)
  }

  gotoFolderInTerminal = () => {
    const {
      path, name
    } = this.state.file
    let rp = path ? resolve(path, name) : this.props[`${this.props.type}Path`]
    if (this.props.type === typeMap.remote) {
      rp = this.convertSftpPathToTerminalPath(rp)
    }
    this.props.tab.pane = paneMap.terminal
    refs.get('term-' + this.props.tab.id)?.cd(rp)
  }

  convertSftpPathToTerminalPath = (p) => {
    const m = p.match(/^\/([a-zA-Z]:)(.*)$/)
    if (m) {
      return m[1] + m[2].replace(/\//g, '\\')
    }
    return p
  }

  fetchEditorText = async (path, type) => {
    // const sftp = sftpFunc()
    const text = typeMap.remote === type
      ? await this.props.sftp.readFile(path)
      : await window.fs.readFile(path)
    return text
  }

  onSubmitEditFile = async (mode, type, path, text, noClose) => {
    const r = typeMap.remote === type
      ? await this.props.sftp.writeFile(
        path,
        text,
        mode
      ).catch(window.store.onError)
      : await window.fs.writeFile(
        path,
        text,
        mode
      ).catch(window.store.onError)
    const data = {
      loading: false
    }
    if (r && !noClose) {
      data.id = ''
      data.file = null
      data.text = ''
    }
    this.clearRef()
    this.editor?.setState(data)
    if (r && !noClose) {
      this.props[`${type}List`]()
    }
  }

  editFile = () => {
    refs.add(this.id, this)
    // editor is lazy loaded, this will mount it on demand
    openTextEditor({
      id: this.id,
      file: this.state.file
    })
  }

  transferOrEnterDirectory = async (e, edit) => {
    // Double click means open, never rename
    this.cancelClickRename()
    const { file } = this.state
    const { isDirectory, type, size } = file
    const isLocal = type === typeMap.local
    const isRemote = type === typeMap.remote
    if (isDirectory) {
      return this.enterDirectory(e)
    }
    if (!edit && isLocal) {
      return this.openFile(this.state.file)
    }
    const remoteEdit = !edit && isRemote && size < maxEditFileSize
    if (
      edit === true || remoteEdit
    ) {
      return this.editFile()
    }
    if (
      this.props.tab?.host
    ) {
      this.transfer()
    }
  }

  getTransferList = async (
    file,
    toPathBase,
    _typeTo,
    operation
  ) => {
    const { name, path, type } = file
    const isLocal = type === typeMap.local
    let typeTo = isLocal
      ? typeMap.remote
      : typeMap.local
    if (_typeTo) {
      typeTo = _typeTo
    }
    let toPath = isLocal
      ? this.props[typeMap.remote + 'Path']
      : this.props[typeMap.local + 'Path']
    if (toPathBase) {
      toPath = toPathBase
    }
    toPath = resolve(toPath, sanitizeFilename(name))
    const obj = {
      host: this.props.tab?.host,
      tabType: this.props.tab?.type,
      typeFrom: type,
      typeTo,
      fromPath: resolve(path, name),
      toPath,
      fromFile: file,
      id: generate(),
      ...createTransferProps(this.props),
      operation
    }
    return [obj]
  }

  doTransferSelected = async (
    e,
    selectedFiles = this.props.getSelectedFiles(),
    toPathBase,
    typeTo,
    operation
  ) => {
    let all = []
    for (const f of selectedFiles) {
      const arr = await this.getTransferList(f, toPathBase, typeTo, operation)
      all = [
        ...all,
        ...arr
      ]
    }
    this.props.addTransferList(all)
  }

  transfer = async (mapper) => {
    const { file } = this.state
    const arr = await this.getTransferList(file)
    if (mapper) {
      arr.forEach(mapper)
    }
    this.props.addTransferList(arr)
  }

  doEnterDirectory = (e) => {
    this.enterDirectory(e)
  }

  refresh = () => {
    this.props.onGoto(this.props.file.type)
  }

  shouldShowSelectedMenu = () => {
    const {
      file: {
        id
      },
      selectedFiles
    } = this.props
    return id &&
      selectedFiles.size > 1 &&
      selectedFiles.has(id)
  }

  del = async () => {
    const delSelected = this.shouldShowSelectedMenu()
    const { file } = this.props
    const { type } = file
    const files = delSelected
      ? this.props.getSelectedFiles()
      : [file]
    await this.props.delFiles(type, files)
  }

  doTransfer = () => {
    this.transfer()
  }

  newFile = () => {
    return this.newItem(false)
  }

  newDirectory = () => {
    return this.newItem(true)
  }

  showInDefaultFileManager = () => {
    const { path, name } = this.state.file
    const p = resolve(path, name)
    window.pre.showItemInFolder(p)
  }

  downloadFromBrowser = async () => {
    const { path, name, isDirectory } = this.state.file
    const p = resolve(path, name)
    if (window.et.downloadFromBrowser) {
      return window.et.downloadFromBrowser(p)
    }
    const url = '/api/download?path=' + encodeURIComponent(p)
    const res = await window.api.fetch(url)
      .catch(window.store.onError)
    if (!res) return
    const blob = await res.blob()
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = isDirectory ? name + '.tar.gz' : name
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    URL.revokeObjectURL(a.href)
  }

  newItem = (isDirectory) => {
    const { type } = this.state.file
    const list = copy(this.props[type])
    list.unshift({
      name: '',
      nameTemp: '',
      isDirectory,
      isEditing: true,
      type
    })
    this.props.modifier({
      [type]: list,
      onEditFile: true
    })
  }

  renderDelConfirmTitle (shouldShowSelectedMenu) {
    const { file } = this.props
    const files = shouldShowSelectedMenu
      ? this.props.getSelectedFiles()
      : [file]
    return this.props.renderDelConfirmTitle(files, true)
  }

  showModeEdit (type, isRealFile) {
    if (!isRealFile) {
      return false
    }
    if (type === typeMap.remote) {
      return true
    }
    return !isWin
  }

  handleContextMenuCapture = (e) => {
    this.props.setClickFileId(this.id)
    if (!this.isSelected(this.state.file.id)) {
      this.onClick(e)
    }
    this.contextMenuPosition = {
      clientY: e.clientY
    }
  }

  itemToMenuFormat = (r) => {
    const { func, text, disabled, icon, subText, requireConfirm } = r
    const IconCom = iconsMap[icon]
    return {
      key: func,
      label: text,
      disabled,
      icon: <IconCom />,
      extra: subText,
      danger: requireConfirm
    }
  }

  renderContextMenu = () => {
    const items = this.renderContextItems()

    // Check if we need to split the menu
    if (this.contextMenuPosition) {
      const windowHeight = window.innerHeight
      const { clientY } = this.contextMenuPosition
      const estimatedMenuHeight = items.length * 32 // Approximate height per menu item
      const availableHeight = windowHeight - clientY

      // If menu would extend beyond window, split into two parts
      if (estimatedMenuHeight > availableHeight && items.length > 6) {
        const firstHalf = items.slice(0, Math.ceil(items.length / 2))
        const secondHalf = items.slice(Math.ceil(items.length / 2))

        // Create "More..." submenu with second half of items
        const moreSubmenu = {
          key: 'more-submenu',
          label: '…',
          icon: <ArrowRightOutlined />,
          children: secondHalf.map(this.itemToMenuFormat)
        }

        // Return first half + "More..." submenu
        return [...firstHalf.map(this.itemToMenuFormat), moreSubmenu]
      }
    }

    // Otherwise return normal menu
    return items.map(this.itemToMenuFormat)
  }

  renderContextItems () {
    const {
      file: {
        type,
        isDirectory,
        size,
        id,
        isEmpty,
        isParent
      },
      selectedFiles,
      tab
    } = this.props
    const isRealFile = !isEmpty && !isParent
    const hasHost = !!tab.host
    const { enableSsh } = tab
    const isLocal = type === typeMap.local
    const isRemote = type === typeMap.remote
    const transferText = isLocal
      ? e(transferTypeMap.upload)
      : e(transferTypeMap.download)
    const iconType = isLocal
      ? 'CloudUploadOutlined'
      : 'CloudDownloadOutlined'
    const len = selectedFiles.size
    const shouldShowSelectedMenu = id &&
      len > 1 &&
      selectedFiles.has(id)
    const delTxt = shouldShowSelectedMenu ? `${e('del')}:${e('selected')}(${len})` : e('del')
    const canPaste = hasFileInClipboardText()
    const showEdit = !isDirectory && id &&
      size < maxEditFileSize
    const res = []
    if (isDirectory && isRealFile) {
      res.push({
        func: 'doEnterDirectory',
        icon: 'EnterOutlined',
        text: e('open')
      })
    }
    if (shouldShowSelectedMenu && hasHost) {
      res.push({
        func: 'doTransferSelected',
        icon: iconType,
        text: `${transferText}:${e('selected')}(${len})`
      })
    }
    if (
      isDirectory &&
      (
        (hasHost && enableSsh !== false && isRemote) ||
        (isLocal && !hasHost)
      ) &&
      !this.props.isFtp
    ) {
      res.push({
        func: 'gotoFolderInTerminal',
        icon: 'CodeOutlined',
        text: e('gotoFolderInTerminal')
      })
    }
    if (!(!isRealFile || !hasHost || shouldShowSelectedMenu)) {
      res.push({
        func: 'doTransfer',
        icon: iconType,
        text: transferText
      })
    }
    if (!isDirectory && isRealFile && isLocal) {
      res.push({
        func: 'transferOrEnterDirectory',
        icon: 'ArrowRightOutlined',
        text: e('open')
      })
    }
    if (isRealFile && isLocal) {
      res.push({
        func: 'showInDefaultFileManager',
        icon: 'ContainerOutlined',
        text: e('showInDefaultFileMananger')
      })
    }
    if (isLocal && isRealFile && window.et.isWebApp) {
      res.push({
        func: 'downloadFromBrowser',
        icon: 'DownloadOutlined',
        text: e('downloadFromBrowser')
      })
    }
    if (showEdit) {
      res.push({
        func: 'editFile',
        icon: 'EditOutlined',
        text: e('edit')
      })
    }
    if (isRealFile) {
      res.push({
        func: 'del',
        icon: 'CloseCircleOutlined',
        text: delTxt,
        requireConfirm: true
      })
      res.push({
        func: 'onCopy',
        icon: 'CopyOutlined',
        text: e('copy'),
        subText: `${ctrlOrCmd}+c`
      })
      res.push({
        func: 'onCut',
        icon: 'FileExcelOutlined',
        text: e('cut'),
        subText: `${ctrlOrCmd}+x`
      })
    }
    res.push({
      func: 'onPaste',
      icon: 'CopyOutlined',
      text: e('paste'),
      disabled: !canPaste,
      subText: `${ctrlOrCmd}+v`
    })
    if (isRealFile) {
      res.push({
        func: 'doRename',
        icon: 'EditOutlined',
        text: e('rename')
      })
      res.push({
        func: 'onCopyPath',
        icon: 'CopyOutlined',
        text: e('copyFilePath')
      })
    }
    if (enableSsh !== false || isLocal) {
      res.push({
        func: 'newFile',
        icon: 'FileAddOutlined',
        text: e('newFile')
      })
      res.push({
        func: 'newDirectory',
        icon: 'FolderAddOutlined',
        text: e('newFolder')
      })
    }
    res.push({
      func: 'selectAll',
      icon: 'CheckSquareOutlined',
      text: e('selectAll'),
      subText: `${ctrlOrCmd}+a`
    })
    res.push({
      func: 'refresh',
      icon: 'ReloadOutlined',
      text: e('refresh')
    })
    if (
      this.showModeEdit(type, isRealFile) &&
      !this.props.isFtp
    ) {
      res.push({
        func: 'editPermission',
        icon: 'LockOutlined',
        text: e('editPermission')
      })
    }
    if (isRealFile) {
      res.push({
        func: 'showInfo',
        icon: 'InfoCircleOutlined',
        text: e('info')
      })
    }
    if (this.canCompare()) {
      res.push({
        func: 'showCompare',
        icon: 'SwapOutlined',
        text: e('compare')
      })
    }
    return res
  }

  onContextMenu = ({ key }) => {
    // If it's not the submenu itself
    if (key !== 'more-submenu') {
      this[key]()
    }
  }

  renderEditing (file) {
    const {
      nameTemp,
      isDirectory
    } = file
    const Icon = isDirectory ? FolderOutlined : FileOutlined
    const pre = <Icon />
    return (
      <div className='sftp-item'>
        <Input
          value={nameTemp}
          prefix={pre}
          selectall
          onChange={this.handleChange}
          onBlur={this.handleBlur}
          onPressEnter={this.handleBlur}
        />
      </div>
    )
  }

  renderProp = ({ id, size }) => {
    const { file } = this.state
    let value = file[id]
    let typeIcon = null
    let symbolicLinkText = null
    const {
      isDirectory,
      isSymbolicLink,
      isParent
    } = file
    if (isDirectory && id === 'size') {
      value = null
    } else if (!isDirectory && id === 'size') {
      value = filesize(Number(value) || 0)
    } else if (id === 'owner') {
      const { type } = this.props
      value = this.props[`${type}UidTree`]['' + value] || value
    } else if (id === 'group') {
      const { type } = this.props
      value = this.props[`${type}GidTree`]['' + value] || value
    }
    if (id === 'name') {
      // const Icon = isDirectory
      //   ? FolderOutlined
      //   : FileOutlined
      typeIcon = <ExtIcon file={file} className='mg1r' />
      symbolicLinkText = isSymbolicLink
        ? <sup className='color-blue symbolic-link-icon'>*</sup>
        : null
    } else if (id === 'mode') {
      value = permission2mode(mode2permission(value))
    } else if (id.toLowerCase().includes('time')) {
      value = formatFileTime(value, id === 'modifyTime' && file.rawModifyTime)
    }
    const divProps = {
      className: `sftp-file-prop noise shi-${id}`,
      style: {
        width: size + '%',
        flexBasis: `${size}%`
      },
      title: value
    }
    if (isParent && id !== 'name') {
      value = null
      divProps.title = ''
    } else if (isParent && id === 'name') {
      value = '..'
    }
    return (
      <div
        {...divProps}
        key={id}
      >
        {typeIcon}
        {symbolicLinkText}
        {value}
      </div>
    )
  }

  render () {
    const { type, selectedFiles, draggable = true, properties = [], onDragStart, cls = '' } = this.props
    const { file } = this.state
    const {
      isDirectory,
      id,
      isEditing,
      isParent
    } = file
    if (isEditing) {
      return this.renderEditing(file)
    }
    const selected = selectedFiles.has(id)
    const className = classnames('sftp-item', cls, type, {
      directory: isDirectory,
      selected
    })
    const props = {
      className,
      draggable: draggable && !isParent,
      onDragStart: onDragStart || this.onDragStart,
      'data-id': id,
      id: this.id,
      'data-type': type,
      title: file.name
    }
    return (
      <div
        ref={this.domRef}
        {...props}
        onContextMenu={this.handleContextMenuCapture}
      >
        <div className='file-bg' />
        <div className='file-props-div'>
          {
            properties.map(this.renderProp)
          }
        </div>
      </div>
    )
  }
}
