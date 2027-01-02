import type { Overlay, Without } from './overlay'
import deepCopy from 'json-deep-copy'
import type { DataId, Identified } from '../common/bookmark-types'
import type { FileAction, fileOperationsMap, typeMap } from '../common/constants/transfer'

export type TransferTab = 'transfer' | 'history'
export type Side = keyof typeof typeMap

interface TransferPanes {
  tabId?: DataId | null
  localTabId?: DataId | null
  targetTabId?: DataId | null
}

export interface TransferFile {
  id?: DataId
  type?: Side
  path?: string
  name?: string
  size?: number
  mode?: number | string
  modifyTime?: number | null
  rawModifyTime?: string
  isDirectory?: boolean
  isSymbolicLink?: boolean
  host?: string
  tabType?: string
  tabId?: DataId
  title?: string
}

// The conflict dialog fans out skipAll as one skip decision per row.
export type TransferDecision = Exclude<FileAction, 'skipAll'>

export interface FileTransfer extends Identified, TransferPanes {
  fileRoute?: string
  tabId: DataId
  host?: string
  title?: string
  tabType?: string
  typeFrom: Side
  typeTo: Side
  fromPath: string
  toPath: string
  fromPathReal?: string
  toPathReal?: string
  fromFile?: TransferFile
  toFile?: TransferFile
  operation?: keyof typeof fileOperationsMap | ''
  resolvePolicy?: TransferDecision
  transferBatch?: DataId
  remote2remoteStep?: 1 | 2
  remote2remoteId?: DataId
  originalId?: DataId
  next?: Identified | null
  inited?: boolean
  pausing?: boolean
  error?: string
  status?: 'active' | 'exception'
  startTime?: number
  speed?: string
  transferred?: number
  passedTime?: string
  // Folder progress has no total or ETA until all entries have been scanned.
  totalBytes?: number | null
  percent?: number | null
  leftTime?: string | null
  leftTimeInt?: number | null
}

export interface TransferHistory extends FileTransfer {
  finishTime: number
  size?: number
}

interface Completed {
  startTime: number
  size: number
  speed: string
}

interface Failed {
  error: string
}

type Finished<T> = Without<T, 'finishTime'> & { finishTime: number }
type FailureEntry<T, Reason> = Without<Finished<T>, 'error'> & { error: Reason }
type SuccessEntry<T, Result> = Without<Overlay<Finished<T>, Result>, 'next'> & { next: null }

// Presence of the error key selects the failure path. An optional error
// means both outcomes are possible, even if statistics are supplied.
type HistoryEntry<T, Result> = Result extends { error: infer Reason }
  ? FailureEntry<T, Reason>
  : SuccessEntry<T, Result> | ('error' extends keyof Result ? FailureEntry<T, Result['error']> : never)

// A queued transfer may depend on three panes, including an intermediate
// local pane or the target of a staged remote-to-remote copy.
export function transferTabs<T extends object> (item: T & TransferPanes) {
  return [item.tabId, item.localTabId, item.targetTabId].filter(Boolean) as DataId[]
}

export function transferBatchPrefix (batch: DataId = '') {
  return `tr-${batch}-`
}

export function transferRefId<T extends Identified> ({ transferBatch, id }: T & { transferBatch?: DataId }) {
  return transferBatchPrefix(transferBatch) + id
}

// History outlives the mutable queue item. A successful transfer has no
// pending next step. Preserve the original job details on failure.
export function transferHistoryEntry<T extends object, Result extends Completed | Failed> (
  item: T,
  finishTime: number,
  result: Result
): HistoryEntry<T, Result> {
  const entry: { finishTime?: number, error?: string, fileRoute?: string } = deepCopy(item)
  delete entry.fileRoute
  entry.finishTime = finishTime
  if ('error' in result) {
    entry.error = result.error
  } else {
    Object.assign(entry, result, { next: null })
  }
  return entry as HistoryEntry<T, Result>
}
