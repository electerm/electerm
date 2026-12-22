import { DeleteSummary, DecisionTitle } from './file-decision'
import { Component, createRef, lazy, Suspense } from 'react'
import { refs } from '../common/ref'
import generate from '../../common/uid'
import { ftpListTimeSortKey } from '../../common/file-modify-time-sort'
import { createDirectoryView, adjacentFile } from './directory-view'
import { historyKey, createLocationHistory } from './location-history'
import { Button, Spin } from 'antd'
import { notification } from '../common/notification'
import Modal from '../common/modal'
import clone from '../../common/to-simple-obj'
import { pick, debounce } from 'lodash-es'
import FileSection from './file-item'
import { createRemoteEditors } from './remote-editors'
import resolve from '../../common/resolve'
import wait from '../../common/wait'
import { handleErr } from '../../common/fetch'
import {
  getLocalFileInfo,
  getLocalFileInfoFromStat,
  getRemoteFileInfo,
  getFolderFromFilePath
} from './file-read'
import {
  typeMap, maxSftpHistory, paneMap,
  fileTypeMap,
  terminalSerialType,
  terminalFtpType
} from '../../common/constants'
import { hasFileInClipboardText } from '../../common/clipboard'
import { credentialsFromProvider } from '../../common/credential-provider.jsx'
import { credentialOptions } from '../../common/credential-provider-utils.js'
import Client from '../../common/sftp'
import ListTable, { minSftpHeight } from './list-table-ui'
import deepCopy from 'json-deep-copy'
import isValidPath from '../../common/is-valid-path'
import normalizeRemotePath from '../../common/normalize-remote-path'
import { LoadingOutlined, ReloadOutlined } from '@ant-design/icons'
import * as owner from './owner-list'
import AddressBar from './address-bar'
import KeywordBar from './keyword-bar'
import getProxy from '../../common/get-proxy'
import { createTerm } from '../terminal/terminal-apis'
import './sftp.styl'

const SudoUpload = lazy(() => import('../file-transfer/sudo-upload'))
const RemoteEditor = lazy(() => import('./remote-editor'))
const e = window.translate

export default class Sftp extends Component {
  constructor (props) {
    super(props)
    this.state = {
      id: props.id || generate(),
      selectedFiles: new Set(),
      selectedType: '',
      lastClickedFile: null,
      onEditFile: false,
      ...this.defaultState(),
      loadingSftp: false,
      inited: false,
      ready: false
    }
  }

  componentDidMount () {
    this.id = 'sftp-' + this.props.tab.id
    refs.add(this.id, this)
    if (this.props.isFtp) {
      this.initFtpData()
    }
    this.timer = setTimeout(() => {
      this.setState({
        ready: true
      })
    }, 0)
  }

  componentDidUpdate (prevProps, prevState) {
    if (this.pendingInit && this.isActive()) {
      const { sftpPathFollowSsh, cwd } = this.props
      this.initListings(sftpPathFollowSsh && cwd ? cwd : this.pendingCwd)
      return
    }
    if (this.remoteOnly) {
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
      if (this.reading) this.reading.select = null
      const failed = this.state.remotePageError
      if (failed?.select || failed?.move) {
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
    if (
      this.props.sftpPathFollowSsh &&
      prevProps.cwd !== this.props.cwd
    ) {
      this.updateCwd(this.props.cwd)
    }
  }

  componentWillUnmount () {
    this.ftpLifetime?.abort()
    refs.remove(this.id)
    this.disposed = true
    this.closeRemote()
    this.localListDebounce.cancel()
    this.remoteListDebounce.cancel()
    clearTimeout(this.timer)
  }

  initFtpData = async () => {
    this.ftpLifetime = new AbortController()
    this.type = 'ftp'
    const { tab } = this.props
    const { id } = tab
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
      .catch(err => {
        const text = err.message
        handleErr({ message: text })
      })
    if (!r) {
      return
    }
    const {
      port
    } = r
    this.initData(undefined, port, r)
  }

  getFileItemById = (id, type) => {
    if (type) {
      return this.state[`${type}FileTree`].get(id)
    }
    return this.getFileItemById(id, typeMap.local) ||
      this.getFileItemById(id, typeMap.remote)
  }

  views = { local: createDirectoryView(), remote: createDirectoryView() }
  requests = {}
  remoteTable = createRef()
  histories = {
    local: createLocationHistory(historyKey(typeMap.local), maxSftpHistory),
    remote: createLocationHistory(undefined, maxSftpHistory)
  }

  defaultState = () => {
    const def = this.props.config.showHiddenFilesOnSftpStart
    return Object.keys(typeMap).reduce((prev, k) => {
      Object.assign(prev, {
        [`sortProp.${k}`]: window.store.sftpSortSetting[k].prop,
        [`sortDirection.${k}`]: window.store.sftpSortSetting[k].direction,
        [k]: [],
        [`${k}FileTree`]: new Map(),
        [`${k}Loading`]: false,
        [`${k}ShowHiddenFile`]: def,
        [`${k}Path`]: '',
        [`${k}PathTemp`]: '',
        [`${k}GidTree`]: new Map(),
        [`${k}UidTree`]: new Map(),
        [`${k}Keyword`]: ''
      })
      return prev
    }, {})
  }

  isActive () {
    const { currentBatchTabId, pane, sshSftpSplitView } = this.props
    const { tab } = this.props
    const isFtp = tab.type === terminalFtpType

    return (currentBatchTabId === tab.id && (pane === paneMap.fileManager || sshSftpSplitView)) || isFtp
  }

  updateKeyword = (keyword, type) => {
    this.setState({
      [`${type}Keyword`]: keyword
    })
  }

  // Side (local/remote) the mouse is currently over; used by type-to-filter
  hoverType = null

  onMouseEnterSection = (type) => {
    this.hoverType = type
  }

  get remoteOnly () {
    return this.props.hideLocal && this.shouldRenderRemote()
  }

  getShortcutTarget = hoverType => {
    if (this.remoteOnly) return typeMap.remote
    return hoverType || this.state.lastClickedFile?.type || typeMap.local
  }

  // Type-to-filter: plain keystrokes edit the keyword of the hovered
  // (or last clicked) file list. Returns true when the event was consumed.
  handleTypeToFilter = (e) => {
    if (
      e.type !== 'keydown' ||
      e.ctrlKey || e.metaKey || e.altKey || e.isComposing ||
      this.state.onEditFile
    ) {
      return false
    }
    const type = this.getShortcutTarget(this.hoverType)
    const prop = `${type}Keyword`
    let edit
    if (e.key === 'Backspace') {
      if (!this.state[prop]) {
        return false
      }
      edit = k => k.slice(0, -1)
    } else if (e.key === 'Escape') {
      if (!this.state[prop]) {
        return false
      }
      edit = () => ''
    } else if (e.key.length === 1) {
      edit = k => k + e.key
    } else {
      return false
    }
    e.preventDefault()
    e.stopPropagation()
    this.setState(prev => ({
      [prop]: edit(prev[prop] || '')
    }))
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
  }

  gotoHome = type => this.listDirectory(type, { home: true, activate: true })

  updateCwd = (cwd = this.props.cwd) => {
    if (this.pendingInit) {
      // A one-shot sync can also be requested while the file pane is hidden.
      this.pendingCwd = cwd
      return
    }
    // A newer cwd supersedes the first remote request even before either pane loads.
    if (cwd && (this.state.inited || this.requests.remote)) {
      this.listDirectory(this.shouldRenderRemote() ? typeMap.remote : typeMap.local, { path: cwd })
    }
  }

  getPwd = async (client) => {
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

  selectAll = (type, e) => {
    e?.preventDefault?.()
    const lastClickedFile = this.state.lastClickedFile?.type === type ? this.state.lastClickedFile : { type }
    if (type === typeMap.remote && this.state.remoteCursor) {
      // Clear stale rows even when a failed read requires a manual retry.
      const select = new Set()
      const update = { selectedType: type, selectedFiles: select, lastClickedFile }
      const { remotePageError } = this.state
      if (remotePageError) {
        update.remotePageError = { expand: remotePageError.expand, select }
        return this.setState(update)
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
      (this.state.remoteLoading && this.state.remotePageError?.move?.selection === this.state.selectedFiles)
  }

  moveSelection = (type, step) => {
    const list = this.getFileList(type)
    const selection = this.state.selectedFiles
    const edge = step > 0 ? list[list.length - 1] : list[0]
    if (type === typeMap.remote && !edge && this.state.remoteKeyword &&
      (selection.size || this.reading?.select === selection || this.state.remoteRestore?.selection === selection)) {
      // A filter can hide the old selection before its first match arrives.
      // Drop that selection even if the search later fails or finds nothing.
      const cleared = new Set()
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

  selectNext = type => this.moveSelection(type, 1)
  selectPrev = type => this.moveSelection(type, -1)

  localDel = async (file) => {
    const { name, isDirectory, path } = file
    const p = resolve(path, name)
    if (!window.et.isWebApp && this.props.config.moveLocalFilesToTrash !== false) {
      return window.pre.runGlobalAsync('trashItem', p).catch(window.store.onError)
    }
    const func = isDirectory ? window.fs.rmrf : window.fs.unlink
    await func(p).catch(window.store.onError)
  }

  remoteDel = async (file) => {
    const { name, isDirectory, path } = file
    const func = isDirectory && !file.isSymbol ? 'rmdir' : 'rm'
    const p = resolve(path, name)
    return this.runRemote(func, p).then(() => file).catch(error => {
      if (!error.sudoCancelled) window.store.onError(error)
    })
  }

  forgetRemovedFiles = files => {
    // A successful delete, move or rename makes the old name impossible to
    // restore. Forget it before refreshing, including in location history.
    if (this.disposed) return
    const path = this.state.remotePath
    const history = this.histories.remote
    const items = new Map(history.read().map(entry => [entry.path, entry.item]))
    const removed = new Set()
    for (const file of files) {
      if (!file) continue
      if (items.get(file.path) === file.name) history.remember(file.path)
      if (file.path === path) removed.add(file.name)
    }
    if (!removed.size) return
    this.setState(state => {
      if (state.remotePath !== path || state.selectedType !== typeMap.remote) return null
      // A cross-page refresh holds the selection by name until every
      // selected row has arrived. Its visible selection is still empty.
      const pending = state.remoteRestore
      if (pending?.selection === state.selectedFiles) {
        const names = new Set(pending.names)
        for (const name of removed) names.delete(name)
        return { remoteRestore: names.size ? { ...pending, names } : null }
      }
      const selectedFiles = new Set(state.selectedFiles)
      for (const id of selectedFiles) {
        if (removed.has(state.remoteFileTree.get(id)?.name)) selectedFiles.delete(id)
      }
      return selectedFiles.size === state.selectedFiles.size ? null : { selectedFiles }
    })
  }

  refreshAfterRemoval = (files, attempted = files) => {
    if (this.disposed) return
    this.forgetRemovedFiles(files)
    const path = this.state.remotePath
    // A failed deletion can mean another client removed the item first.
    // Refresh the affected folder, but only forget confirmed removals.
    const request = this.requests.remote
    if (request?.path && request.path !== path && attempted.some(file => file?.path === request.path)) {
      // The pending destination may already contain a stale snapshot even
      // though its first page has not reached the visible pane yet.
      const missing = files.some(file => file?.path === request.path && file.name === request.item)
      return this.listDirectory(typeMap.remote, {
        path: request.path,
        item: missing ? undefined : request.item,
        activate: request.activate
      })
    }
    if (!attempted.some(file => file?.path === path)) return
    // A refresh already in flight may have captured the old name. Replace
    // that read immediately, but do not interrupt a move to another folder.
    if (request && request.path !== path) request.refreshOnFailure = true
    else this.remoteList()
  }

  confirmDelete = (files) => {
    return new Promise((resolve) => {
      Modal.confirm({
        className: 'file-decision delete-decision',
        width: 520,
        confirmOnEnter: false,
        title: <DecisionTitle deleting />,
        content: <DeleteSummary files={files} host={this.props.tab.host} />,
        okText: e('del'),
        cancelText: e('cancel'),
        onOk: () => resolve(true),
        onCancel: () => resolve(false)
      })
    })
  }

  getSelectedFiles = (selectedFiles = this.state.selectedFiles) => {
    // Convert Set of IDs to array of file objects
    return Array.isArray(selectedFiles)
      ? selectedFiles
      : Array.from(selectedFiles)
        .map(id => this.getFileItemById(id))
        .filter(Boolean) // Filter out any undefined items
  }

  delFiles = async (_type, files = this.getSelectedFiles()) => {
    if (!files.length) return
    this.onDelete = true
    const confirm = await this.confirmDelete(files)
    this.onDelete = false
    if (!confirm) {
      return
    }
    const type = files[0]?.type || _type
    const func = this[type + 'Del']
    const removed = await Promise.all(files.map(f => func(f)))
    if (type === typeMap.remote) {
      await wait(500)
      return this.refreshAfterRemoval(removed, files)
    }
    this[type + 'List']()
  }

  enter = (type, e) => {
    const { selectedFiles, onEditFile } = this.state
    if (onEditFile || selectedFiles.size !== 1) {
      return
    }
    const fileId = Array.from(selectedFiles)[0]
    const file = this.getFileItemById(fileId)
    if (!file) {
      return
    }
    const { isDirectory } = file
    if (isDirectory) {
      this[type + 'Dom'].enterDirectory(e, file)
    } else {
      this.setState({
        filesToConfirm: [file]
      })
    }
  }

  doCopy = (type, e) => {
    const selectedFiles = this.getSelectedFiles()
    if (selectedFiles.length) this[type + 'Dom'].onCopy(selectedFiles)
  }

  doCut = (type, e) => {
    const selectedFiles = this.getSelectedFiles()
    if (selectedFiles.length) this[type + 'Dom'].onCut(selectedFiles)
  }

  doPaste = (type) => {
    if (!hasFileInClipboardText()) {
      return
    }
    this[type + 'Dom'].onPaste()
  }

  initData = (terminalId = this.terminalId, port = this.port, session = this.sessionEndpoint) => {
    const reconnect = this.sessionEndpoint && session !== this.sessionEndpoint && this.shouldRenderRemote()
    if (session && session !== this.sessionEndpoint && this.shouldRenderRemote()) {
      window.store.transferSessions[this.props.tab.id] = generate()
    }
    this.terminalId = terminalId
    this.port = port
    this.sessionEndpoint = session
    this.pendingInit = false
    this.pendingCwd = undefined
    if (reconnect) {
      this.closeRemote()
      this.setState(state => ({
        remote: [],
        remoteCursor: null,
        remoteServerOrder: false,
        remoteFileTree: new Map(),
        remotePath: '',
        remotePathTemp: '',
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

  initListings = (path) => {
    // File-only sessions need their file channel to keep the server attached.
    this.pendingInit = this.props.tab.enableSsh !== false && this.shouldRenderRemote() && !this.isActive()
    if (this.pendingInit) return
    if (this.shouldRenderRemote()) this.initRemoteAll(path)
    this.initLocalAll()
  }

  shouldRenderRemote = () => {
    const { props } = this
    return props.tab?.host && props.tab?.type !== terminalSerialType
  }

  initLocalAll = () => {
    this.localListOwner()
    this.localList()
  }

  initRemoteAll = async (path) => {
    await Promise.all([
      this.remoteList(false, path),
      this.remoteListOwner().catch(e => console.debug('remoteListOwner error:', e))
    ])
  }

  modifier = (update, callback) => {
    const { lastClickedFile: file, selectedFiles } = update
    if (file?.id && selectedFiles) {
      const item = selectedFiles.has(file.id) ? file.name : undefined
      this.histories[file.type].remember(this.state[file.type + 'Path'], item)
    }
    this.setState(update['sortProp.remote']
      ? { ...update, remoteServerOrder: false, remoteExplicitSort: true }
      : update, callback)
  }

  addTransferList = list => {
    window.store.addTransferList(list)
  }

  getFileList = (
    type,
    files = this.state[type],
    keyword = this.state[type + 'Keyword'],
    serverOrder = this.state.remoteServerOrder
  ) => this.views[type](
    files, this.state[type + 'ShowHiddenFile'], keyword,
    type === typeMap.remote && serverOrder ? null : this.state['sortProp.' + type],
    this.state['sortDirection.' + type]
  )

  toggleShowHiddenFile = type => {
    const prop = `${type}ShowHiddenFile`
    const b = this.state[prop]
    this.setState({
      [prop]: !b
    })
  }

  buildTree = (arr, type, path) => {
    const parent = this.renderParentItem(type, path)
    const treeMap = new Map()
    for (const file of arr) treeMap.set(file.id, file)

    // Only add parent if it exists
    if (parent) {
      treeMap.set(parent.id, parent)
    }

    return treeMap
  }

  remoteListOwner = async () => {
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

  remoteFiles = (arr, remotePath) => arr.map(item => {
    const { type } = item
    return {
      ...pick(
        item,
        ['name', 'size', 'accessTime', 'modifyTime', 'rawModifyTime', 'mode', 'owner', 'group']
      ),
      modifyTimeSortKey: ftpListTimeSortKey(item.rawModifyTime),
      isDirectory: type === fileTypeMap.directory,
      type: typeMap.remote,
      path: remotePath,
      isSymbol: type === fileTypeMap.link,
      id: generate()
    }
  })

  needsFullListing = task => !!(task?.expand || task?.select === this.state.selectedFiles ||
    this.state.remoteKeyword || this.state.remoteExplicitSort)

  interruptPage = (task, restart = false) => {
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
  loadRemotePage = async (options = {}) => {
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
    const added = []
    let hasVisibleEntry = false
    let cursor = remoteCursor
    try {
      do {
        const wrap = task.move?.step < 0 && task.move.selection === this.state.selectedFiles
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
        (task.move?.step < 0 && task.move.selection === this.state.selectedFiles) ||
        (task.restore?.size && task.selection === this.state.selectedFiles)))
    } catch (error) {
      if (this.reading !== task) return
      this.interruptPage(task)
      window.store.onError(error)
      return
    }
    this.reading = null
    const serverOrder = !needsAll()
    this.setState(state => {
      if (remoteCursor !== state.remoteCursor) return null
      const remote = state.remote.concat(added)
      const update = {
        remote,
        remoteCursor: cursor,
        remoteRestore: null,
        remoteServerOrder: serverOrder,
        remoteReading: false,
        remoteFileTree: this.buildTree(remote, typeMap.remote, remotePath)
      }
      if (task.select === state.selectedFiles) {
        update.selectedType = typeMap.remote
        const visible = this.getFileList(typeMap.remote, remote, state.remoteKeyword, false)
        update.selectedFiles = new Set(visible.map(f => f.id))
        // Preserve the anchor for Shift-click even if sorting moved it.
        if (!update.selectedFiles.has(state.lastClickedFile?.id)) {
          update.lastClickedFile = visible[0] || { type: typeMap.remote }
        }
      } else if (state.remoteRestore?.selection === state.selectedFiles) {
        const { names } = state.remoteRestore
        const visible = this.getFileList(typeMap.remote, remote, state.remoteKeyword, serverOrder)
          .filter(f => names.has(f.name))
        if (visible.length) {
          update.selectedType = typeMap.remote
          update.selectedFiles = new Set(visible.map(file => file.id))
          update.lastClickedFile = visible.find(f => f.name === task.item) || visible[0]
          if (state.remoteRestore.reveal) update.remoteReveal = update.lastClickedFile
        }
      }
      return update
    }, () => {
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

  sudoQueue = Promise.resolve()

  // Only interactive pane actions may request elevation. Other users of the
  // same SFTP client (background transfers, MCP) keep ordinary permissions.
  runRemote = (func, ...args) => this.runWhileActive(() => true, func, ...args)

  runWhileActive = async (active, func, ...args) => {
    const client = this.sftp
    const request = this.requests.remote
    try {
      return await client[func](...args)
    } catch (error) {
      if (!error.allowSudo || client.type === 'ftp') throw error
      return this.askSudo(client, request, func, args, active)
    }
  }

  askSudo = (client, request, func, [remotePath, value], active) => {
    const operation = func === 'listPage' ? 'list' : func
    const target = ['mv', 'rename', 'chmod'].includes(operation) ? value : undefined
    const current = () => active() && !this.disposed && this.sftp === client &&
      (operation !== 'list' || request === this.requests.remote)
    const cancelled = Object.assign(new Error('Cancelled'), { sudoCancelled: true })
    const job = this.sudoQueue.then(async () => {
      if (!current()) throw cancelled
      const asPage = items => func === 'listPage' ? { items, cursor: null } : items
      if (operation === 'list') {
        const result = await client.sudoFileAction('list', remotePath, null, null, true)
        if (!current()) throw cancelled
        if (!result.denied) return asPage(result)
      }
      const { host, username, port, srcId } = this.props.tab
      const answer = await new Promise(resolve => {
        const prompt = {
          key: generate(),
          host,
          port,
          srcId,
          username: client.account || username,
          operation,
          remotePath,
          target,
          handleAnswer: (password, commit, reuse) => resolve({ password, commit, reuse })
        }
        this.sudoPrompt = prompt
        this.setState({ sudoPrompt: prompt })
      })
      this.sudoPrompt = null
      if (!this.disposed) this.setState({ sudoPrompt: null })
      if (!current() || answer.password === null) throw cancelled
      const result = await client.sudoFileAction(operation, remotePath, target, answer.password, answer.reuse)
      answer.commit?.()
      return asPage(result)
    })
    this.sudoQueue = job.catch(() => {})
    return job
  }

  closeRemote = () => {
    this.sudoPrompt?.handleAnswer(null)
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
    const connection = (async () => {
      const client = await Client(this.terminalId, this.type, this.port, this.sessionEndpoint)
      try {
        if (this.connection !== connection) return
        const connected = await client.connect(deepCopy({
          ...tab,
          readyTimeout: config.sshReadyTimeout,
          terminalId: this.terminalId,
          keepaliveInterval: config.keepaliveInterval,
          proxy: getProxy(tab, config),
          ...sessionOptions
        }), { returnAccount: true })
        if (this.connection !== connection) return
        if (connected) {
          client.account = connected.username
          this.canPage = connected.listPage
          client.canOpenFile = connected.canOpenFile
          this.sftp = client
          this.remoteEditors = createRemoteEditors(client)
          // Older servers acknowledge with "ok". Keep their history in this
          // pane until a server can identify the authenticated account.
          this.histories.remote = createLocationHistory(historyKey(typeMap.remote, tab, connected.username), maxSftpHistory)
        }
        this.props.editTab(tab.id, { sftpCreated: !!connected })
        return this.sftp
      } finally {
        if (this.sftp !== client) client.destroy()
      }
    })()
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

  bufferedLinks = new WeakMap()

  resolveLinks = async (files, path, client, move) => {
    // Prefetch may advance the cursor, but a new selection or listing
    // invalidates the move by identity.
    const resume = (batch) => {
      const pending = this.pendingMove
      if (!pending || (pending !== move && !batch?.has(pending.waitFor))) return
      this.pendingMove = null
      this.moveSelection(typeMap.remote, pending.step)
    }
    const symbols = files.filter(file => file.isSymbol)
    if (!symbols.length) return resume()
    // In server order, only the destination's own stat can affect the
    // move. In sorted views a link may turn out to be a directory.
    if (this.state.remoteServerOrder) resume()
    let links = new Map()
    const flush = () => {
      if (!links.size || this.disposed || this.sftp !== client) return
      const batch = links
      for (const file of batch.keys()) this.bufferedLinks.delete(file)
      links = new Map()
      this.applyLinks(path, batch, () => resume(batch))
    }
    await Promise.all(symbols.map(async file => {
      try {
        const target = await getRemoteFileInfo(client, resolve(path, file.name))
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

  applyLinks = (path, links, done) => {
    // Other pages can arrive while stat is pending. Only replace the exact
    // entries from this batch, never a later listing of the same path.
    this.setState(state => {
      if (state.remotePath !== path) return null
      const remote = state.remote.map(f => links.has(f) ? links.get(f) : f).filter(Boolean)
      const update = { remote, remoteFileTree: this.buildTree(remote, typeMap.remote, path) }
      if (state.selectedType === typeMap.remote && remote.length < state.remote.length) {
        const selectedFiles = new Set([...state.selectedFiles].filter(id => update.remoteFileTree.has(id)))
        if (selectedFiles.size !== state.selectedFiles.size) {
          update.selectedFiles = selectedFiles
          if (!selectedFiles.has(state.lastClickedFile?.id)) {
            update.lastClickedFile = update.remoteFileTree.get(selectedFiles.values().next().value) || { type: typeMap.remote }
          }
        }
      }
      return update
    }, done)
  }

  getLocalHome = () => {
    return this.props.tab.startDirectoryLocal ||
    this.props.config.startDirectoryLocal ||
    window.pre.homeOrTmp
  }

  // The whole directory in one round trip when the backend supports it
  // (`readdir` + per-entry `lstat` together). Falls back to the old "two calls
  // per entry" path against an older server (electerm-web can serve a frontend
  // that is newer than its backend).
  getLocalList = async (localPath) => {
    if (window.fs.readdirStatAsync) {
      const list = await window.fs.readdirStatAsync(localPath)
      return list.map(d =>
        getLocalFileInfoFromStat(resolve(localPath, d.name), d)
      )
    }
    const names = await window.fs.readdirAsync(localPath)
    const results = await Promise.all(
      names.map(name => {
        const p = resolve(localPath, name)
        return getLocalFileInfo(p).catch(console.log)
      })
    )
    return results.filter(Boolean)
  }

  localList = (returnList, path) => this.listDirectory(typeMap.local, { returnList, path })
  remoteList = (returnList, path) => this.listDirectory(typeMap.remote, { returnList, path })
  remoteListDebounce = debounce(this.remoteList, 1000)
  localListDebounce = debounce(this.localList, 1000)

  navigate = (type, path, item) => this.listDirectory(type, { path, item, activate: true })

  retryRemote = () => this.listDirectory(typeMap.remote, {
    path: this.state.remotePath,
    retry: this.state.remotePageError
  })

  listDirectory = async (type, { path, home, item, returnList, activate, retry }) => {
    if (this.pendingInit) return
    const remote = type === typeMap.remote
    if (remote ? window.et.openFileSocket && !this.sessionEndpoint : !window.fs) return
    const current = this.state[type + 'Path']
    const request = { path: home ? undefined : path || this.requests[type]?.path || current, item, activate }
    if (!returnList) {
      this.requests[type] = request
      this.setState({ [type + 'Loading']: true })
    }
    try {
      let client
      if (remote) {
        client = await this.connectRemote()
        if (!client) return
        if (!returnList && this.requests[type] !== request) return
        request.path = normalizeRemotePath(request.path || this.props.tab.startDirectory || await this.getPwd(client))
      } else {
        request.path ||= (!home && this.getCwdLocal()) || this.getLocalHome()
      }
      if (!returnList && this.requests[type] !== request) return
      let files
      let cursor = null
      if (remote && this.canPage && !returnList) {
        // Keep the current rows mounted until a refresh can fill the same
        // viewport. Retry also goes beyond the point where reading failed.
        const end = current === request.path ? this.remoteTable.current?.visibleEnd() || 0 : 0
        const expand = !!(retry?.expand || (end && !this.state.remoteServerOrder))
        const previous = expand ? Infinity : retry ? this.state.remote.length : -1
        let visible = 0
        let anchorSelection
        let anchors
        files = []
        do {
          const page = await this.runRemote('listPage', request.path, cursor, expand)
          if (this.disposed || this.requests[type] !== request) return
          // A refresh may start with the viewport above a pending
          // keyboard move. Keep its selection mounted until the fresh
          // listing contains the original rows, or the move is cancelled.
          const pending = current === request.path && !item &&
            (retry ? this.state.remotePageError?.move : this.pendingMove)
          const selection = pending?.selection === this.state.selectedFiles ? pending.selection : undefined
          if (selection !== anchorSelection) {
            anchorSelection = selection
            anchors = selection && new Set(this.getSelectedFiles().map(file => file.name))
            if (anchors) {
              for (const file of files) anchors.delete(file.name)
            }
          }
          for (const file of this.remoteFiles(page.items, request.path)) {
            files.push(file)
            anchors?.delete(file.name)
            if (this.state.remoteShowHiddenFile || !file.name.startsWith('.')) visible++
          }
          cursor = page.cursor
        } while (cursor && (files.length <= previous || visible < end || anchors?.size))
        // The file socket processes this before any subsequent reads.
        client.acceptDirectory(cursor).catch(window.store.onError)
      } else if (remote) {
        const items = returnList ? await client.list(request.path) : await this.runRemote('list', request.path)
        files = this.remoteFiles(items, request.path)
      } else {
        files = await this.getLocalList(request.path)
      }
      if (returnList) return files
      if (this.disposed || this.requests[type] !== request) return

      // A transfer can refresh this directory during a long read. Carry
      // active whole-directory actions over to the replacement cursor.
      const sameDirectory = remote && current === request.path && !item
      // Read the current retry action. A filter edit cancels it even if
      // the user restores the original text while the request is running.
      const action = retry ? this.state.remotePageError : this.reading
      const interrupted = sameDirectory ? action : null
      const move = sameDirectory && (retry ? action?.move : this.pendingMove)
      const navigate = !retry && !!(path || home)
      const sameFilter = !navigate || !this.state.remoteKeyword
      const resumeSelect = interrupted?.select === this.state.selectedFiles && sameFilter
      const resumeMove = move?.selection === this.state.selectedFiles && sameFilter
      if (remote) {
        this.pendingMove = null
        this.reading = null
      }
      this.showDirectory(type, request.path, files, {
        navigate,
        activate,
        item,
        cursor,
        keepOrder: current === request.path && !retry?.expand && this.state.remoteServerOrder && !this.state.remoteKeyword
      }, () => {
        if (remote && this.type !== 'ftp') {
          if (resumeMove && (this.state.selectedFiles.size || !move.selection.size)) {
            this.pendingMove = { selection: this.state.selectedFiles, step: move.step }
          }
          this.resolveLinks(files, request.path, client, this.pendingMove)
        }
        if (resumeSelect) this.selectAll(type)
        else if (interrupted?.expand && cursor) this.loadRemotePage({ expand: true })
      })
    } catch (error) {
      if (returnList) throw error
      if (!this.disposed && this.requests[type] === request) {
        request.path = current
        this.setState({ [type + 'PathTemp']: current })
        if (!error.sudoCancelled) window.store.onError(error)
        if (remote && request.refreshOnFailure) this.remoteList()
      }
    } finally {
      if (!returnList && !this.disposed && this.requests[type] === request) {
        this.setState({ [type + 'Loading']: false })
      }
    }
  }

  showDirectory = (type, path, files, { navigate, activate, item: requestedItem, cursor, keepOrder }, callback) => {
    const pathKey = type + 'Path'
    const current = this.state[pathKey]
    const changed = current !== path
    const history = this.histories[type].read()
    const visit = history.find(entry => entry.path === path)
    const item = requestedItem ?? visit?.item
    const update = {
      [type]: files,
      [type + 'FileTree']: this.buildTree(files, type, path),
      [pathKey]: path,
      inited: true,
      onEditFile: false
    }
    if (type === typeMap.remote) {
      // Preserve a user-requested global sort on refresh or retry. A new
      // directory starts in server order so it can be browsed immediately.
      const remoteExplicitSort = !changed && this.state.remoteExplicitSort
      Object.assign(update, {
        remoteCursor: cursor,
        remoteExplicitSort,
        remoteRestore: null,
        remoteServerOrder: !!(cursor || keepOrder) && !remoteExplicitSort,
        remoteReading: false,
        remotePageError: false
      })
    }
    if (changed || navigate) {
      update[pathKey + 'Temp'] = path
      update[type + 'Keyword'] = ''
    }
    const visible = this.getFileList(type, files, update[type + 'Keyword'], update.remoteServerOrder)
    const replace = !!((current && changed) || requestedItem)
    const missingItem = item && !files.some(file => file.name === item)
    const restore = new Set()
    let names
    let reveal = replace
    // A local history request can finish after its pane was hidden.
    if (replace && !(type === typeMap.local && this.remoteOnly)) {
      const ownsSelection = this.state.selectedType === type
      const file = (activate || ownsSelection) && visible.find(file => file.name === item)
      if (cursor && missingItem && (activate || ownsSelection)) restore.add(item)
      // A requested history item can be several pages away. Route shortcuts
      // to this pane immediately while its selection is being restored.
      if (file || ownsSelection || restore.size) {
        update.selectedFiles = new Set(file ? [file.id] : [])
        update.selectedType = type
        update.lastClickedFile = file || { type }
      }
      update[type + 'Reveal'] = file
    } else if (this.state.selectedType === type) {
      // Listings get fresh IDs on refresh. Keep only surviving selections.
      const pending = this.state.remoteRestore
      const recovering = type === typeMap.remote && pending?.selection === this.state.selectedFiles
      reveal = recovering && pending.reveal
      names = recovering
        ? pending.names
        : new Set(this.getSelectedFiles().map(f => f.name))
      const selected = visible.filter(file => names.has(file.name))
      if (cursor) {
        for (const name of names) restore.add(name)
        for (const file of files) restore.delete(file.name)
      }
      update.selectedFiles = new Set(selected.map(file => file.id))
      const anchor = recovering ? item : this.state.lastClickedFile?.name
      update.lastClickedFile = selected.find(f => f.name === anchor) || selected[0] || { type }
      if (reveal && !restore.size && selected.length) update.remoteReveal = update.lastClickedFile
    }
    if (restore.size) {
      // Keep the full set of names for retry, but expose no actionable
      // subset until the remaining names are found or we reach EOF.
      update.selectedFiles = new Set()
      update.lastClickedFile = { type }
      // Explicit history navigation reveals the target. Ordinary refreshes
      // restore selection without scrolling away from the current viewport.
      update.remoteRestore = { selection: update.selectedFiles, names: names || new Set(restore), reveal }
    }
    if ((changed && (current || !visit)) || (missingItem && !cursor)) {
      this.histories[type].remember(path, missingItem && !cursor ? undefined : item)
    }
    this.setState(update, () => {
      callback()
      if (!cursor) return
      if (this.state.remoteKeyword || this.state.remoteExplicitSort || restore.size) {
        this.loadRemotePage({
          restore, item, selection: this.state.selectedFiles
        })
      }
    })
  }

  onChange = (e, prop) => this.setState({ [prop]: e.target.value })

  handleReloadRemoteSftp = async () => {
    this.closeRemote()
    this.setState({
      remoteLoading: true,
      remoteCursor: null,
      remoteServerOrder: false,
      remote: [],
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
      if (!files || !files.length) return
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
  }

  parsePath = async (type, pth) => {
    const reg = /^%([^%]+)%/
    if (!reg.test(pth)) {
      return pth
    }
    const m = pth.match(reg)
    if (!m || !m[1]) {
      return pth
    }
    const envName = m[1]
    const envPath = await window.pre.runGlobalAsync('getEnv', envName)
    if (envPath) {
      return pth.replace(reg, envPath)
    }
    return pth
  }

  onGoto = async (type, e) => {
    e && e.preventDefault()
    if (type === typeMap.remote && !this.sftp) {
      return this.initData()
    }
    const n = `${type}Path`
    const nt = n + 'Temp'
    let np = await this.parsePath(type, this.state[nt])
    if (type === typeMap.remote) {
      np = normalizeRemotePath(np)
    } else if (np.length > 1 && np.endsWith('/')) {
      // Strip trailing slash except for root path and Windows drive roots
      if (!/^[a-zA-Z]:\/$/.test(np)) {
        np = np.replace(/\/+$/, '')
      }
    }
    if (!isValidPath(np)) {
      return notification.warning({
        message: 'path not valid'
      })
    }
    return this.navigate(type, np)
  }

  goParent = (type) => {
    const path = this.state[type + 'Path']
    if (path) {
      const parent = resolve(path, '..')
      if (parent !== path) this.navigate(type, parent)
    }
  }

  openRemoteEditor = (file, download) => {
    const { host, username, port, srcId } = this.props.tab
    if (!this.sftp) return
    this.setState({
      editorRequest: {
        download,
        listBounds: document.getElementById('id-' + this.state.id)?.querySelector('.sftp-remote-section')?.getBoundingClientRect(),
        key: generate(),
        name: file.name,
        path: resolve(file.path, file.name),
        mode: file.mode,
        client: this.sftp,
        destination: { host, username: this.sftp.account || username, port, srcId }
      }
    })
  }

  getFileProps = (file, type) => {
    return {
      ...this.props,
      file,
      type,
      // A pending reorder can unmount the row and discard its rename draft.
      renameDisabled: type === typeMap.remote && this.state.remoteReading && this.needsFullListing(this.reading),
      ...pick(this, [
        'sftp',
        'remoteEditors',
        'openRemoteEditor',
        'runRemote',
        'modifier',
        'localList',
        'remoteList',
        'localDel',
        'remoteDel',
        'refreshAfterRemoval',
        'delFiles',
        'navigate',
        'selectAll',
        'getFileList',
        'onGoto',
        'addTransferList',
        'getSelectedFiles',
        'getFileItemById'
      ]),
      ...pick(this.state, [
        'id',
        'localPath',
        'remotePath',
        'localFileTree',
        'remoteFileTree',
        'localOrder',
        'remoteOrder',
        'sortData',
        typeMap.local,
        typeMap.remote,
        'lastClickedFile',
        'lastMataKey',
        'targetTransferType',
        'selectedFiles',
        'selectedType',
        'localGidTree',
        'remoteUidTree',
        'localUidTree',
        'remoteGidTree'
      ])
    }
  }

  renderEmptyFile = (type, extra = {}) => {
    const uniqueId = this.getPathUid(type, 'empty')
    const item = {
      type,
      name: '',
      isDirectory: true,
      id: uniqueId,
      isEmpty: true
    }
    const allProps = {
      ...this.getFileProps(item, type),
      ...extra,
      cls: 'virtual-file-unit',
      key: 'empty' + type,
      isEmpty: true,
      draggable: false,
      ref: ref => {
        this[type + 'Dom'] = ref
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

  getPathUid = (type, type1, currentPath = this.state[type + 'Path']) => {
    const parentPath = resolve(currentPath, '..')
    const { id } = this.props.tab
    return `${type1}-${parentPath}-${id}-${type}`
  }

  renderParentItem = (type, currentPath = this.state[type + 'Path']) => {
    // The path can be momentarily unknown (e.g. the remote home while the sftp
    // client is still connecting). Show no parent item rather than throwing.
    if (typeof currentPath !== 'string') {
      return null
    }
    const parentPath = resolve(currentPath, '..')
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

  renderSftpPanelTitle (type, username, host) {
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
    return (
      <div className='sftp-panel-title pd1t pd1b pd1x'>
        {e('local')}
      </div>
    )
  }

  renderSection (type, style, width) {
    const {
      id
    } = this.state
    const arr = this.getFileList(type)
    const loading = this.state[`${type}Loading`]
    const { host, username } = this.props.tab
    // A short grid cell can be smaller than the controls alone. Let the
    // whole section scroll so the file list is still reachable.
    const scrollSection = !this.props.isFtp && style.height < minSftpHeight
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
      path: this.state[type + 'Path'],
      keyword: this.state[type + 'Keyword'],
      showHidden: this.state[type + 'ShowHiddenFile'],
      reveal: this.state.selectedFiles.has(this.state[type + 'Reveal']?.id) ? this.state[type + 'Reveal'] : undefined,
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
        className={`sftp-section sftp-${type}-section tw-${type}`}
        style={scrollSection ? { ...style, overflowY: 'auto', overflowX: 'hidden' } : style}
        key={type}
        onMouseEnter={() => this.onMouseEnterSection(type)}
      >
        <Spin spinning={loading}>
          <div className='pd1 sftp-panel'>
            {
              this.renderSftpPanelTitle(type, username, host)
            }
            <AddressBar
              {...addrProps}
            />
            <KeywordBar
              keyword={this.state[`${type}Keyword`]}
              type={type}
              updateKeyword={this.updateKeyword}
            />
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
    const { height, activeTabId, tab } = this.props
    const { editorRequest } = this.state
    const all = {
      className: 'sftp-wrap overhide relative',
      id: `id-${id}`,
      style: { height }
    }
    return (
      <div
        {...all}
      >
        {this.renderSections()}
        {this.state.sudoPrompt && activeTabId === tab.id && (
          <Suspense fallback={null}>
            <SudoUpload key={this.state.sudoPrompt.key} prompt={this.state.sudoPrompt} onAnswer={this.state.sudoPrompt.handleAnswer} />
          </Suspense>
        )}
        {editorRequest && (
          <Suspense fallback={null}>
            <RemoteEditor
              request={editorRequest} client={this.sftp}
              visible={activeTabId === tab.id}
              refresh={this.remoteList}
              onClose={() => this.setState({ editorRequest: null })}
            />
          </Suspense>
        )}
      </div>
    )
  }
}
