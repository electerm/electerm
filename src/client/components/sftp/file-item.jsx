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
import { rangeSelection } from './directory-view'
import { dropRoute } from './drop-route.js'
import { getDropTargetPath, getTargetName } from './drop-target-path'
import Input from '../common/input-auto-focus'
import { fileEntryPath, fileInputPath, fileSeparator } from '../../common/resolve'
import { sftpPathForTerminal } from '../../common/normalize-remote-path'
import { addClass, removeClass } from '../../common/class'
import {
  mode2permission,
  permission2mode,
  keepFolderSpecialBits
} from '../../common/mode2permission'
import wait from '../../common/wait'
import {
  fileOperationsMap,
  isWin, transferTypeMap, typeMap,
  paneMap,
  isMacJs, maxEditFileSize, ctrlOrCmd
} from '../../common/constants'
import { getFolderFromFilePath, getLocalFileInfo } from './file-read'
import { readClipboard, copy as copyToClipboard, hasFileInClipboardText } from '../../common/clipboard'
import { getDropFileList } from '../../common/file-drop-utils'
import { formatFileTime } from '../../common/time'
import { formatFileSize } from './file-size'
import { createTransferProps } from './transfer-common'
import generate from '../../common/uid'
import sanitizeFilename from '../../common/sanitize-filename'
import {
  clickRenameDelay,
  shouldArmClickRename
} from '../../common/click-rename'
import { openTextEditor } from '../text-editor/open-text-editor'
import { getAutoOpenCustomEditorCommand, openWatchedEditor } from '../text-editor/custom-editor'
import { refsStatic, refs, filesRef, getTerminalRef } from '../common/ref'
import iconsMap from '../sys-menu/icons-map'
import message from '../common/message'
import { offeredTabs } from '../../store/transfer-list'
import { chooseSaveDirectory } from '../../common/choose-save-folder'

const e = window.translate

const fileItemCls = 'sftp-item'
const onDragCls = 'sftp-ondrag'
const onDragOverCls = 'sftp-dragover'
const onMultiDragCls = 'sftp-dragover-multi'
// The same draft can move to a new virtual row while its save is pending.
const savingDrafts = new WeakSet()

export default class FileSection extends React.Component {
  constructor (props) {
    super(props)
    this.domRef = React.createRef()
    this.id = 'file-' + this.props.file.id
  }

  componentDidMount () {
    filesRef.add(this.id, this)
  }

  get file () {
    return this.props.draft || this.props.file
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

  onCopy = (targetFiles, isCut) => {
    const { file } = this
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
      return prefix + fileEntryPath(f)
    }).join('\n')
    copyToClipboard(textToCopy)
    window.store.fileOperation = isCut ? fileOperationsMap.mv : fileOperationsMap.cp
  }

  onCopyPath = (targetFiles) => {
    const { file } = this
    const selected = this.isSelected(file.id)
    const files = targetFiles ||
      (
        selected
          ? this.props.getSelectedFiles()
          : [file]
      )
    const textToCopy = files.map(fileEntryPath).join('\n')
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
    const { type } = this.file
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
      const typeFrom = isRemote ? typeMap.remote : typeMap.local
      const toPath = fileEntryPath({ type, path, name: getTargetName(name, typeFrom, type, path) })
      res.push({
        typeFrom,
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
    if (!fromFiles?.length) {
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
      type: toType,
      isDirectory: isDirectoryTo
    } = toFile

    let operation = ''
    const route = dropRoute(fromFiles, toType, this.props.tab, window.store.tabs)
    if (!route) return
    const targetPath = getDropTargetPath(
      toFile,
      this.props[toType + 'Path'],
      fileSeparator(toType) === '\\'
    )
    if (!targetPath) return
    if (route.remoteToRemote) {
      return refsStatic.get('remote2remote-handlers')?.onRemote2RemoteDrop({
        fromFiles,
        targetPathBase: targetPath,
        targetTab: this.props.tab
      })
    }

    // Never move a selected folder into itself, even in a multi-file drag.
    if (!fromFileManager && fromType === toType &&
      (!isDirectoryTo || fromFiles.some(file => file.id === toFile.id))) {
      return
    }

    // drop from file manager
    if (fromFileManager && toType === typeMap.local) {
      operation = fileOperationsMap.cp
    }

    // same side and drop to folder, do mv
    if (fromType === toType && isDirectoryTo && !fromFileManager) {
      operation = fileOperationsMap.mv
    }

    // The drag payload already captures the selection in the source pane.
    const files = fromFileManager ? await this.filterFiles(fromFiles) : fromFiles
    return this.doTransferSelected(null, files, targetPath, toType, operation, route.tab)
  }

  filterFiles = async (files) => {
    const res = []
    for (const file of files) {
      const info = await getLocalFileInfo(fileEntryPath(file)).catch(console.log)
      if (info) {
        res.push(info)
      }
    }
    return res
  }

  isSelected = (fileId = '') => {
    return this.props.selectedFiles.has(fileId)
  }

  canStartFileAction = () => {
    if (!offeredTabs.has(this.props.tab.id)) return true
    message.warning('Wait for the tab to finish moving before opening or editing files.')
    return false
  }

  doRename = () => {
    if (this.props.inlineEditDisabled || !this.canStartFileAction()) return
    const { file } = this
    this.props.modifier({ [file.type + 'Draft']: { ...file, nameTemp: file.name, isEditing: true } })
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
      file: this.file,
      selectedIds: this.props.selectedFiles,
      isMobile: window.store.isMobile,
      isTouchDevice: window.store.isTouchDevice
    })) {
      return
    }
    this.doRename()
  }

  editPermission = () => {
    this.openFileModeModal(this.file)
  }

  showInfo = () => {
    const { type } = this.props
    refsStatic.get('file-modal')?.showFileInfoModal({
      file: this.file,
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
    const p = fileInputPath(typeMap.local, localPath, nameTemp)
    const func = isDirectory
      ? window.fs.mkdir
      : window.fs.touch
    const res = await func(p)
      .then(() => true)
      .catch(window.store.onError)
    if (res) {
      await this.props.localList()
    }
  }

  remoteCreateNew = async file => {
    const { nameTemp, isDirectory } = file
    const { remotePath, sftp } = this.props
    const p = fileInputPath(typeMap.remote, remotePath, nameTemp)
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

  onClick = e => {
    const { file } = this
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
    this.onDragEnd(e)
    const sameSide = type === this.props.selectedType && selectedBefore.size > 0
    let selectedFiles = new Set([id])
    if (sameSide && (isMacJs ? e.metaKey : e.ctrlKey)) {
      selectedFiles = new Set(selectedBefore)
      if (selectedFiles.has(id)) selectedFiles.delete(id)
      else selectedFiles.add(id)
    } else if (sameSide && e.shiftKey) {
      selectedFiles = rangeSelection(this.props.getFileList(type), selectedBefore, file, this.props.lastClickedFile)
    }
    this.props.modifier({
      selectedFiles,
      selectedType: type,
      lastClickedFile: file
    })
    if (shouldArmClickRename({
      file,
      selectedIds: selectedBefore,
      modifierKey: e.ctrlKey || e.metaKey || e.shiftKey,
      isMobile: window.store.isMobile,
      isTouchDevice: window.store.isTouchDevice
    })) {
      this.armClickRename()
    } else {
      this.cancelClickRename()
    }
  }

  changeFileMode = async (file) => {
    const { permission, type } = file
    const func = type === typeMap.local
      ? window.fs.chmod
      : this.props.sftp.chmod
    const p = fileEntryPath(file)
    // the edited copy lost the special bits, this.file still has the listed mode
    await func(p, keepFolderSpecialBits(permission, this.file)).catch(window.store.onError)
    this.props[type + 'List']()
  }

  openFileModeModal = () => {
    const { type } = this.props
    refsStatic.get('file-modal')?.showFileModeModal(
      {
        tab: this.props.tab,
        visible: true,
        uidTree: this.props[`${type}UidTree`],
        gidTree: this.props[`${type}GidTree`]
      },
      this.file,
      this.id
    )
  }

  handleBlur = async () => {
    const { file } = this
    if (savingDrafts.has(file)) return
    const { nameTemp, name, type, id } = file
    if (name === nameTemp) {
      // Edit ended without a change, so nothing will refresh the list and
      // clear the flag that turns off type-to-filter/Enter while editing.
      this.props.modifier({ [type + 'Draft']: null })
      if (!id) this.cancelNew(type)
      return
    }
    if (!this.canStartFileAction()) return
    savingDrafts.add(file)
    try {
      await this.props.trackFileAction(id ? this.rename(name, nameTemp) : this.createNew(file))
    } finally {
      savingDrafts.delete(file)
    }
  }

  rename = (oldname, newname) => {
    const { type } = this.props.file
    return this[`${type}Rename`](oldname, newname)
  }

  localRename = async (oldname, newname) => {
    const { localPath } = this.props
    const p1 = fileEntryPath({ type: typeMap.local, path: localPath, name: oldname })
    const p2 = fileInputPath(typeMap.local, localPath, newname)
    await window.fs.rename(p1, p2).catch(window.store.onError)
    await this.props.localList()
  }

  remoteRename = async (oldname, newname) => {
    const { remotePath, sftp } = this.props
    const p1 = fileEntryPath({ type: typeMap.remote, path: remotePath, name: oldname })
    const p2 = fileInputPath(typeMap.remote, remotePath, newname)
    try {
      await sftp.rename(p1, p2)
      await this.props.refreshAfterRemoval([{ path: remotePath, name: oldname }])
    } catch (error) {
      window.store.onError(error)
      await this.props.remoteList()
    }
  }

  handleChange = e => {
    if (savingDrafts.has(this.file)) return
    const nameTemp = e.target.value
    this.props.modifier({ [this.file.type + 'Draft']: { ...this.file, nameTemp } })
  }

  enterDirectory = (e, file = this.file) => {
    e?.stopPropagation?.()
    this.cancelClickRename()
    if (file.isEmpty) return
    const { type, name, isParent } = file
    return this.props.browseDirectory(type, isParent ? undefined : name)
  }

  openFile = file => {
    const filePath = fileEntryPath(file)
    window.fs.openFile(filePath)
      .catch(window.store.onError)
  }

  openFileWithDefaultApp = async () => {
    if (!this.canStartFileAction()) return
    const { file } = this
    const filePath = fileEntryPath(file)
    await this.props.trackFileAction(this.props.sftp.openWithDefaultApp(filePath, file.name))
      .catch(window.store.onError)
  }

  removeFileEditEvent = () => {
    this.clearRef()
    if (this.watchingFile) {
      window.pre.ipcOffEvent('file-change', this.onFileChange)
      window.pre.runGlobalAsync('unwatchFile', this.watchingFile)
      if (this.file.type === typeMap.remote) {
        window.fs.unlink(this.watchingFile).catch(console.log)
      }
      delete this.watchingFile
    }
  }

  editWithSystemEditor = async (text) => {
    const {
      path,
      name,
      type
    } = this.file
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
    } = this.file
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
    try {
      await openWatchedEditor(tempPath, editorCommand, type === typeMap.remote ? text : undefined)
    } catch (err) {
      if (isWin && this.watchingFile === tempPath) delete this.watchingFile
      throw err
    }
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
    let rp = this.file.path ? fileEntryPath(this.file) : this.props[`${this.props.type}Path`]
    if (this.props.type === typeMap.remote) {
      rp = sftpPathForTerminal(rp)
    }
    this.props.tab.pane = paneMap.terminal
    getTerminalRef(this.props.tab.id)?.cd(rp)
  }

  fetchEditorText = async (path, type) => {
    // const sftp = sftpFunc()
    const text = typeMap.remote === type
      ? await this.props.sftp.readFile(path)
      : await window.fs.readFile(path)
    return text
  }

  onSubmitEditFile = async (mode, type, path, text, noClose) => {
    if (!this.canStartFileAction()) return
    const client = typeMap.remote === type ? this.props.sftp : window.fs
    const r = await this.props.trackFileAction(client.writeFile(path, text, mode))
      .catch(window.store.onError)
    const data = {
      loading: false
    }
    if (r && !noClose) {
      data.id = ''
      data.file = null
      data.text = ''
    }
    this.clearRef()
    this.editor?.setStateProxy(data)
    if (r && !noClose) {
      this.props[`${type}List`]()
    }
  }

  editFile = async () => {
    const command = getAutoOpenCustomEditorCommand()
    if (!command) return this.editWithElecterm()
    if (!this.canStartFileAction()) return
    const { file } = this
    try {
      if (file.type === typeMap.local) {
        const path = window.pre.resolve(file.path, file.name)
        await window.pre.runGlobalAsync('openFileWithEditor', path, command)
      } else {
        await this.props.remoteEditors.open(file, command)
      }
    } catch (err) {
      window.store.onError(err)
      if (this.domRef) this.editWithElecterm()
    }
  }

  editWithElecterm = () => {
    if (!this.canStartFileAction()) return
    refs.add(this.id, this)
    // editor is lazy loaded, this will mount it on demand
    openTextEditor({
      id: this.id,
      tabId: this.props.tab.id,
      file: this.file
    })
  }

  transferOrEnterDirectory = async (e, edit) => {
    // Double click means open, never rename
    this.cancelClickRename()
    const { file } = this
    const { isDirectory, type, size } = file
    const isLocal = type === typeMap.local
    const isRemote = type === typeMap.remote
    if (isDirectory) {
      return this.enterDirectory(e)
    }
    if (!edit && isLocal) {
      return this.openFile(this.file)
    }
    if (edit === true || (isRemote && size < maxEditFileSize)) {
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
    operation,
    tab = this.props.tab
  ) => {
    const { name, type } = file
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
    toPath = fileEntryPath({ type: typeTo, path: toPath, name: getTargetName(name, type, typeTo, toPath) })
    const obj = {
      host: tab.host,
      tabType: tab.type,
      typeFrom: type,
      typeTo,
      fromPath: fileEntryPath(file),
      toPath,
      fromFile: file,
      id: generate(),
      ...createTransferProps({ tab }),
      localTabId: this.props.tab.id,
      operation
    }
    return [obj]
  }

  doTransferSelected = async (
    e,
    selectedFiles = this.props.getSelectedFiles(),
    toPathBase,
    typeTo,
    operation,
    tab = this.props.tab
  ) => {
    let all = []
    for (const f of selectedFiles) {
      const arr = await this.getTransferList(f, toPathBase, typeTo, operation, tab)
      all = [
        ...all,
        ...arr
      ]
    }
    this.props.addTransferList(all)
  }

  transfer = async (mapper) => {
    const { file } = this
    const arr = await this.getTransferList(file)
    if (mapper) {
      arr.forEach(mapper)
    }
    this.props.addTransferList(arr)
  }

  transferWithDirectoryDialog = async () => {
    const { file } = this
    const defaultPath = this.props[typeMap.local + 'Path']
    const toPathBase = await chooseSaveDirectory({ defaultPath })
    if (!toPathBase) {
      return
    }
    await this.doTransferSelected(undefined, [file], toPathBase, typeMap.local)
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
    const p = fileEntryPath(this.file)
    window.pre.showItemInFolder(p)
  }

  downloadFromBrowser = async () => {
    const { name, isDirectory } = this.file
    const p = fileEntryPath(this.file)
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
    if (this.props.inlineEditDisabled || !this.canStartFileAction()) return
    const { type } = this.file
    const draft = {
      name: '',
      nameTemp: '',
      isDirectory,
      isEditing: true,
      type
    }
    this.props.modifier({
      [type]: [draft, ...this.props[type]],
      [type + 'Draft']: draft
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
    if (!this.isSelected(this.file.id)) {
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
    if (
      !isDirectory &&
      isRealFile &&
      isRemote &&
      hasHost &&
      !shouldShowSelectedMenu &&
      !window.et.isWebApp
    ) {
      res.push({
        func: 'transferWithDirectoryDialog',
        icon: 'DownloadOutlined',
        text: e('downloadToSelectedFolder') + '...'
      })
    }
    if (!isDirectory && isRealFile && isLocal) {
      res.push({
        func: 'transferOrEnterDirectory',
        icon: 'ArrowRightOutlined',
        text: e('open')
      })
    }
    if (
      !isDirectory &&
      isRealFile &&
      isRemote &&
      hasHost &&
      this.props.sftp?.canOpenFile &&
      !window.et.isWebApp
    ) {
      res.push({
        func: 'openFileWithDefaultApp',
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
      if (getAutoOpenCustomEditorCommand()) {
        res.push({
          func: 'editWithElecterm',
          icon: 'CodeOutlined',
          text: `Electerm ${e('editWithTextEditor')}`
        })
      }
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
        disabled: this.props.inlineEditDisabled,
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
        disabled: this.props.inlineEditDisabled,
        icon: 'FileAddOutlined',
        text: e('newFile')
      })
      res.push({
        func: 'newDirectory',
        disabled: this.props.inlineEditDisabled,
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
    const { file } = this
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
      value = formatFileSize(value, this.props.config.sftpFileSizeUnit)
    } else if (id === 'owner') {
      const { type } = this.props
      value = this.props[`${type}UidTree`]['' + value] || value
    } else if (id === 'group') {
      const { type } = this.props
      value = this.props[`${type}GidTree`]['' + value] || value
    }
    if (id === 'name') {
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
    const { file } = this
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
      'data-touch-drag': draggable && !isParent ? 'file' : undefined,
      'data-touch-drop': 'file',
      'data-virtual-index': this.props.virtualIndex,
      'data-touch-label': file.name,
      'data-touch-menu': true,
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
