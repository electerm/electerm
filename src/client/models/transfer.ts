import type { Overlay, Without } from './overlay'
import deepCopy from 'json-deep-copy'
import type { DataId, Identified } from '../common/bookmark-types'

interface TransferPanes {
  tabId?: DataId | null
  localTabId?: DataId | null
  targetTabId?: DataId | null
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
  const entry: { finishTime?: number, error?: string } = deepCopy(item)
  entry.finishTime = finishTime
  if ('error' in result) {
    entry.error = result.error
  } else {
    Object.assign(entry, result, { next: null })
  }
  return entry as HistoryEntry<T, Result>
}
