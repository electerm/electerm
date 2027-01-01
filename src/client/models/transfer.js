import deepCopy from 'json-deep-copy'

// A queued transfer may depend on three panes, including an intermediate
// local pane or the target of a staged remote-to-remote copy.
export function transferTabs (item) {
  return [item.tabId, item.localTabId, item.targetTabId].filter(Boolean)
}

export function transferBatchPrefix (batch = '') {
  return `tr-${batch}-`
}

export function transferRefId ({ transferBatch, id }) {
  return transferBatchPrefix(transferBatch) + id
}

// History outlives the mutable queue item. A successful transfer has no
// pending next step. Preserve the original job details on failure.
export function transferHistoryEntry (item, finishTime, result) {
  const entry = deepCopy(item)
  entry.finishTime = finishTime
  if ('error' in result) {
    entry.error = result.error
  } else {
    Object.assign(entry, result, { next: null })
  }
  return entry
}
