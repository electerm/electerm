import { Component, createRef, type ChangeEvent } from 'react'
import { refs, pendingTabMoves, getFileRef } from '../common/ref'
import generate from '../../common/uid'
import { createDirectoryView, adjacentFile } from './directory-view'
import { createListing, readLocalDirectory, remoteFiles } from './directory-loader.ts'
import { directoryUpdate, appendRemotePage, resolvedLinks, removedSelection } from './directory-state.ts'
import { addressPath, browseTarget, expandPath } from './navigation.ts'
import { getFollowCwdUpdate } from './sftp-path-follow.ts'
import { historyKey, createLocationHistory } from './location-history'
import { Button, Spin } from 'antd'
import { notification } from '../common/notification'
import Modal from '../common/modal'
import clone from '../../common/to-simple-obj'
import { some, pick, debounce } from 'lodash-es'
import FileSection from './file-item'
import { createRemoteEditors, type RemoteEditors } from './remote-editors'
import { fileEntryPath, parentDirectory } from '../../common/resolve'
import wait from '../../common/wait'
import { errorText } from '../../common/error-text'
import { handleErr } from '../../common/fetch'
import {
  getRemoteFileInfo,
  getFolderFromFilePath
} from './file-read'
import {
  typeMap, maxSftpHistory, paneMap,
  terminalSerialType,
  terminalFtpType
} from '../../common/constants'
import { hasFileInClipboardText } from '../../common/clipboard'
import { credentialsFromProvider } from '../../common/credential-provider.tsx'
import { credentialOptions } from '../../common/credential-provider-utils.ts'
import Client from '../../common/sftp'
import { isColumnName } from './file-table-header'
import ListTable, { minSftpHeight } from './list-table-ui'
import deepCopy from 'json-deep-copy'
import isValidPath from '../../common/is-valid-path'
import normalizeRemotePath, { normalizeRemoteCwd } from '../../common/normalize-remote-path'
import { DisconnectOutlined, LinkOutlined, LoadingOutlined, ReloadOutlined } from '@ant-design/icons'
import * as owner from './owner-list'
import AddressBar from './address-bar'
import KeywordBar from './keyword-bar'
import getProxy from '../../common/get-proxy'
import { createTerm } from '../terminal/terminal-apis'
import { ownSession } from '../terminal/terminal-transport.ts'
import type { FileTransfer, Side } from '../../models/transfer'
import type { PageTask, PaneProps, PaneState, SelectionMove } from '../../types/sftp-pane'
import type { DirectoryFile } from '../../types/sftp-view'
import type { FileSession } from '../../types/socket'
import './sftp.styl'

type FileClient = Awaited<ReturnType<typeof Client>>
type DirectoryOptions = Parameters<typeof directoryUpdate>[4]
type RemovedFile = Pick<DirectoryFile, 'path' | 'name'> | void
type LinkBatch = Map<DirectoryFile, DirectoryFile | null>
type Preventable = Pick<Event, 'preventDefault'>

interface ListingRequest extends Pick<DirectoryOptions, 'activate' | 'item' | 'paired'> {
  path?: string
  refreshOnFailure?: boolean
}

interface ListOptions extends Pick<ListingRequest, 'path' | 'activate' | 'item' | 'paired'> {
  home?: boolean
  returnList?: boolean
  retry?: PaneState['remotePageError']
}

const e = window.translate

export default class Sftp extends Component<PaneProps, PaneState> {
  // Directory reducers and computed side keys return partial patches. React
  // merges them into the existing state without replacing untouched fields.
  declare setState: (
    update: Partial<PaneState> | ((state: Readonly<PaneState>, props: Readonly<PaneProps>) => Partial<PaneState> | null) | null,
    callback?: () => void
  ) => void

  declare id: `sftp-${string}`
  declare timer?: ReturnType<typeof setTimeout>
  declare disposed?: boolean
  declare onDelete?: boolean
  declare focusedType?: Side
  declare localDom?: FileSection | null
  declare remoteDom?: FileSection | null
  declare pendingInit?: boolean
  declare pendingCwd?: string
  declare pendingMove?: SelectionMove | null
  declare reading?: PageTask | null
  declare remoteRefreshPending?: boolean

  declare type?: 'ftp'
  declare terminalId?: string
  declare port?: number
  declare sessionEndpoint?: FileSession
  declare ftpStarting?: boolean
  declare ftpLifetime?: AbortController
  declare ftpResume?: { ftpId?: string, files: DirectoryFile[] } | null
  declare sftp?: FileClient | null
  declare connection?: Promise<FileClient | null | undefined> | null
  declare remoteEditors?: RemoteEditors | null
  declare canPage?: boolean

  constructor (props: PaneProps) {
    super(props)
    const restored = pendingTabMoves.get(props.tab)?.snapshot.files
    this.state = {
      id: props.id || generate(),
      selectedFiles: new Set(),
      selectedType: '',
      searchType: null,
      lastClickedFile: null,
      ...this.defaultState(),
      ...restored,
      // Listing a restored path is a refresh, so the address fields need
      // the committed paths before that first listing arrives.
      localPathTemp: restored?.localPath || '',
      remotePathTemp: restored?.remotePath || '',
      loadingSftp: false,
      synchronizedBrowsing: false,
      inited: false,
      ready: false
    }
  }

  componentDidMount () {
    this.id = `sftp-${this.props.tab.id}`
    refs.add(this.id, this)
    if (this.props.isFtp) {
      this.ftpStarting = true
      this.initFtpData().finally(() => { this.ftpStarting = false })
    }
    this.timer = setTimeout(() => {
      this.setState({
        ready: true
      })
    }, 0)
  }

  componentDidUpdate (prevProps: PaneProps, prevState: PaneState) {
    if (this.pendingInit && this.isActive()) {
      const { sftpPathFollowSsh, cwd } = this.props
      this.initListings(sftpPathFollowSsh && cwd ? cwd : this.pendingCwd)
      return
    }
    if (this.remoteOnly) {
      if (this.state.synchronizedBrowsing) this.setState({ synchronizedBrowsing: false })
      if (this.hoverType === typeMap.local) this.hoverType = null
      if (this.state.selectedType === typeMap.local) {
        this.setState({ selectedFiles: new Set(), selectedType: '', lastClickedFile: null })
      }
    }
    const filterChanged = this.state.remoteKeyword !== prevState.remoteKeyword ||
      this.state.remoteShowHiddenFile !== prevState.remoteShowHiddenFile
    if (filterChanged || this.state.selectedFiles !== prevState.selectedFiles) {
      this.pendingMove = null
      if (this.reading) this.reading.move = null
    }
    if (filterChanged) {
      if (this.reading) this.reading.select = undefined
      const failed = this.state.remotePageError
      if (failed && (failed.select || failed.move)) {
        this.setState({ remotePageError: { expand: failed.expand } })
      }
    }
    if (this.state.remoteCursor && (
      (this.state.remoteKeyword && this.state.remoteKeyword !== prevState.remoteKeyword) ||
      this.state['sortProp.remote'] !== prevState['sortProp.remote'] ||
      this.state['sortDirection.remote'] !== prevState['sortDirection.remote']
    )) this.loadRemotePage()

    if (
      this.props.config.autoRefreshWhenSwitchToSftp &&
      prevProps.pane !== this.props.pane &&
      this.props.pane === paneMap.fileManager &&
      this.state.inited
    ) {
      this.localList()
      if (this.shouldRenderRemote()) this.remoteList()
    }
    const followCwd = getFollowCwdUpdate(prevProps, this.props)
    if (followCwd) {
      this.updateCwd(followCwd)
    }
  }

  componentWillUnmount () {
    this.ftpLifetime?.abort()
    refs.remove(this.id)
    this.disposed = true
    this.closeRemote()
    this.localListDebounce.cancel()
    this.refreshRemoteLater.cancel()
    clearTimeout(this.timer)
  }

  initFtpData = async () => {
    this.ftpLifetime = new AbortController()
    this.type = 'ftp'
    const { tab } = this.props
    const { id } = tab
    const move = pendingTabMoves.get(tab)
    if (move) {
      const endpoint = await window.pre.runGlobalAsync('claimTab', move.ticket, true)
        .catch(window.store.onError)
      pendingTabMoves.delete(tab)
      if (!endpoint || endpoint === true || !('remoteFiles' in move.snapshot)) {
        if (!this.disposed) window.store.delTab(id)
        return
      }
      const { ftpId, ...session } = endpoint
      if (!ownSession(session, window.et, this.ftpLifetime.signal)) return
      this.ftpResume = { ftpId, files: move.snapshot.remoteFiles }
      this.sessionEndpoint = session
      this.initLocalAll()
      return this.resumeFtp()
    }
    const opts = clone({
      tabId: id,
      uid: tab.id,
      srcTabId: tab.id,
      termType: 'ftp',
      ...tab
    })
    // a bookmark that asks a password manager for its password, when it has
    // none saved: ftp keeps the user name in `user`
    Object.assign(opts, credentialOptions(await credentialsFromProvider(tab), 'ftp'))
    if (this.ftpLifetime.signal.aborted) return
    const r = await createTerm(opts, this.ftpLifetime.signal)
      .catch((err: unknown) => {
        handleErr({ message: errorText(err) })
      })
    if (!r) {
      return
    }
    const {
      port
    } = r
    this.initData(undefined, port, r)
  }

  resumeFtp = async () => {
    // The claim already retired the source window's port. Retry a lost
    // attachment once, keeping the original account and listing for Reload.
    if (!this.ftpResume) return
    const { files } = this.ftpResume
    const client = await this.connectRemote()
      .catch(() => this.disposed ? undefined : this.connectRemote())
      .catch(err => {
        if (this.disposed) return
        this.props.editTab(this.props.tab.id, { sftpCreated: false })
        window.store.onError(err)
      })
    if (client && !this.disposed && this.state.remotePath) {
      this.showDirectory(typeMap.remote, this.state.remotePath, files, {})
    }
  }

  getFileItemById = (id: string, type?: Side): DirectoryFile | undefined => {
    if (type) {
      return this.state[`${type}FileTree`].get(id)
    }
    return this.getFileItemById(id, typeMap.local) ||
      this.getFileItemById(id, typeMap.remote)
  }

  views = { local: createDirectoryView(), remote: createDirectoryView() }
  requests: Partial<Record<Side, ListingRequest | null>> = {}
  remoteTable = createRef<ListTable>()
  histories = {
    local: createLocationHistory(historyKey(typeMap.local), maxSftpHistory),
    remote: createLocationHistory(undefined, maxSftpHistory)
  }

  defaultState = () => {
    const def = !!this.props.config.showHiddenFilesOnSftpStart
    const { local, remote } = window.store.sftpSortSetting
    return {
      'sortProp.local': local.prop,
      'sortDirection.local': local.direction,
      'sortProp.remote': remote.prop,
      'sortDirection.remote': remote.direction,
      local: [],
      remote: [],
      localFileTree: new Map<string, DirectoryFile>(),
      remoteFileTree: new Map<string, DirectoryFile>(),
      localLoading: false,
      remoteLoading: false,
      localDraft: null,
      remoteDraft: null,
      localShowHiddenFile: def,
      remoteShowHiddenFile: def,
      localPath: '',
      remotePath: '',
      localGidTree: {},
      remoteGidTree: {},
      localUidTree: {},
      remoteUidTree: {},
      localKeyword: '',
      remoteKeyword: ''
    }
  }

  isActive () {
    const { currentBatchTabId, pane, sshSftpSplitView } = this.props
    const { tab } = this.props
    const isFtp = tab.type === terminalFtpType

    return (currentBatchTabId === tab.id && (pane === paneMap.fileManager || !!sshSftpSplitView)) || isFtp
  }

  filterInputs = { local: createRef<globalThis.HTMLInputElement>(), remote: createRef<globalThis.HTMLInputElement>() }

  get editingFile () {
    return !!(this.state.localDraft || this.state.remoteDraft)
  }

  // Direct saves and downloads bypass the transfer queue and may outlive
  // the editor or file row that started them.
  pendingFileActions = 0

  trackFileAction = async <T extends unknown>(task: Promise<T>) => {
    this.pendingFileActions++
    try {
      return await task
    } finally {
      this.pendingFileActions--
    }
  }

  focusFilter = () => {
    if (this.editingFile || this.onDelete) return
    const type = this.getShortcutTarget(this.focusedType || this.hoverType)
    this.setState({ searchType: type }, () => {
      const input = this.filterInputs[type].current
      input?.focus()
      input?.select()
    })
  }

  onFilterFocus = (type: Side) => {
    // A second click may still be waiting to start inline rename.
    const id = this.state.lastClickedFile?.id
    if (id) getFileRef(id)?.cancelClickRename()
    if (this.state.searchType !== type) this.setState({ searchType: type })
  }

  closeFilter = (type: Side) => {
    this.setState(prev => ({
      [`${type}Keyword`]: '',
      searchType: prev.searchType === type ? null : prev.searchType
    }))
  }

  // Side (local/remote) the mouse is currently over; used by type-to-filter
  hoverType: Side | null = null

  onMouseEnterSection = (type: Side) => {
    this.hoverType = type
  }

  get remoteOnly () {
    return !!this.props.hideLocal && this.shouldRenderRemote()
  }

  getShortcutTarget = (preferredType?: Side | null) => {
    if (this.remoteOnly) return typeMap.remote
    return preferredType || this.state.lastClickedFile?.type || typeMap.local
  }

  // Type-to-filter: plain keystrokes edit the keyword of the hovered
  // (or last clicked) file list. Returns true when the event was consumed.
  handleTypeToFilter = (e: globalThis.KeyboardEvent) => {
    if (
      e.type !== 'keydown' ||
      e.ctrlKey || e.metaKey || e.altKey || e.isComposing ||
      this.editingFile
    ) {
      return false
    }
    const type = this.getShortcutTarget(this.hoverType)
    const prop = `${type}Keyword` as const
    if (e.key === 'Escape') {
      if (!this.state[prop] && this.state.searchType !== type) return false
      this.closeFilter(type)
    } else if (e.key === 'Backspace') {
      if (!this.state[prop]) return false
      this.setState(prev => ({ [prop]: prev[prop].slice(0, -1) }))
    } else if (e.key.length === 1) {
      this.setState(prev => ({ [prop]: prev[prop] + e.key }))
    } else {
      return false
    }
    e.preventDefault()
    e.stopPropagation()
    return true
  }

  getCwdLocal = () => {
    if (
      !this.shouldRenderRemote() &&
      this.props.sftpPathFollowSsh &&
      this.props.cwd
    ) {
      return this.props.cwd
    }
    return undefined
  }

  gotoHome = (type: Side) => this.listDirectory(type, { home: true, activate: true })

  updateCwd = (cwd = this.props.cwd) => {
    if (this.pendingInit) {
      // A one-shot sync can also be requested while the file pane is hidden.
      this.pendingCwd = cwd
      return
    }
    // A newer cwd supersedes the first remote request even before either pane loads.
    if (cwd && (this.state.inited || this.requests.remote)) {
      const remote = this.shouldRenderRemote()
      this.listDirectory(remote ? typeMap.remote : typeMap.local, { path: remote ? normalizeRemoteCwd(cwd) ?? cwd : cwd })
    }
  }

  getPwd = async (client: FileClient) => {
    if (this.props.sftpPathFollowSsh && this.props.cwd) {
      return this.props.cwd
    }
    const home = await client.getHomeDir()
    if (home) {
      return home.trim()
    } else {
      return this.props.tab.username === 'root'
        ? '/root'
        : `/home/${this.props.tab.username}`
    }
  }

  selectAll = (type: Side, e?: Preventable) => {
    e?.preventDefault?.()
    const lastClickedFile = this.state.lastClickedFile?.type === type ? this.state.lastClickedFile : { type }
    if (type === typeMap.remote && this.state.remoteCursor) {
      // Clear stale rows even when a failed read requires a manual retry.
      const select = new Set<string>()
      const update = { selectedType: type, selectedFiles: select, lastClickedFile }
      const { remotePageError } = this.state
      if (remotePageError) {
        return this.setState({ ...update, remotePageError: { expand: remotePageError.expand, select } })
      }
      this.setState(update)
      return this.loadRemotePage({ select, move: null })
    }
    this.setState({
      selectedType: type,
      lastClickedFile,
      selectedFiles: new Set(this.getFileList(type).map(f => f.id))
    })
  }

  get movingSelection () {
    return !!this.pendingMove ||
      (this.state.remoteLoading && (this.state.remotePageError || undefined)?.move?.selection === this.state.selectedFiles)
  }

  moveSelection = (type: Side, step: 1 | -1) => {
    const list = this.getFileList(type)
    const selection = this.state.selectedFiles
    const edge = step > 0 ? list[list.length - 1] : list[0]
    if (type === typeMap.remote && !edge && this.state.remoteKeyword &&
      (selection.size || this.reading?.select === selection || this.state.remoteRestore?.selection === selection)) {
      // A filter can hide the old selection before its first match arrives.
      // Drop that selection even if the search later fails or finds nothing.
      const cleared = new Set<string>()
      return this.setState({ selectedFiles: cleared, selectedType: type, lastClickedFile: { type } }, () => {
        if (this.state.selectedFiles === cleared) this.moveSelection(type, step)
      })
    }
    if (type === typeMap.remote && this.state.remoteCursor && (!edge || selection.has(edge.id))) {
      // Down needs the next visible item. Up from the first row needs EOF.
      if (this.state.remotePageError || !this.sftp) return
      // Keep the anchor for navigation, but do not act on it while waiting
      // for the destination page and any symlinks in it to resolve.
      this.pendingMove = { selection, step }
      return this.loadRemotePage({ move: this.pendingMove })
    }
    const file = adjacentFile(list, selection, step)
    // The next candidate may belong to another prefetched page whose
    // links are still unresolved. Resume when this exact entry settles.
    if (type === typeMap.remote && this.type !== 'ftp' && file?.isSymbol && !file.isSymbolicLink) {
      this.pendingMove = { selection, step, waitFor: file }
      if (this.state.remoteServerOrder) this.bufferedLinks.get(file)?.()
      return
    }
    if (file) {
      this.modifier({
        selectedFiles: new Set([file.id]),
        selectedType: type,
        lastClickedFile: file,
        [`${type}Reveal`]: file
      })
    }
  }

  selectNext = (type: Side) => this.moveSelection(type, 1)
  selectPrev = (type: Side) => this.moveSelection(type, -1)

  localDel = async (file: DirectoryFile) => {
    const { isDirectory } = file
    const p = fileEntryPath(file)
    if (!window.et.isWebApp && this.props.config.moveLocalFilesToTrash !== false) {
      return window.pre.runGlobalAsync('trashItem', p).catch(window.store.onError)
    }
    const func = isDirectory ? window.fs.rmrf : window.fs.unlink
    if (!func) throw new Error('File access unavailable')
    await func(p).catch(window.store.onError)
  }

  remoteDel = async (file: DirectoryFile) => {
    const { isDirectory } = file
    const { sftp } = this
    if (!sftp) throw new Error('SFTP not connected')
    const func = isDirectory
      ? sftp.rmdir
      : sftp.rm
    const p = fileEntryPath(file)
    return func(p).then(() => file).catch(error => { window.store.onError(error) })
  }

  forgetRemovedFiles = (files: readonly RemovedFile[]) => {
    // A successful delete, move or rename makes the old name impossible to
    // restore. Forget it before refreshing, including in location history.
    if (this.disposed) return
    const path = this.state.remotePath
    const history = this.histories.remote
    const items = new Map(history.read().map(entry => [entry.path, entry.item]))
    const removed = new Set<string>()
    for (const file of files) {
      if (!file) continue
      if (items.get(file.path) === file.name) history.remember(file.path)
      if (file.path === path) removed.add(file.name)
    }
    if (!removed.size) return
    this.setState(state => removedSelection(state, path, removed))
  }

  refreshAfterRemoval = (files: readonly RemovedFile[], attempted = files) => {
    if (this.disposed) return
    this.forgetRemovedFiles(files)
    const path = this.state.remotePath
    // A failed deletion can mean another client removed the item first.
    // Refresh the affected folder, but only forget confirmed removals.
    // A local jump can invalidate a paired destination while its remote
    // page is still in flight. A late removal must not restart that move.
    const pending = this.requests.remote
    const request = this.isListingCurrent(typeMap.remote, pending) ? pending : null
    if (request?.path && request.path !== path && attempted.some(file => file?.path === request.path)) {
      // The pending destination may already contain a stale snapshot even
      // though its first page has not reached the visible pane yet.
      const missing = files.some(file => file && file.path === request.path && file.name === request.item)
      return this.listDirectory(typeMap.remote, {
        path: request.path,
        item: missing ? undefined : request.item,
        activate: request.activate,
        paired: request.paired
      })
    }
    if (!attempted.some(file => file?.path === path)) return
    // A refresh already in flight may have captured the old name. Replace
    // that read immediately, but do not interrupt a move to another folder.
    if (!request || request.path === path) return this.remoteList()
    request.refreshOnFailure = true
    return undefined
  }

  confirmDelete = (files: DirectoryFile[]) => {
    return new Promise<boolean>((resolve) => {
      Modal.confirm({
        title: this.renderDelConfirmTitle(files),
        okText: e('ok'),
        cancelText: e('cancel'),
        onOk: () => resolve(true),
        onCancel: () => resolve(false)
      })
    })
  }

  getSelectedFiles = (selectedFiles: Set<string> | DirectoryFile[] = this.state.selectedFiles) => {
    // Convert Set of IDs to array of file objects
    return Array.isArray(selectedFiles)
      ? selectedFiles
      : Array.from(selectedFiles)
        .map(id => this.getFileItemById(id))
        .filter(file => !!file)
  }

  delFiles = async (_type: Side, files = this.getSelectedFiles()) => {
    if (!files.length) return
    this.onDelete = true
    try {
      if (!await this.confirmDelete(files)) return
      const type = files[0]?.type || _type
      if (type === typeMap.remote) {
        const removed = await Promise.all(files.map(this.remoteDel))
        await wait(500)
        return this.refreshAfterRemoval(removed, files)
      }
      await Promise.all(files.map(this.localDel))
      this.localList()
    } finally {
      this.onDelete = false
    }
    return undefined
  }

  renderDelConfirmTitle (files = this.getSelectedFiles(), pureText?: boolean) {
    const hasDirectory = some(files, f => f.isDirectory)
    const names = hasDirectory ? e('filesAndFolders') : e('files')
    if (pureText) {
      const t1 = hasDirectory
        ? e('delTip1')
        : ''
      return `${e('delTip')} ${names} ${t1} (${files.length})`
    }
    return (
      <div className='wordbreak'>
        {e('delTip')}
        {names}
        {
          hasDirectory
            ? e('delTip1')
            : ''
        }
        (<b className='mg1x'>{files.length}</b>)
      </div>
    )
  }

  enter = (type: Side, e: globalThis.KeyboardEvent) => {
    const { selectedFiles } = this.state
    if (this.editingFile || selectedFiles.size !== 1) {
      return
    }
    const fileId = Array.from(selectedFiles)[0]
    const file = this.getFileItemById(fileId)
    if (!file) {
      return
    }
    const { isDirectory } = file
    if (isDirectory) {
      this[`${type}Dom`]?.enterDirectory(e, file)
    } else {
      this.setState({
        filesToConfirm: [file]
      })
    }
  }

  doCopy = (type: Side) => {
    const selectedFiles = this.getSelectedFiles()
    if (selectedFiles.length) this[`${type}Dom`]?.onCopy(selectedFiles)
  }

  doCut = (type: Side) => {
    const selectedFiles = this.getSelectedFiles()
    if (selectedFiles.length) this[`${type}Dom`]?.onCut(selectedFiles)
  }

  doPaste = (type: Side) => {
    if (!hasFileInClipboardText()) {
      return
    }
    this[`${type}Dom`]?.onPaste()
  }

  initData = (terminalId = this.terminalId, port = this.port, session = this.sessionEndpoint) => {
    const reconnect = this.sessionEndpoint && session !== this.sessionEndpoint && this.shouldRenderRemote()
    this.terminalId = terminalId
    this.port = port
    this.sessionEndpoint = session
    this.pendingInit = false
    this.pendingCwd = undefined
    if (reconnect) {
      this.closeRemote()
      this.setState(state => ({
        remote: [],
        remoteDraft: null,
        remoteCursor: null,
        remoteServerOrder: false,
        remoteFileTree: new Map(),
        remotePath: '',
        remotePathTemp: '',
        synchronizedBrowsing: false,
        remoteReveal: undefined,
        inited: false,
        loadingSftp: false,
        remoteLoading: false,
        ...(state.selectedType === typeMap.remote && {
          selectedType: '', selectedFiles: new Set(), lastClickedFile: null
        })
      }), this.initListings)
    } else {
      this.initListings()
    }
  }

  initListings = (path?: string) => {
    // File-only sessions need their file channel to keep the server attached.
    this.pendingInit = this.props.tab.enableSsh !== false && this.shouldRenderRemote() && !this.isActive()
    if (this.pendingInit) return
    if (this.shouldRenderRemote()) this.initRemoteAll(path)
    this.initLocalAll()
  }

  shouldRenderRemote = () => {
    const { props } = this
    return !!props.tab?.host && props.tab?.type !== terminalSerialType
  }

  initLocalAll = () => {
    this.localListOwner()
    this.localList()
  }

  initRemoteAll = async (path?: string) => {
    await Promise.all([
      this.remoteList(false, normalizeRemoteCwd(path) ?? undefined),
      this.remoteListOwner().catch(e => console.debug('remoteListOwner error:', e))
    ])
  }

  modifier = (update: Partial<PaneState>, callback?: () => void) => {
    const { lastClickedFile: file, selectedFiles } = update
    if (file?.id && selectedFiles) {
      const item = selectedFiles.has(file.id) ? file.name : undefined
      this.histories[file.type].remember(this.state[`${file.type}Path`], item)
    }
    this.setState(update['sortProp.remote']
      ? { ...update, remoteServerOrder: false, remoteExplicitSort: true }
      : update, callback)
  }

  addTransferList = (list: readonly FileTransfer[]) => {
    window.store.addTransferList(list)
  }

  getFileList = (
    type: Side,
    files = this.state[type],
    keyword = this.state[`${type}Keyword`],
    serverOrder = this.state.remoteServerOrder
  ) => {
    const prop = this.state[`sortProp.${type}`]
    const sort = prop === 'id' || isColumnName(prop) ? prop : null
    return this.views[type](
      files, this.state[`${type}ShowHiddenFile`], keyword,
      type === typeMap.remote && serverOrder ? null : sort,
      this.state[`sortDirection.${type}`]
    )
  }

  toggleShowHiddenFile = (type: Side) => {
    const prop = `${type}ShowHiddenFile` as const
    const b = this.state[prop]
    this.setState({
      [prop]: !b
    })
  }

  buildTree = (arr: DirectoryFile[], type: Side, path: string) => {
    const parent = this.renderParentItem(type, path)
    const treeMap = new Map<string, DirectoryFile>()
    for (const file of arr) treeMap.set(file.id, file)

    // Only add parent if it exists
    if (parent) {
      treeMap.set(parent.id, parent)
    }

    return treeMap
  }

  remoteListOwner = async () => {
    if (!this.props.pid) return
    const [remoteUidTree, remoteGidTree] = await Promise.all([
      owner.remoteListUsers(this.props.pid),
      owner.remoteListGroups(this.props.pid)
    ])
    this.setState({
      remoteGidTree,
      remoteUidTree
    })
  }

  localListOwner = async () => {
    const [localUidTree, localGidTree] = await Promise.all([
      owner.localListUsers(),
      owner.localListGroups()
    ])
    this.setState({
      localGidTree,
      localUidTree
    })
  }

  remoteFiles = remoteFiles

  needsFullListing = (task?: PageTask | null) => !!(task?.expand || task?.select === this.state.selectedFiles ||
    this.state.remoteKeyword || this.state.remoteExplicitSort)

  interruptPage = (task: PageTask, restart = false) => {
    if (this.reading !== task) return
    this.reading = null
    if (task.move === this.pendingMove) this.pendingMove = null
    const remotePageError = { expand: task.expand, select: task.select, move: task.move }
    this.setState({ remoteReading: false, remotePageError }, () => {
      // A shared transfer can reclaim an idle cursor. Reuse retry's
      // viewport and selection restoration unless already navigating.
      if (restart && !this.state.remoteLoading && this.state.remotePageError === remotePageError) this.retryRemote()
    })
  }

  // Scroll reads one page. Filtering, explicit sorting and select-all need
  // the entire directory. Upgrade an in-flight read instead of racing it.
  loadRemotePage = async (options: PageTask = {}) => {
    const { remoteCursor, remotePath, remotePageError } = this.state
    if (!remoteCursor || remotePageError || !this.sftp) return
    if (this.reading) {
      Object.assign(this.reading, options)
      return
    }
    const client = this.sftp
    const task = { ...options }
    // A filter may be cleared while a response is in flight. Finish the
    // current batch but only continue if a full listing is still needed.
    const needsAll = () => this.needsFullListing(task)
    this.reading = task
    this.setState({ remoteReading: true })
    const added: DirectoryFile[] = []
    let hasVisibleEntry = false
    let cursor: string | null = remoteCursor
    try {
      do {
        const wrap = task.move?.step === -1 && task.move.selection === this.state.selectedFiles
        const page = await client.listPage(remotePath, cursor, needsAll() || wrap)
        if (this.reading !== task) return
        if (page.restart) return this.interruptPage(task, true)
        const files = this.remoteFiles(page.items, remotePath)
        for (const file of files) {
          added.push(file)
          if (!file.name.startsWith('.')) hasVisibleEntry = true
          task.restore?.delete(file.name)
        }
        cursor = page.cursor
        // A page of dotfiles cannot fill the viewport. Buffer these pages
        // instead of rebuilding and filtering the entire prefix each time.
      } while (cursor && (needsAll() ||
        (!hasVisibleEntry && !this.state.remoteShowHiddenFile) ||
        (task.move?.step === -1 && task.move.selection === this.state.selectedFiles) ||
        (task.restore?.size && task.selection === this.state.selectedFiles)))
    } catch (error) {
      if (this.reading !== task) return
      this.interruptPage(task)
      window.store.onError(error)
      return
    }
    this.reading = null
    const serverOrder = !needsAll()
    const page = { remoteCursor, added, remotePath, cursor, serverOrder, task }
    this.setState(state => appendRemotePage(state, page, this.buildTree, this.getFileList), () => {
      this.resolveLinks(added, remotePath, client, task.move)
      // History can refer to a row outside the selection, including
      // when the local pane is active. Validate it only at EOF.
      if (!cursor && this.state.remotePath === remotePath) {
        const history = this.histories.remote
        const item = history.read().find(entry => entry.path === remotePath)?.item
        if (item && !this.state.remote.some(file => file.name === item)) history.remember(remotePath)
      }
    })
  }

  closeRemote = () => {
    this.pendingMove = null
    this.reading = null
    this.connection = null
    this.requests.remote = null
    this.remoteEditors?.close()
    this.remoteEditors = null
    this.sftp?.destroy()
    this.sftp = null
    this.histories.remote = createLocationHistory(undefined, maxSftpHistory)
  }

  connectRemote = async () => {
    if (this.sftp) return this.sftp
    if (this.connection) return this.connection

    const { tab, config, sessionOptions } = this.props
    this.setState({ loadingSftp: true })
    // A reloaded or duplicated tab starts with the flag of its source.
    const resumeId = this.ftpResume?.ftpId
    if (tab.sftpCreated && !resumeId) this.props.editTab(tab.id, { sftpCreated: false })
    const open = async (): Promise<FileClient | null | undefined> => {
      const client = await Client(this.terminalId, this.type, this.port, this.sessionEndpoint, resumeId)
      try {
        if (this.connection !== connection) return
        const connected = client.account || await client.connect(deepCopy({
          ...tab,
          readyTimeout: config.sshReadyTimeout,
          terminalId: this.terminalId,
          keepaliveInterval: config.keepaliveInterval,
          proxy: getProxy(tab, config),
          ...sessionOptions
        }), { returnAccount: true })
        if (this.connection !== connection) return
        if (connected) {
          this.ftpResume = null
          const account = connected === 'ok' ? undefined : connected
          this.canPage = account?.listPage
          client.canDiscardDirectory = account?.discardDirectory
          client.canOpenFile = account?.canOpenFile
          this.sftp = client
          this.remoteEditors = createRemoteEditors(client)
          // Older servers acknowledge with "ok". Keep their history in this
          // pane until a server can identify the authenticated account.
          this.histories.remote = createLocationHistory(historyKey(typeMap.remote, tab, account?.username), maxSftpHistory)
        }
        this.props.editTab(tab.id, { sftpCreated: !!connected })
        return this.sftp
      } finally {
        if (this.sftp !== client) client.destroy()
      }
    }
    const connection = open()
    this.connection = connection
    try {
      return await connection
    } finally {
      if (this.connection === connection) {
        this.connection = null
        this.setState({ loadingSftp: false })
      }
    }
  }

  bufferedLinks: WeakMap<DirectoryFile, () => void> = new WeakMap()

  resolveLinks = async (files: DirectoryFile[], path: string, client: FileClient, move?: SelectionMove | null) => {
    // Prefetch may advance the cursor, but a new selection or listing
    // invalidates the move by identity.
    const resume = (batch?: LinkBatch) => {
      const pending = this.pendingMove
      if (!pending || (pending !== move && !(pending.waitFor && batch?.has(pending.waitFor)))) return
      this.pendingMove = null
      this.moveSelection(typeMap.remote, pending.step)
    }
    const symbols = files.filter(file => file.isSymbol)
    if (!symbols.length) return resume()
    // In server order, only the destination's own stat can affect the
    // move. In sorted views a link may turn out to be a directory.
    if (this.state.remoteServerOrder) resume()
    let links: LinkBatch = new Map()
    const flush = () => {
      if (!links.size || this.disposed || this.sftp !== client) return
      const batch = links
      for (const file of batch.keys()) this.bufferedLinks.delete(file)
      links = new Map()
      this.applyLinks(path, batch, () => resume(batch))
    }
    await Promise.all(symbols.map(async file => {
      try {
        const target = await getRemoteFileInfo(client, fileEntryPath(file))
        links.set(file, { ...file, isSymbolicLink: true, isDirectory: target.isDirectory })
      } catch {
        links.set(file, null)
      }
      // Batch the results unless keyboard navigation needs this one.
      this.bufferedLinks.set(file, flush)
      if (this.state.remoteServerOrder && this.pendingMove?.waitFor === file) flush()
    }))
    flush()
  }

  applyLinks = (path: string, links: LinkBatch, done: () => void) => {
    this.setState(state => resolvedLinks(state, path, links, this.buildTree), done)
  }

  getLocalHome = () => {
    return this.props.tab.startDirectoryLocal ||
    this.props.config.startDirectoryLocal ||
    window.pre.homeOrTmp
  }

  getLocalList = readLocalDirectory

  localList = (returnList?: boolean, path?: string) => this.listDirectory(typeMap.local, { returnList, path })
  remoteList = (returnList?: boolean, path?: string) => this.listDirectory(typeMap.remote, { returnList, path })
  // A completed upload schedules a refresh before it leaves the transfer
  // queue. Wait for that listing before moving the FTP pane to a new window.
  remoteListDebounce = () => {
    this.remoteRefreshPending = true
    this.refreshRemoteLater()
  }

  refreshRemoteLater = debounce(() => {
    this.remoteRefreshPending = false
    this.remoteList()
  }, 1000)

  get ftpBusy () {
    // A deleted row stays visible until the delayed refresh starts.
    return this.ftpStarting || this.connection || this.onDelete || this.remoteRefreshPending ||
      this.state.remoteLoading || this.sftp?.ws.pending?.size
  }

  localListDebounce = debounce(this.localList, 1000)

  navigate = (type: Side, path: string, item?: string | null) => this.listDirectory(type, { path, item, activate: true })

  browseDirectory = (type: Side, name?: string) => {
    const paired = this.state.synchronizedBrowsing && !this.remoteOnly && this.shouldRenderRemote()
    const target = browseTarget(this.state, type, name, paired)
    if (!target) return
    if (target.warning !== undefined) return this.warnBrowsing(target.warning)
    if (target.paired) return this.listDirectory(typeMap.remote, target)
    return this.navigate(type, target.path)
  }

  warnBrowsing = (description: string) => notification.warning({
    message: window.getLang()?.synchronizedBrowsingFailed || 'Synchronized browsing could not open both folders',
    description
  })

  retryRemote = () => this.listDirectory(typeMap.remote, {
    path: this.state.remotePath,
    retry: this.state.remotePageError
  })

  isListingCurrent = (type: Side, request?: ListingRequest | null) => !this.disposed && this.requests[type] === request &&
    (!request?.paired || (this.requests.local === request && this.state.synchronizedBrowsing && !this.remoteOnly))

  listDirectory = async (type: Side, { path, home, item, returnList, activate, retry, paired }: ListOptions): Promise<DirectoryFile[] | undefined> => {
    if (this.pendingInit) return
    const remote = type === typeMap.remote
    if (remote ? window.et.openFileSocket && !this.sessionEndpoint : !window.fs) return
    const current = this.state[`${type}Path`]
    // A refresh of one pane must never inherit half of a pending paired move.
    const previous = this.requests[type]
    const refreshPath = previous?.paired ? current : previous?.path || current
    const request: ListingRequest = { path: home ? undefined : path || refreshPath, item, activate, paired }
    const isCurrent = () => this.isListingCurrent(type, request)
    if (!returnList) {
      if (remote && previous?.refreshOnFailure) request.refreshOnFailure = true
      this.requests[type] = request
      if (paired) this.requests.local = request
      this.setState(paired ? { localLoading: true, remoteLoading: true } : { [`${type}Loading`]: true })
    }
    let localFiles: DirectoryFile[] | undefined
    try {
      // Stage the local listing first. Both requests must still be current
      // before accepting a new remote cursor or changing either history.
      if (paired) {
        localFiles = await this.getLocalList(paired.localPath)
        if (!isCurrent()) return
      }
      const client = remote ? await this.connectRemote() : undefined
      if (remote && !client) return
      if (client) {
        if (!returnList && !isCurrent()) return
        // Panel paths already contain literal directory entries. Reinterpreting
        // /C:\notes here would change a Unix filename on navigation or refresh.
        const { startDirectory } = this.props.tab
        request.path ||= (typeof startDirectory === 'string' && normalizeRemotePath(startDirectory)) ||
          normalizeRemoteCwd(await this.getPwd(client)) || ''
      } else {
        request.path ||= (!home && this.getCwdLocal()) || this.getLocalHome()
      }
      if (!returnList && !isCurrent()) return
      const targetPath = request.path
      let files: DirectoryFile[]
      let cursor: string | null = null
      // Older web backends cannot release a page canceled by a local move.
      if (client && this.canPage && !returnList && (!paired || client.canDiscardDirectory)) {
        const end = current === targetPath ? this.remoteTable.current?.visibleEnd() || 0 : 0
        const listing = createListing(this.state, end, retry || undefined)
        do {
          const page = await client.listPage(targetPath, cursor, listing.expand)
          if (page.restart) throw new Error('Directory listing expired. Refresh the directory.')
          if (!isCurrent()) {
            if (page.cursor && this.sftp === client && client.canDiscardDirectory) {
              client.discardDirectory(page.cursor).catch(window.store.onError)
            }
            return
          }
          const pending = current === targetPath && !item &&
            (retry ? (this.state.remotePageError || undefined)?.move : this.pendingMove)
          listing.append(this.remoteFiles(page.items, targetPath), this.state, pending, this.getSelectedFiles)
          cursor = page.cursor
        } while (cursor && listing.needsMore())
        files = listing.files
        // The file socket processes this before any subsequent reads.
        client.acceptDirectory(cursor).catch(window.store.onError)
      } else if (client) {
        // FTP LIST and the shell fallback can list a regular file too.
        if (paired && targetPath !== '/') {
          const target = await getRemoteFileInfo(client, targetPath)
          if (!isCurrent()) return
          if (!target.isDirectory) throw new Error('Not a directory')
        }
        files = this.remoteFiles(await client.list(targetPath), targetPath)
        if (paired && this.canPage && isCurrent()) client.acceptDirectory(null).catch(window.store.onError)
      } else {
        files = await this.getLocalList(targetPath)
      }
      if (returnList) return files
      if (!isCurrent()) return

      // A transfer can refresh this directory during a long read. Carry
      // active whole-directory actions over to the replacement cursor.
      const sameDirectory = remote && current === targetPath && !item
      // Read the current retry action. A filter edit cancels it even if
      // the user restores the original text while the request is running.
      const action = retry ? this.state.remotePageError || undefined : this.reading
      const interrupted = sameDirectory ? action : null
      const move = sameDirectory ? (retry ? action?.move : this.pendingMove) : null
      const navigate = !retry && !!(path || home)
      const sameFilter = !navigate || !this.state.remoteKeyword
      const resumeSelect = interrupted?.select === this.state.selectedFiles && sameFilter
      const resumeMove = move?.selection === this.state.selectedFiles && sameFilter
      if (remote) {
        request.refreshOnFailure = false
        this.pendingMove = null
        this.reading = null
      }
      if (paired && localFiles) {
        this.showDirectory(typeMap.local, paired.localPath, localFiles, { navigate, paired })
      }
      this.showDirectory(type, targetPath, files, {
        navigate,
        paired,
        activate,
        item,
        cursor,
        keepOrder: current === targetPath && !(retry && retry.expand) && this.state.remoteServerOrder && !this.state.remoteKeyword
      }, () => {
        if (client && this.type !== 'ftp') {
          if (resumeMove && (this.state.selectedFiles.size || !move.selection.size)) {
            this.pendingMove = { selection: this.state.selectedFiles, step: move.step }
          }
          this.resolveLinks(files, targetPath, client, this.pendingMove)
        }
        if (resumeSelect) this.selectAll(type)
        else if (interrupted?.expand && cursor) this.loadRemotePage({ expand: true })
      })
    } catch (error) {
      if (returnList) throw error
      if (isCurrent()) {
        request.path = current
        if (paired) {
          const folder = localFiles ? `${e('remote')} ${path}` : `${e('local')} ${paired.localPath}`
          this.warnBrowsing(`${folder} — ${errorText(error)}`)
        } else {
          this.setState({ [`${type}PathTemp`]: current })
          window.store.onError(error)
        }
      }
    } finally {
      if (paired && !this.disposed && this.requests.local === request) {
        this.requests.local = null
        this.setState({ localLoading: false })
      }
      if (!returnList && !this.disposed && this.requests[type] === request) {
        if (paired) this.requests[type] = null
        this.setState({ [`${type}Loading`]: false })
        // A canceled pair can leave the visible folder in need of the
        // same refresh as a failed navigation.
        if (remote && request.refreshOnFailure) {
          request.refreshOnFailure = false
          this.remoteList()
        }
      }
    }
    return undefined
  }

  showDirectory = (type: Side, path: string, files: DirectoryFile[], options: DirectoryOptions, callback?: () => void) => {
    const history = this.histories[type]
    const { update, item, restore, remember, historyItem } = directoryUpdate(this.state, type, path, files, options, {
      visit: history.read().find(entry => entry.path === path),
      remoteOnly: this.remoteOnly,
      buildTree: this.buildTree,
      getFileList: this.getFileList,
      getSelectedFiles: this.getSelectedFiles
    })
    if (remember) history.remember(path, historyItem)
    this.setState(update, () => {
      callback?.()
      if (!options.cursor) return
      if (this.state.remoteKeyword || this.state.remoteExplicitSort || restore.size) {
        this.loadRemotePage({
          restore, item, selection: this.state.selectedFiles
        })
      }
    })
  }

  onChange = (e: ChangeEvent<globalThis.HTMLInputElement>, prop: `${Side}PathTemp`) => this.setState({ [prop]: e.target.value })

  handleReloadRemoteSftp = async () => {
    if (this.ftpStarting || this.sftp?.moving) return
    if (this.ftpResume) {
      if (!this.connection) return this.resumeFtp()
      return
    }
    this.closeRemote()
    this.setState({
      remoteLoading: true,
      remoteCursor: null,
      remoteServerOrder: false,
      remote: [],
      remoteDraft: null,
      remoteFileTree: new Map()
    }, () => {
      this.initRemoteAll()
    })
  }

  handleUploadFromBrowser = () => {
    if (window.et.handleUploadFromBrowser) {
      return window.et.handleUploadFromBrowser(
        this.state.localPath,
        this.localList
      )
    }
    const input = document.createElement('input')
    input.type = 'file'
    input.multiple = true
    input.onchange = async () => {
      const files = input.files
      if (!files || !files.length || !window.api?.fetch) return
      const { localPath } = this.state
      for (const file of files) {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('path', localPath)
        await window.api.fetch('/api/upload', {
          method: 'POST',
          body: formData
        }).catch(handleErr)
      }
      this.localList()
    }
    input.click()
    return undefined
  }

  parsePath = (type: Side, path: string) => expandPath(path)

  onGoto = async (type: Side, e?: Preventable) => {
    e && e.preventDefault()
    if (type === typeMap.remote && !this.sftp) {
      return this.initData()
    }
    const key = `${type}Path` as const
    const path = await this.parsePath(type, this.state[`${key}Temp`])
    const np = addressPath(type, path, this.state[key])
    if (!isValidPath(np)) {
      return notification.warning({
        message: 'path not valid'
      })
    }
    return this.navigate(type, np)
  }

  goParent = (type: Side) => this.browseDirectory(type)

  getFileProps = (file: DirectoryFile, type: Side) => {
    // Virtual scrolling can unmount the row before the input blurs.
    const draft = this.state[`${type}Draft`]
    return {
      ...this.props,
      file,
      type,
      draft: draft && draft.id === file.id ? draft : null,
      // One draft per side. A pending reorder could also unmount the row.
      inlineEditDisabled: !!draft ||
        (type === typeMap.remote && !!this.state.remoteReading && this.needsFullListing(this.reading)),
      ...pick(this, [
        'sftp',
        'remoteEditors',
        'trackFileAction',
        'modifier',
        'localList',
        'remoteList',
        'localDel',
        'remoteDel',
        'refreshAfterRemoval',
        'delFiles',
        'browseDirectory',
        'selectAll',
        'getFileList',
        'onGoto',
        'addTransferList',
        'renderDelConfirmTitle',
        'getSelectedFiles',
        'getFileItemById'
      ]),
      ...pick(this.state, [
        'id',
        'localPath',
        'remotePath',
        'localFileTree',
        'remoteFileTree',
        typeMap.local,
        typeMap.remote,
        'lastClickedFile',
        'selectedFiles',
        'selectedType',
        'localGidTree',
        'remoteUidTree',
        'localUidTree',
        'remoteGidTree'
      ])
    }
  }

  renderEmptyFile = (type: Side, extra: { setClickFileId(id: string): void }) => {
    const uniqueId = this.getPathUid(type, 'empty')
    const item = {
      type,
      path: '',
      name: '',
      isDirectory: true,
      id: uniqueId,
      isEmpty: true
    }
    const allProps = {
      ...this.getFileProps(item, type),
      ...extra,
      cls: 'virtual-file-unit',
      isEmpty: true,
      draggable: false,
      ref: (ref: FileSection | null) => {
        this[`${type}Dom`] = ref
      }
    }
    return (
      <div
        className={`virtual-file virtual-file-${type}`}
      >
        <FileSection
          {...allProps}
          key={uniqueId}
        />
      </div>
    )
  }

  getPathUid = (type: Side, type1: 'parent' | 'empty', currentPath = this.state[`${type}Path`]) => {
    const parentPath = parentDirectory(currentPath, type)
    const { id } = this.props.tab
    return `${type1}-${parentPath}-${id}-${type}`
  }

  renderParentItem = (type: Side, currentPath = this.state[`${type}Path`]) => {
    // The path can be momentarily unknown (e.g. the remote home while the sftp
    // client is still connecting). Show no parent item rather than throwing.
    if (typeof currentPath !== 'string') {
      return null
    }
    const parentPath = parentDirectory(currentPath, type)
    // Don't render parent item if we're at the root
    if (parentPath === currentPath) {
      return null
    }

    const uniqueId = this.getPathUid(type, 'parent', currentPath)

    return {
      type,
      isDirectory: true,
      ...getFolderFromFilePath(parentPath, type === typeMap.remote),
      id: uniqueId,
      size: 0,
      modifyTime: 0,
      accessTime: 0,
      mode: 0,
      owner: '',
      group: '',
      isParent: true
    }
  }

  renderSftpPanelTitle (type: Side, username?: string, host?: string) {
    if (type === typeMap.remote) {
      return (
        <div className='sftp-panel-title pd1t pd1b pd1x alignright elli'>
          {this.state.remoteCursor && (
            <Button
              className='sftp-expand-all'
              type='link' size='small'
              loading={this.state.remoteReading}
              onClick={() => this.state.remotePageError ? this.retryRemote() : this.loadRemotePage({ expand: true })}
            >
              {this.state.remote.length}+ {e(this.state.remotePageError ? 'retry' : 'expandAll')}
            </Button>
          )}
          <ReloadOutlined
            className='mg1r pointer'
            onClick={this.handleReloadRemoteSftp}
          />
          {e('remote')}: {username}@{host}
        </div>
      )
    }
    const browsingLabel = window.getLang()?.synchronizedBrowsing || 'Synchronized browsing'
    const BrowsingIcon = this.state.synchronizedBrowsing ? LinkOutlined : DisconnectOutlined
    return (
      <div className='sftp-panel-title relative pd1t pd1b pd1x'>
        {e('local')}
        {this.shouldRenderRemote() && (
          <button
            className='sftp-synchronized-browsing'
            type='button'
            aria-label={browsingLabel}
            title={browsingLabel}
            aria-pressed={this.state.synchronizedBrowsing}
            disabled={!this.state.localPath || !this.state.remotePath || this.state.localLoading || this.state.remoteLoading}
            onClick={() => this.setState(state => ({ synchronizedBrowsing: !state.synchronizedBrowsing }))}
          >
            <BrowsingIcon rotate={45} />
          </button>
        )}
      </div>
    )
  }

  renderSection (type: Side, style: { width: number, height: number, left: number, top: number }, width: number) {
    const {
      id
    } = this.state
    const arr = this.getFileList(type)
    const loading = this.state[`${type}Loading`]
    const { host, username } = this.props.tab
    // A short grid cell can be smaller than the controls alone. Let the
    // whole section scroll so the file list is still reachable.
    const scrollSection = style.height < minSftpHeight
    const keyword = this.state[`${type}Keyword`]
    const showFilter = !!keyword || this.state.searchType === type
    // A file row may receive a click without taking DOM focus. Moving the
    // mouse afterwards should only affect plain type-to-filter.
    const focusSide = () => { this.focusedType = type }
    const reveal = this.state[`${type}Reveal`]
    const listProps = {
      store: window.store,
      id,
      type,
      parentItem: this.renderParentItem(type),
      ...this.props,
      scrollSection,
      ref: type === typeMap.remote ? this.remoteTable : undefined,
      ...pick(
        this,
        [
          'renderEmptyFile',
          'getFileProps',
          'modifier'
        ]
      ),
      sortProp: this.state[`sortProp.${type}`],
      sortDirection: this.state[`sortDirection.${type}`],
      width,
      path: this.state[`${type}Path`],
      keyword,
      showFilter,
      showHidden: this.state[`${type}ShowHiddenFile`],
      reveal: reveal && this.state.selectedFiles.has(reveal.id) ? reveal : undefined,
      loadMore: type === typeMap.remote && this.state.remoteCursor && !loading &&
        !this.state.remoteReading && !this.state.remotePageError
        ? this.loadRemotePage
        : undefined,
      serverOrder: type === typeMap.remote && this.state.remoteServerOrder,
      fileList: arr
    }
    const addrProps = {
      host,
      type,
      history: this.histories[type],
      handleUploadFromBrowser: this.handleUploadFromBrowser,
      ...pick(
        this,
        [
          'onChange',
          'onGoto',
          'gotoHome',
          'toggleShowHiddenFile',
          'goParent',
          'navigate'
        ]
      ),
      ...pick(
        this.state,
        [
          `${type}ShowHiddenFile`,
          `${type}PathTemp`,
          `${type}Path`,
          'loadingSftp'
        ]
      )
    }
    return (
      <div
        className={`sftp-section sftp-${type}-section tw-${type}${scrollSection ? ' sftp-section-scroll' : ''}`}
        style={style}
        key={type}
        onMouseEnter={() => this.onMouseEnterSection(type)}
        onPointerDownCapture={focusSide}
        onFocusCapture={focusSide}
      >
        <Spin spinning={loading}>
          <div className='pd1 sftp-panel'>
            {
              this.renderSftpPanelTitle(type, username, host)
            }
            <AddressBar
              {...addrProps}
            />
            {showFilter && (
              <KeywordBar
                inputRef={this.filterInputs[type]}
                keyword={keyword}
                onFocus={() => this.onFilterFocus(type)}
                onChange={(value: string) => this.setState({ [`${type}Keyword`]: value })}
                onClose={() => this.closeFilter(type)}
              />
            )}
            <div
              className={`file-list ${type} relative`}
            >
              <ListTable
                {...listProps}
              />
            </div>
          </div>
        </Spin>
      </div>
    )
  }

  renderSections () {
    if (!this.isActive()) {
      return null
    }
    const arr = [
      typeMap.local,
      typeMap.remote
    ]
    const {
      height, width
    } = this.props
    const shouldRenderRemote = this.shouldRenderRemote()
    if (!shouldRenderRemote) {
      return (
        this.renderSection(arr[0], {
          width,
          left: 0,
          top: 0,
          height
        }, width)
      )
    }
    if (this.props.hideLocal) {
      return this.renderSection(typeMap.remote, { width, height, left: 0, top: 0 }, width)
    }
    return arr.map((t, i) => {
      const style = {
        width: width / 2,
        left: i * width / 2,
        top: 0,
        height
      }
      return this.renderSection(t, style, width / 2)
    })
  }

  render () {
    const {
      id,
      ready
    } = this.state
    if (!ready) {
      return (
        <div className='pd3 aligncenter'>
          <LoadingOutlined />
        </div>
      )
    }
    const { height } = this.props
    const all = {
      className: 'sftp-wrap overhide relative',
      id: `id-${id}`,
      style: { height }
    }
    return (
      <div
        {...all}
      >
        {
          this.renderSections()
        }
      </div>
    )
  }
}
