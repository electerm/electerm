import { remoteFiles } from './directory-loader.ts'
import type { RemotePage } from './directory-state'
import type { SftpOperations } from '../../types/sftp'
import type { PageTask, PaneState, SelectionMove } from '../../types/sftp-pane'
import type { DirectoryFile } from '../../types/sftp-view'

interface PagePane<Client> {
  state: PaneState
  sftp?: Client | null
  pendingMove?: SelectionMove | null
  setState(update: Pick<PaneState, 'remoteReading' | 'remotePageError'>, callback?: () => void): void
  showRemotePage(page: RemotePage, client: Client): void
  retryRemote(): void
}

interface Replacement {
  sameDirectory: boolean
  navigate: boolean
  retry?: PaneState['remotePageError']
}

// A cursor can have one reader. Scroll, search and keyboard actions can
// upgrade that read while a response is in flight.
export function createRemotePages<Client extends Pick<SftpOperations, 'listPage'>> (
  pane: PagePane<Client>, onError: (error: unknown) => void
) {
  let reading: PageTask | null = null

  function cancel () {
    reading = null
    pane.pendingMove = null
  }

  // A transfer can refresh the listing during a read. Carry over only the
  // actions that still own the selection when the new listing arrives.
  function replace ({ sameDirectory, navigate, retry }: Replacement) {
    const { remotePageError, remoteKeyword, selectedFiles } = pane.state
    const action = retry ? remotePageError || undefined : reading
    const move = retry ? action?.move : pane.pendingMove
    cancel()
    if (!sameDirectory) return
    const sameFilter = !navigate || !remoteKeyword
    return {
      expand: action?.expand,
      select: sameFilter && action?.select === selectedFiles,
      move: sameFilter && move?.selection === selectedFiles ? move : null
    }
  }

  function viewChanged (previous: PaneState) {
    const state = pane.state
    const filterChanged = state.remoteKeyword !== previous.remoteKeyword ||
      state.remoteShowHiddenFile !== previous.remoteShowHiddenFile
    if (filterChanged || state.selectedFiles !== previous.selectedFiles) {
      pane.pendingMove = null
      if (reading) reading.move = null
    }
    if (filterChanged) {
      if (reading) reading.select = undefined
      const failed = state.remotePageError
      if (failed && (failed.select || failed.move)) {
        pane.setState({ remotePageError: { expand: failed.expand } })
      }
    }
    if (state.remoteCursor && (
      (state.remoteKeyword && state.remoteKeyword !== previous.remoteKeyword) ||
      state['sortProp.remote'] !== previous['sortProp.remote'] ||
      state['sortDirection.remote'] !== previous['sortDirection.remote']
    )) load()
  }

  function interrupt (task: PageTask, restart = false) {
    reading = null
    if (task.move === pane.pendingMove) pane.pendingMove = null
    const remotePageError = { expand: task.expand, select: task.select, move: task.move }
    pane.setState({ remoteReading: false, remotePageError }, () => {
      // A transfer can reclaim an idle cursor. Reuse retry's viewport and
      // selection restoration unless already navigating.
      if (restart && !pane.state.remoteLoading && pane.state.remotePageError === remotePageError) pane.retryRemote()
    })
  }

  const selecting = () => reading?.select === pane.state.selectedFiles
  const needsAll = () => !!(reading?.expand || selecting() || pane.state.remoteKeyword || pane.state.remoteExplicitSort)

  async function load (options: PageTask = {}) {
    const { remoteCursor, remotePath, remotePageError } = pane.state
    const client = pane.sftp
    if (!remoteCursor || remotePageError || !client) return
    if (reading) {
      Object.assign(reading, options)
      return
    }
    const task = { ...options }
    reading = task
    pane.setState({ remoteReading: true })
    const added: DirectoryFile[] = []
    let hasVisibleEntry = false
    let cursor: string | null = remoteCursor
    // Up from the first row needs EOF but must preserve server order.
    const wrap = () => task.move?.step === -1 && task.move.selection === pane.state.selectedFiles
    try {
      do {
        const page = await client.listPage(remotePath, cursor, needsAll() || wrap())
        if (reading !== task) return
        if (page.restart) return interrupt(task, true)
        for (const file of remoteFiles(page.items, remotePath)) {
          added.push(file)
          if (!file.name.startsWith('.')) hasVisibleEntry = true
          task.restore?.delete(file.name)
        }
        cursor = page.cursor
        // Buffer hidden pages. Recheck filters and selection after each
        // response so clearing a search can stop a bulk read early.
      } while (cursor && (needsAll() || wrap() ||
        (!hasVisibleEntry && !pane.state.remoteShowHiddenFile) ||
        (task.restore?.size && task.selection === pane.state.selectedFiles)))
    } catch (error) {
      if (reading !== task) return
      interrupt(task)
      onError(error)
      return
    }
    const serverOrder = !needsAll()
    reading = null
    pane.showRemotePage({ remoteCursor, added, remotePath, cursor, serverOrder, task }, client)
  }

  return { load, cancel, replace, viewChanged, selecting, needsAll }
}
