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
import { fileTransfer, filterLocalFiles, pasteTransfers, planDrop } from './file-transfers.ts'
import { createEntry, renameEntry } from './file-actions.ts'
import { openEditorFile, openCustomEditor } from './file-editor.ts'
import Input from '../common/input-auto-focus'
import { fileEntryPath } from '../../common/resolve'
import { sftpPathForTerminal } from '../../common/normalize-remote-path'
import { addClass, removeClass } from '../../common/class'
import findParent from '../../common/find-parent'
import {
  mode2permission,
  permission2mode,
  keepFolderSpecialBits
} from '../../common/mode2permission'
import {
  fileOperationsMap,
  isWin, transferTypeMap, typeMap,
  paneMap,
  isMacJs, maxEditFileSize, ctrlOrCmd
} from '../../common/constants'
import { getFolderFromFilePath, getRemoteFileInfo } from './file-read'
import { readClipboard, copy as copyToClipboard, hasFileInClipboardText } from '../../common/clipboard'
import { getDropFileList } from '../../common/file-drop-utils'
import { formatFileTime } from '../../common/time'
import { formatFileSize } from './file-size'
import { createTransferProps } from './transfer-common'
import { fileRoute } from './file-route.ts'
import { dropRoute } from './drop-route.ts'
import {
  clickRenameDelay,
  shouldArmClickRename
} from '../../common/click-rename'
import { openTextEditor } from '../text-editor/open-text-editor'
import { getAutoOpenCustomEditorCommand, openWatchedEditor } from '../text-editor/custom-editor'
import { refsStatic, refs, filesRef, getSftpRef, getTerminalRef } from '../common/ref'
import iconsMap from '../sys-menu/icons-map'
import message from '../common/message'
import { offeredTabs } from '../../store/transfer-list'
import { chooseSaveDirectory } from '../../common/choose-save-folder'
import type { DataId } from '../../common/bookmark-types'
import type { FileTransfer, Side } from '../../models/transfer'
import type { StoreTab } from '../../store/init-state'
import type { DirectoryFile, PaneFile } from '../../types/sftp-view'
import type { DropTarget } from './drop-target-path'
import type { FileColumn } from './file-table-header'
import type Sftp from './sftp-entry'

const e = window.translate

const fileItemCls = 'sftp-item'
const onDragCls = 'sftp-ondrag'
const onDragOverCls = 'sftp-dragover'
const onMultiDragCls = 'sftp-dragover-multi'
// The same draft can move to a new virtual row while its save is pending.
const savingDrafts = new WeakSet<DirectoryFile>()

const invalidEditorPath = () => message.error(e('invalidTempFilePath'))

type Props = ReturnType<Sftp['getFileProps']> & {
  virtualIndex?: number
  properties?: readonly FileColumn[]
  cls?: string
  draggable?: boolean
  onDragStart?: React.DragEventHandler
  setClickFileId: (id: string) => void
}

type Draft = DirectoryFile & { nameTemp: string }

const menuActions = [
  'doEnterDirectory', 'doTransferSelected', 'gotoFolderInTerminal', 'doTransfer',
  'transferWithDirectoryDialog', 'transferOrEnterDirectory', 'openFileWithDefaultApp',
  'showInDefaultFileManager', 'downloadFromBrowser', 'editFile', 'editWithElecterm',
  'del', 'onCopy', 'onCut', 'onPaste', 'doRename', 'onCopyPath', 'newFile', 'newDirectory',
  'selectAll', 'refresh', 'editPermission', 'showInfo', 'showCompare'
] as const

interface MenuItem {
  func: typeof menuActions[number]
  text: string
  icon: keyof typeof iconsMap
  disabled?: boolean
  subText?: string
  requireConfirm?: boolean
}

function transferSource (tab: StoreTab) {
  return {
    host: tab?.host,
    tabType: tab?.type,
    ...createTransferProps({ tab })
  }
}

export default class FileSection extends React.Component<Props> {
  domRef = React.createRef<globalThis.HTMLDivElement>()
  id = `file-${this.props.file.id}` as const
  declare renameTimer?: ReturnType<typeof setTimeout>
  declare watchingFile?: string
  declare contextMenuPosition?: { clientY: number }

  componentDidMount () {
    filesRef.add(this.id, this)
  }

  get file (): DirectoryFile {
    return this.props.draft || this.props.file
  }

  componentWillUnmount () {
    filesRef.remove(this.id)
    this.cancelClickRename()
    this.removeFileEditEvent()
  }

  clearRef = () => {
    refs.remove(this.id)
  }

  get editor () {
    return refsStatic.get('text-editor')
  }

  onCopy = (targetFiles?: readonly PaneFile[], isCut = false) => {
    const { file } = this
    const files = targetFiles || (this.isSelected(file.id) ? this.props.getSelectedFiles() : [file])
    const prefix = file.type === typeMap.remote ? 'remote:' : ''
    const text = files.map(f => prefix + fileEntryPath(f)).join('\n')
    copyToClipboard(text)
    window.store.fileOperation = isCut ? fileOperationsMap.mv : fileOperationsMap.cp
    window.store.fileOperationText = text
    if (file.type === typeMap.remote) {
      const source = transferSource(this.props.tab)
      window.store.copiedRemoteFiles = {
        text,
        route: fileRoute(this.props.sftp),
        files: files.map(f => ({ ...f, ...source }))
      }
    } else {
      window.store.copiedRemoteFiles = null
    }
  }

  onCopyPath = (targetFiles?: readonly PaneFile[]) => {
    const { file } = this
    const files = targetFiles || (this.isSelected(file.id) ? this.props.getSelectedFiles() : [file])
    copyToClipboard(files.map(fileEntryPath).join('\n'))
    // A copied path is only text, even the path of the file that was cut.
    window.store.fileOperation = fileOperationsMap.cp
  }

  onCut = (targetFiles?: readonly PaneFile[]) => {
    this.onCopy(targetFiles, true)
  }

  getTransferType = (fileType: Side) => {
    return fileType !== typeMap.local
      ? transferTypeMap.upload
      : transferTypeMap.download
  }

  onPaste = async () => {
    const { type } = this.file
    const path = this.props[`${type}Path`]
    const { tab } = this.props
    const text = readClipboard()
    if (text === null) return
    // A cut lasts only while the clipboard holds what was cut. Text copied
    // since, here or elsewhere, must never be moved.
    const operation = text === window.store.fileOperationText
      ? this.props.fileOperation
      : fileOperationsMap.cp
    // A remote path only means something on the server it was copied from, so
    // on another server a paste does what a drag from the source tab does.
    // Nothing is known about text that was not copied in this window.
    const copied = window.store.copiedRemoteFiles
    if (copied?.text !== text) {
      return this.props.addTransferList(pasteTransfers(text, type, path, transferSource(tab), operation))
    }

    const targetRoute = fileRoute(getSftpRef(tab.id)?.sftp)
    if (type === typeMap.remote && !targetRoute) {
      return message.warning('Cannot paste: the destination file connection is no longer open.')
    }
    let from = tab
    if (!copied.route || copied.route !== targetRoute) {
      const route = dropRoute(copied.files, type, tab, window.store.tabs)
      // A file pane can reconnect under the same tab ID with a new route.
      if (!route || !copied.route || copied.route !== fileRoute(getSftpRef(route.tab.id)?.sftp)) {
        return message.warning('Cannot paste: the original file connection is no longer open in this window.')
      }
      if (route.remoteToRemote) {
        return refsStatic.get('remote2remote-handlers')?.onRemote2RemoteDrop({
          fromFiles: copied.files,
          sourceRoute: copied.route,
          targetRoute,
          targetPathBase: path,
          targetTab: tab
        })
      }
      from = route.tab
    }
    this.props.addTransferList(pasteTransfers(copied.files, type, path, {
      ...transferSource(from),
      fileRoute: copied.route,
      // Refresh the local target pane after a download from another tab.
      localTabId: from === tab ? undefined : tab.id
    }, operation))
  }

  onDragStart = (e: React.DragEvent) => {
    this.cancelClickRename()
    this.props.modifier({
      onDrag: true
    })
    const cls = this.props.selectedFiles.size > 1
      ? onDragCls + ' ' + onMultiDragCls
      : onDragCls
    if (this.domRef.current) addClass(this.domRef.current, cls)
    const source = transferSource(this.props.tab)
    const files = this.isSelected(this.props.file.id) ? this.props.getSelectedFiles() : [this.props.file]
    e.dataTransfer.setData('fromFile', JSON.stringify(files.map(file => ({ ...file, ...source }))))
  }

  getDropFileList = getDropFileList

  onDragEnd = () => {
    this.props.modifier({
      onDrag: false
    })
    if (this.domRef.current) removeClass(this.domRef.current, onDragCls, onMultiDragCls)
    document.querySelectorAll('.' + onDragOverCls).forEach((d) => {
      removeClass(d, onDragOverCls)
    })
  }

  onDrop = async (e: React.DragEvent) => {
    e.preventDefault()
    const fromFileManager = !!e.dataTransfer.files?.length
    const fromFiles = this.getDropFileList(e.dataTransfer)
    if (!fromFiles.length) return

    const target = findParent(e.target, '.' + fileItemCls)
    if (!target) return
    const id = target.getAttribute('data-id')
    const type = target.getAttribute('data-type')
    if (!id || (type !== typeMap.local && type !== typeMap.remote)) return
    const folder = this.props[`${type}FileTree`].get(id)
    const toFile = folder?.isDirectory
      ? folder
      : {
          type,
          ...getFolderFromFilePath(this.props[`${type}Path`], type === typeMap.remote),
          isDirectory: false
        }
    this.onDropFile(fromFiles, toFile, fromFileManager)
  }

  onDropFile = async (fromFiles: PaneFile[], toFile: DropTarget & { type: Side }, fromFileManager = false) => {
    const { type } = toFile
    const drop = planDrop(fromFiles, toFile, fromFileManager, this.props[`${type}Path`], this.props.tab, window.store.tabs)
    if (!drop) return
    if (drop.remoteToRemote) {
      if (!fromFiles.every((file): file is PaneFile & { tabId: DataId } => file.tabId !== undefined)) return
      return refsStatic.get('remote2remote-handlers')?.onRemote2RemoteDrop({
        fromFiles,
        targetPathBase: drop.path,
        targetTab: this.props.tab
      })
    }

    // The drag payload already captures the selection in the source pane.
    const files = fromFileManager ? await this.filterFiles(fromFiles) : fromFiles
    return this.doTransferSelected(null, files, drop.path, type, drop.operation, drop.tab)
  }

  filterFiles = filterLocalFiles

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
    this.renameTimer = undefined
  }

  // Click an already selected item to rename it, like the OS file managers.
  // The rename is delayed by the double-click interval so a double click
  // (open file / enter directory) cancels it instead.
  armClickRename = () => {
    this.cancelClickRename()
    this.renameTimer = setTimeout(this.commitClickRename, clickRenameDelay)
  }

  commitClickRename = () => {
    this.renameTimer = undefined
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
    this.openFileModeModal()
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

  cancelNew = (type: Side) => {
    let list = this.props[type]
    list = list.filter(p => p.id)
    this.props.modifier({
      [type]: list
    })
  }

  localCreateNew = (file: Draft) => {
    return createEntry(typeMap.local, this.props.localPath, window.fs, file, this.props.localList)
  }

  remoteCreateNew = (file: Draft) => {
    const { remotePath, sftp, remoteList } = this.props
    if (!sftp) throw new Error('File access unavailable')
    return createEntry(typeMap.remote, remotePath, sftp, file, remoteList)
  }

  selectAll = () => {
    const { type } = this.props.file
    this.props.selectAll(type)
  }

  createNew = (file: Draft) => {
    const { type } = file
    return this[`${type}CreateNew`](file)
  }

  onClick = (e: React.MouseEvent) => {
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
        selectedFiles: new Set(),
        selectedType: type,
        lastClickedFile: { type }
      })
    }
    // Selection before this click decides whether this is the "second click"
    const selectedBefore = this.props.selectedFiles
    this.onDragEnd()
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

  changeFileMode = async (file: PaneFile & { permission: string }) => {
    const { permission, type } = file
    const func = type === typeMap.local
      ? window.fs.chmod
      : this.props.sftp?.chmod
    if (!func) throw new Error('File access unavailable')
    const p = fileEntryPath(file)
    // the edited copy lost the special bits, this.file still has the listed mode
    const { mode, isDirectory } = this.file
    if (mode == null) return
    const bits = typeof mode === 'string' ? parseInt(mode, 8) : mode
    await func(p, keepFolderSpecialBits(permission, { mode: bits, isDirectory })).catch(window.store.onError)
    this.props[`${type}List`]()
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
    if (nameTemp === undefined) return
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
      await this.props.trackFileAction(id ? this.rename(name, nameTemp) : this.createNew({ ...file, nameTemp }))
    } finally {
      savingDrafts.delete(file)
    }
  }

  rename = (oldname: string, newname: string) => {
    const { type } = this.props.file
    return this[`${type}Rename`](oldname, newname)
  }

  localRename = (oldname: string, newname: string) => {
    return renameEntry(typeMap.local, this.props.localPath, window.fs, oldname, newname, this.props.localList)
  }

  remoteRename = (oldname: string, newname: string) => {
    const { remotePath, sftp, remoteList, refreshAfterRemoval } = this.props
    if (!sftp) throw new Error('File access unavailable')
    return renameEntry(typeMap.remote, remotePath, sftp, oldname, newname, remoteList, refreshAfterRemoval)
  }

  handleChange = (e: React.ChangeEvent<globalThis.HTMLInputElement>) => {
    if (savingDrafts.has(this.file)) return
    const nameTemp = e.target.value
    this.props.modifier({ [this.file.type + 'Draft']: { ...this.file, nameTemp } })
  }

  enterDirectory = (e?: Pick<Event, 'stopPropagation'>, file = this.file) => {
    e?.stopPropagation?.()
    this.cancelClickRename()
    if (file.isEmpty) return
    const { type, name, isParent } = file
    return this.props.browseDirectory(type, isParent ? undefined : name)
  }

  openFile = (file: PaneFile) => {
    const filePath = fileEntryPath(file)
    window.fs.openFile?.(filePath)
      .catch(window.store.onError)
  }

  openFileWithDefaultApp = async () => {
    if (!this.canStartFileAction()) return
    const { file } = this
    const filePath = fileEntryPath(file)
    if (!this.props.sftp) return
    await this.props.trackFileAction(this.props.sftp.openWithDefaultApp(filePath, file.name))
      .catch(window.store.onError)
  }

  removeFileEditEvent = () => {
    this.clearRef()
    if (this.watchingFile) {
      window.pre.ipcOffEvent('file-change', this.onFileChange)
      window.pre.runGlobalAsync('unwatchFile', this.watchingFile)
      if (this.file.type === typeMap.remote) {
        window.fs.unlink?.(this.watchingFile).catch(console.log)
      }
      delete this.watchingFile
    }
  }

  editWithSystemEditor = (text: string) => {
    return openEditorFile(this.file, text, path => {
      this.watchingFile = path
      this.watchFile(path)
    }, invalidEditorPath)
  }

  editWithCustomEditor = async (text: string, editorCommand: string) => {
    await openEditorFile(this.file, text, async (path, temporaryText) => {
      this.watchingFile = path
      try {
        await openWatchedEditor(path, editorCommand, temporaryText)
      } catch (err) {
        if (isWin && this.watchingFile === path) delete this.watchingFile
        throw err
      }
      window.pre.ipcOnEvent('file-change', this.onFileChange)
    }, invalidEditorPath)
  }

  onFileChange = (e: unknown, text: string) => {
    this.editor?.editWithSystemEditorDone({
      id: this.id,
      text
    })
  }

  watchFile = async (tempPath: string) => {
    window.pre.runGlobalAsync('watchFile', tempPath)
    window.fs.openFile?.(tempPath)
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

  fetchEditorText = async (path: string, type: Side) => {
    const client = type === typeMap.remote ? this.props.sftp : window.fs
    if (!client?.readFile) throw new Error('File access unavailable')
    return client.readFile(path)
  }

  onSubmitEditFile = async (mode: PaneFile['mode'], type: Side, path: string, text: string, noClose: boolean) => {
    if (!this.canStartFileAction()) return
    const client = typeMap.remote === type ? this.props.sftp : window.fs
    if (!client?.writeFile) throw new Error('File access unavailable')
    const write = client.writeFile(path, text, mode)
    const r = await this.props.trackFileAction<Awaited<typeof write>>(write)
      .catch(window.store.onError)
    this.clearRef()
    if (r && !noClose) {
      this.editor?.setStateProxy({ loading: false, id: '', file: null, text: '' })
      this.props[`${type}List`]()
    } else {
      this.editor?.setStateProxy({ loading: false })
    }
  }

  editFile = async () => {
    const command = getAutoOpenCustomEditorCommand()
    if (!command) return this.editWithElecterm()
    if (!this.canStartFileAction()) return
    try {
      await openCustomEditor(this.file, command, this.props.remoteEditors)
    } catch (err) {
      window.store.onError(err)
      if (this.domRef.current) this.editWithElecterm()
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

  transferOrEnterDirectory = async (e?: React.MouseEvent, edit?: boolean) => {
    // Double click means open, never rename
    this.cancelClickRename()
    const { file } = this
    const { isDirectory, type, size } = file
    const isLocal = type === typeMap.local
    const isRemote = type === typeMap.remote
    if (isDirectory) {
      return this.enterDirectory(e)
    }
    // Asking for every link of an FTP listing would open a connection each,
    // so ask when one is opened.
    if (!edit && isRemote && this.props.isFtp && this.props.sftp && file.isSymbol) {
      const target = await getRemoteFileInfo(this.props.sftp, fileEntryPath(file)).catch(() => null)
      // another folder may have been opened meanwhile
      if (!this.domRef.current) return
      if (target?.isDirectory) return this.enterDirectory(e, file)
    }
    if (!edit && isLocal) {
      return this.openFile(this.file)
    }
    if (edit === true || (isRemote && size !== undefined && size < maxEditFileSize)) {
      return this.editFile()
    }
    if (
      this.props.tab?.host
    ) {
      this.transfer()
    }
  }

  getTransferList = async (
    file: PaneFile,
    toPathBase?: string,
    _typeTo?: Side,
    operation?: FileTransfer['operation'],
    tab = this.props.tab
  ) => {
    const other = file.type === typeMap.local ? typeMap.remote : typeMap.local
    const path = toPathBase || this.props[`${other}Path`]
    return [fileTransfer(file, transferSource(tab), this.props.tab.id, _typeTo || other, path, operation)]
  }

  doTransferSelected = async (
    e?: React.MouseEvent | null,
    selectedFiles: readonly PaneFile[] = this.props.getSelectedFiles(),
    toPathBase?: string,
    typeTo?: Side,
    operation?: FileTransfer['operation'],
    tab = this.props.tab
  ) => {
    const all = []
    for (const f of selectedFiles) {
      const arr = await this.getTransferList(f, toPathBase, typeTo, operation, tab)
      all.push(...arr)
    }
    this.props.addTransferList(all)
  }

  transfer = async (mapper?: (transfer: FileTransfer) => void) => {
    const { file } = this
    const arr = await this.getTransferList(file)
    if (mapper) {
      arr.forEach(mapper)
    }
    this.props.addTransferList(arr)
  }

  transferWithDirectoryDialog = async () => {
    const { file } = this
    const defaultPath = this.props.localPath
    const toPathBase = await chooseSaveDirectory({ defaultPath })
    if (!toPathBase) {
      return
    }
    await this.doTransferSelected(undefined, [file], toPathBase, typeMap.local)
  }

  doEnterDirectory = (e?: React.MouseEvent) => {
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
    const res = await window.api?.fetch?.(url)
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

  newItem = (isDirectory: boolean) => {
    if (this.props.inlineEditDisabled || !this.canStartFileAction()) return
    const { type } = this.file
    const draft: DirectoryFile = {
      id: '',
      path: '',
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

  renderDelConfirmTitle (shouldShowSelectedMenu: boolean) {
    const { file } = this.props
    const files = shouldShowSelectedMenu
      ? this.props.getSelectedFiles()
      : [file]
    return this.props.renderDelConfirmTitle(files, true)
  }

  showModeEdit (type: Side, isRealFile: boolean) {
    if (!isRealFile || this.file.mode == null) {
      return false
    }
    if (type === typeMap.remote) {
      return true
    }
    return !isWin
  }

  handleContextMenuCapture = (e: React.MouseEvent) => {
    this.props.setClickFileId(this.id)
    if (!this.isSelected(this.file.id)) {
      this.onClick(e)
    }
    this.contextMenuPosition = {
      clientY: e.clientY
    }
  }

  itemToMenuFormat = (r: MenuItem) => {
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
      size !== undefined && size < maxEditFileSize
    const res: MenuItem[] = []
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

  onContextMenu = ({ key }: { key: string }) => {
    const action = menuActions.find(name => name === key)
    if (action) this[action]()
  }

  renderEditing (file: DirectoryFile) {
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

  renderProp = ({ id, size }: FileColumn) => {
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
      value = value == null ? '—' : permission2mode(mode2permission(value))
    } else if (id === 'modifyTime' || id === 'accessTime') {
      value = formatFileTime(value, id === 'modifyTime' ? file.rawModifyTime : undefined)
    }
    const divProps = {
      className: `sftp-file-prop noise shi-${id}`,
      style: {
        width: size + '%',
        flexBasis: `${size}%`
      },
      title: value == null ? undefined : String(value)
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
