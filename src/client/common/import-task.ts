/**
 * Shared chunked import task runner (no UI).
 *
 * Runs large data imports (bookmarks, quick commands, all-data) in small
 * batches, yielding to the UI between batches and pausing db watchers while
 * running, so a big import can not freeze or crash the app. Progress is
 * reported through the ImportProgress modal mounted in main.jsx (driven via
 * refsStatic) and through the onProgress callback.
 */

import { action } from '@electerm/manate'
import { refsStatic } from '../components/common/ref'
import type { DbName } from './db-names'

interface BatchStep<T> {
  label?: string
  items: readonly T[]
  process: (chunk: T[], step: BatchStep<T>) => void
  weight?: never
  run?: never
}

interface RunStep {
  label?: string
  weight?: number
  run: (step: RunStep) => unknown
  items?: never
  process?: never
}

export interface ImportTaskResult {
  cancelled: boolean
  error: unknown
}

export interface ImportTaskOptions<T extends readonly unknown[]> {
  title?: string
  // Each batch has its own item type, e.g. bookmarks followed by groups.
  steps?: { readonly [I in keyof T]: BatchStep<T[I]> | RunStep }
  batch?: number
  /** Idle time in ms after each batch paints. */
  batchIdle?: number
  cancelable?: boolean
  useModal?: boolean
  modalMinTotal?: number
  stopWatchers?: readonly DbName[]
  /** Persist the complete import before restarting watchers. */
  onCommit?: () => unknown
  /** Restore the store to match the watcher snapshots before restart. */
  onAbort?: (result: ImportTaskResult) => unknown
  onProgress?: (current: number, total: number) => void
}

export interface ImportProgress {
  title: string
  status: 'running' | 'done' | 'error'
  current: number
  total: number
  cancelable: boolean
  label?: string
  error?: unknown
}

export interface ImportProgressModal {
  show(state: ImportProgress): void
  hide(): void
}

export const importProgressRefKey = 'import-progress'

function yieldToUI (idleMs = 0) {
  // rAF fires *before* paint; pairing it with setTimeout(0) - a macrotask
  // that runs *after* paint - guarantees the browser actually paints
  // between batches instead of coalescing them into one long frame.
  // idleMs adds a real idle gap after paint so input events, hover and
  // the mouse cursor get a chance to be handled between batches
  return new Promise<void>(resolve => {
    const finish = () => {
      if (idleMs > 0) {
        setTimeout(resolve, idleMs)
      } else {
        resolve()
      }
    }
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(finish, 0))
      return
    }
    setTimeout(finish, 0)
  })
}

let controller: { cancelled: boolean, cancelable: boolean } | null = null

export function cancelImportTask () {
  if (controller?.cancelable) {
    controller.cancelled = true
  }
}

/** Run an import task in UI-friendly batches with a progress modal. */
export async function runImportTask<T extends readonly unknown[]> (options: ImportTaskOptions<T>): Promise<ImportTaskResult> {
  const {
    title = '',
    steps = [],
    batch = 100,
    batchIdle = 16,
    cancelable = true,
    useModal = true,
    modalMinTotal = 200,
    stopWatchers = [],
    onCommit,
    onAbort,
    onProgress
  } = options
  if (controller) {
    console.warn('Another import task is already running')
    return { cancelled: false, error: new Error('Another import task is already running') }
  }
  const total = steps.reduce((p, s) => {
    return p + (Array.isArray(s.items) ? s.items.length : (s.weight || 1))
  }, 0) + stopWatchers.length
  const showModal = useModal && total >= modalMinTotal
  const modal: ImportProgressModal | undefined = refsStatic.get(importProgressRefKey)
  controller = { cancelled: false, cancelable }
  let done = 0
  const update = (ext: { label?: string, cancelable?: boolean }) => {
    if (onProgress) {
      onProgress(done, total)
    }
    if (!showModal || !modal) {
      return
    }
    modal.show({
      title,
      status: 'running',
      current: done,
      total,
      label: '',
      cancelable,
      ...ext
    })
  }
  update({})
  for (const name of stopWatchers) {
    window[`watch${name}`]?.stop()
  }
  let error: unknown = null
  const restarted = new Set<DbName>()
  try {
    for (const step of steps) {
      if (controller.cancelled) {
        break
      }
      const { label, items, process, run } = step
      if (Array.isArray(items) && typeof process === 'function') {
        for (let i = 0; i < items.length; i += batch) {
          if (controller.cancelled) {
            break
          }
          // paint the last batch, then leave a real idle gap so the UI
          // can handle input/cursor events before the next batch
          await yieldToUI(batchIdle)
          if (controller.cancelled) break
          const chunk: unknown[] = items.slice(i, i + batch)
          action(() => process(chunk, step))()
          done += chunk.length
          update({ label })
        }
      } else if (typeof run === 'function') {
        await yieldToUI()
        if (controller.cancelled) break
        await run(step)
        done += step.weight || 1
        update({ label })
      }
    }
  } catch (err) {
    error = err
  }

  // A watcher that was stopped cannot observe store changes, so its snapshot
  // is only a faithful description of the db while the task ran to completion.
  // After a cancel or a throw the store can hold a partial result while the
  // snapshot still describes the pre-task table; the restart below would then
  // diff "snapshot \ store" and delete every record the task never touched.
  // Let the caller reconcile the store with the snapshot first.
  // Once the main process accepts the snapshot, cancellation is too late.
  controller.cancelable = false
  if (!controller.cancelled && !error && onCommit) {
    try {
      update({ cancelable: false })
      await onCommit()
    } catch (err) {
      error = err
    }
  }
  const aborted = controller.cancelled || !!error
  if (aborted && typeof onAbort === 'function') {
    try {
      await onAbort({ cancelled: controller.cancelled, error })
    } catch (abortErr) {
      // the abort hook is best effort - a failure there must not stop the
      // watchers from coming back up
      error = error || abortErr
    }
  }

  try {
    // restart watchers one per frame - each start() synchronously diffs
    // + deep-copies its collection and writes to db, so restarting all at
    // once would freeze the UI right when the import "finishes"
    for (const name of stopWatchers) {
      await yieldToUI(batchIdle)
      // after an abort the store was just put back to its pre-task state;
      // make that the watcher's baseline so the restart is a no-op instead of
      // a mass deletion. reseed() is a no-op for watchers that do not have it.
      const watcher = window[`watch${name}`]
      if (aborted) watcher?.reseed?.()
      watcher?.start()
      restarted.add(name)
      done += 1
      update({ label: name, cancelable: false })
    }
  } catch (restartErr) {
    // a watcher failing to come back up is reported through the return value,
    // like every other failure here, and must not mask the original error
    error = error || restartErr
  } finally {
    // on error/cancel still make sure everything is restarted
    for (const name of stopWatchers) {
      if (!restarted.has(name)) {
        try {
          window[`watch${name}`]?.start()
        } catch (e) {
          error = error || e
        }
      }
    }
  }
  const { cancelled } = controller
  controller = null
  if (error) {
    if (showModal && modal) {
      modal.show({ title, status: 'error', error, current: done, total, cancelable: false })
    }
  } else if (!cancelled) {
    if (showModal && modal) {
      modal.show({ title, status: 'done', current: total, total, cancelable: false })
      setTimeout(() => {
        modal.hide()
      }, 600)
    }
  } else if (showModal && modal) {
    modal.hide()
  }
  return { cancelled, error }
}
