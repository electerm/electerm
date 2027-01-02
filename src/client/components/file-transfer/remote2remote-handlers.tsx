import { Component } from 'react'
import { joinPosixEntry } from '../../common/resolve'
import safeJoin from '../../common/safe-join'
import { refsStatic } from '../common/ref'
import Remote2RemoteHandler from './remote2remote-handler.ts'
import type { DataId } from '../../common/bookmark-types'
import type { FileTransfer } from '../../models/transfer'
import type { StoreTab } from '../../store/init-state'
import type { PaneFile } from '../../types/sftp-view'

const handlerRefId = 'remote2remote-handlers'

type Source = PaneFile & { tabId: DataId }
interface Target {
  sourceRoute?: string
  targetRoute?: string
  targetPathBase: string
  targetTab: Pick<StoreTab, 'id' | 'host' | 'title' | 'type'>
}

export default class Remote2RemoteHandlers extends Component {
  handlers = new Map<DataId, Remote2RemoteHandler>()

  componentDidMount () {
    refsStatic.add(handlerRefId, this)
  }

  componentWillUnmount () {
    refsStatic.remove(handlerRefId)
    this.handlers.forEach(handler => {
      handler.stop()
    })
    this.handlers.clear()
  }

  createHandler = ({ fromFile, targetPathBase, targetTab, sourceRoute, targetRoute }: Target & { fromFile: Source }) => {
    const handler = new Remote2RemoteHandler({
      fromFile,
      sourceRoute,
      targetRoute,
      // `fromFile.name` comes straight off the source server's READDIR, so it
      // is attacker-controlled. It is written to the target host as the victim
      // below, so it must not be able to leave `targetPathBase`.
      toPath: safeJoin(targetPathBase, fromFile.name, joinPosixEntry),
      sourceHost: fromFile.host,
      sourceTabId: fromFile.tabId,
      title: fromFile.title,
      tabType: fromFile.tabType,
      targetHost: targetTab.host,
      targetTabId: targetTab.id,
      targetTitle: targetTab.title || targetTab.host,
      targetTabType: targetTab.type,
      onDone: id => this.handlers.delete(id)
    })
    this.handlers.set(handler.id, handler)
    handler.start()
  }

  onStepEnd = (transfer: FileTransfer, success: boolean) => {
    if (transfer.remote2remoteId) this.handlers.get(transfer.remote2remoteId)?.onStepEnd(transfer.id, success)
  }

  onRemote2RemoteDrop = ({ fromFiles, ...target }: Target & { fromFiles: readonly Source[] }) => {
    for (const fromFile of fromFiles) {
      this.createHandler({ fromFile, ...target })
    }
  }

  render () {
    return null
  }
}
