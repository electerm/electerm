/**
 * quick command related functions
 */

import {
  terminalWebType,
  terminalFtpType,
  remoteDesktopTypes,
  settingMap,
  qmSortByFrequencyKey,
  qmGroupByLabelKey,
  qmCollapsedLabelsKey,
  isWin
} from '../common/constants'
import { quickCommandSteps } from '../common/quick-command-steps'
import { runSteps, type AskInput } from '../components/terminal/automation/step-runner'
import { createRecorder } from '../components/terminal/automation/record-steps'
import { createOutputWatch } from '../components/terminal/automation/output-watch'
import { createAskGroup, type PromptDialogOptions } from '../components/terminal/automation/ask-group'
import generate from '../common/uid'
import message from '../components/common/message'
import * as ls from '../common/safe-local-storage'
import { pendingTabMoves, getTerminalRef } from '../components/common/ref'
import { offeredTabs } from './transfer-list'
import templates from '../components/quick-commands/templates'
import { readClipboardAsync } from '../common/clipboard'
import type { DataId } from '../common/bookmark-types'
import type { Terminal } from '@xterm/xterm'
import type { CommandPrompt, QuickCommand, RunningCommand, StoreState, StoreTab } from './init-state'

const e = window.translate

type StoredCommand = StoreState['quickCommands'][number]

interface CommandTerminal {
  props?: { tab: StoreTab }
  resumingMove?: boolean
  socket?: { moving?: boolean } | null
  attachAddon?: {
    socket?: { moving?: boolean, attached?: boolean } | null
    disposed?: boolean
    addDataTap?(tap: (data: string) => void): () => void
    _sendData(data: string): void
  } | null
  term?: Pick<Terminal, 'focus' | 'modes'> | null
  batchInput(cmd: string): void
  runQuickCommand(cmd: string, inputOnly?: boolean): void
}

const terminalRef: (tabId: string) => CommandTerminal | undefined = getTerminalRef

async function parseTemplates (cmd: string) {
  if (!cmd.includes('{{')) return cmd

  // Read the clipboard only when requested and at most once per step.
  const values: Record<string, string> = {}
  for (const template of templates) {
    const placeholder = `{{${template}}}`
    if (!cmd.includes(placeholder)) continue
    let replacement = ''
    if (template === 'clipboard') {
      replacement = String(await readClipboardAsync())
    } else if (template === 'time') {
      replacement = String(Date.now())
    } else if (template === 'date') {
      replacement = new Date().toLocaleDateString()
    }
    values[placeholder] = replacement
  }

  // one pass, so that `{{date}}` in the clipboard text is left as it is, and a
  // function, so that `$$` or `$&` in it is not a pattern
  const placeholders = new RegExp(templates.map(t => `{{${t}}}`).join('|'), 'g')
  return cmd.replace(placeholders, placeholder => values[placeholder])
}

// running quick commands by tab id: a Set of { run, qm, index, total }.
// Kept out of the reactive store, the store only gets a summary.
interface RunEntry extends Pick<RunningCommand, 'index' | 'total' | 'waitFor' | 'asking'> {
  qm: QuickCommand
  run: ReturnType<typeof runSteps>
  visible: boolean
}
const runs = new Map<string, Set<RunEntry>>()
// show a run in the footer and tab only when it lasts longer than this, so
// quick commands that finish at once don't flash the UI
const showRunAfter = 500

function publishRuns (tabId: string) {
  const { store } = window
  const visible = [...(runs.get(tabId) || [])].filter(r => r.visible)
  const next = { ...store.runningQuickCommands }
  if (visible.length) {
    const last = visible[visible.length - 1]
    next[tabId] = {
      name: last.qm.name,
      index: last.index,
      total: last.total,
      waitFor: last.waitFor,
      asking: last.asking,
      count: visible.length
    }
  } else {
    delete next[tabId]
  }
  store.runningQuickCommands = next
}

// the tab being recorded and what was typed in it, one chunk per onData call.
// Kept out of the reactive store, the store only gets the step count.
let recording: { tabId: string, recorder: ReturnType<typeof createRecorder> } | null = null

export function isTerminalMoving (tabId: string, term?: CommandTerminal) {
  if (offeredTabs.has(tabId) || term?.resumingMove || term?.socket?.moving || term?.attachAddon?.socket?.moving) {
    return true
  }
  const tab = term?.props?.tab ?? window.store.tabs?.find(tab => tab.id === tabId)
  return !!tab && pendingTabMoves.has(tab)
}

function blockedByMove (tabId: string, term = terminalRef(tabId)) {
  if (!isTerminalMoving(tabId, term)) return false
  message.warning('Wait for the tab to finish moving before running or recording a command.')
  return true
}

// Check every destination before the first write. Moving tabs can remain
// selected while their transport is suspended or not yet attached.
export function getBatchTerminals (ids: Iterable<string>) {
  const targets = new Map<string, CommandTerminal>()
  for (const id of ids) {
    const term = terminalRef(id)
    if (blockedByMove(id, term)) return
    const addon = term?.attachAddon
    if (!addon || addon.disposed || addon.socket?.attached === false) {
      // Select all includes non-terminal tabs and can outlive a closed tab.
      const tab = window.store.tabs.find(t => t.id === id)
      if (!tab || tab.type === terminalWebType || remoteDesktopTypes.has(tab.type ?? '') ||
          tab.type === terminalFtpType || tab.enableSsh === false) continue
      message.warning('Wait for all selected terminals to connect before running this command.')
      return
    }
    targets.set(id, term)
  }
  return targets.size ? targets : undefined
}

// prompt steps waiting for the user, oldest first. The store only gets what
// the dialog shows, the resolve functions stay here.
interface PendingPrompt extends CommandPrompt {
  resolve(value: string | null): void
  onShared(shared: boolean): void
}
const prompts: PendingPrompt[] = []

function publishPrompts () {
  window.store.qmPrompts = prompts.map(({ resolve, onShared, ...p }) => p)
}

// tabId is set when each terminal gets its own dialog
function openPrompt (
  { step, tabId, shared }: PromptDialogOptions,
  qm: QuickCommand,
  multi: boolean,
  onShared: PendingPrompt['onShared']
) {
  const { tabs } = window.store
  const tabIndex = tabs.findIndex(t => t.id === tabId)
  const id = generate()
  const answer = new Promise<string | null>(resolve => {
    prompts.push({
      id,
      name: qm.name,
      label: step.value,
      hidden: step.hidden,
      multi,
      shared,
      tabTitle: tabIndex < 0 ? '' : `${tabIndex + 1}. ${tabs[tabIndex].title}`,
      resolve,
      onShared
    })
  })
  publishPrompts()
  return {
    answer,
    close: () => removePrompt(id)
  }
}

function removePrompt (id: string) {
  const i = prompts.findIndex(p => p.id === id)
  if (i < 0) {
    return null
  }
  const [prompt] = prompts.splice(i, 1)
  publishPrompts()
  return prompt
}

// Send every step to one tab. The steps are spaced by delays, and the user
// can switch tabs in between.
function runInTab (qm: QuickCommand, tabId: string, askInput: AskInput) {
  const { store } = window
  const getTerm = () => terminalRef(tabId)
  const steps = quickCommandSteps(qm, { isWin })
  // wait steps read the tab's output from the start of the run
  const watch = createOutputWatch()
  const untap = steps.some(s => s.type === 'wait')
    ? getTerm()?.attachAddon?.addDataTap?.(watch.push)
    : null
  const run = runSteps(steps, {
    send: data => {
      watch.mark()
      getTerm()?.attachAddon?._sendData(data)
    },
    watchText: watch.watch,
    askInput,
    isAlive: () => !!getTerm()?.attachAddon,
    resolveText: parseTemplates,
    getKeyOptions: () => ({
      applicationCursor: !!getTerm()?.term?.modes?.applicationCursorKeysMode
    }),
    onStep: (index, step) => {
      entry.index = index
      entry.waitFor = step.type === 'wait' ? step.value : ''
      entry.asking = step.type === 'prompt'
      if (entry.visible) {
        publishRuns(tabId)
      }
    }
  })
  // The runner starts on a microtask, after the entry is registered.
  const entry: RunEntry = { qm, run, index: 0, total: steps.length, visible: false }
  let set = runs.get(tabId)
  if (!set) {
    set = new Set<RunEntry>()
    runs.set(tabId, set)
  }
  set.add(entry)
  const timer = setTimeout(() => {
    entry.visible = true
    publishRuns(tabId)
  }, showRunAfter)
  return run.done.then(result => {
    clearTimeout(timer)
    untap?.()
    set.delete(entry)
    if (!set.size) {
      runs.delete(tabId)
    }
    if (entry.visible) {
      publishRuns(tabId)
    }
    if (result.status === 'error') {
      store.onError(result.error)
    } else if (result.status === 'timeout') {
      const step = steps[result.index]
      message.warning(
        `${e('waitTimedOut')} "${step.value}" (${qm.name})`
      )
    }
    return result
  })
}

export default {
  addQuickCommand (qm: StoredCommand) {
    window.store.addItem(qm, settingMap.quickCommands)
  },

  editQuickCommand (id: DataId, update: Partial<QuickCommand>) {
    window.store.editItem(id, update, settingMap.quickCommands)
  },

  delQuickCommand ({ id }: StoredCommand) {
    window.store.delItem({ id }, settingMap.quickCommands)
  },

  // The UI summary omits runs during their first 500 ms.
  hasQuickCommandActivity (tabId: string) {
    return runs.has(tabId) || recording?.tabId === tabId
  },

  runQuickCommand (cmd: string, inputOnly = false, tabId?: string): false | undefined {
    const tid = tabId || window.store.activeTabId
    if (blockedByMove(tid)) return false
    terminalRef(tid)?.runQuickCommand(cmd, inputOnly)
    return undefined
  },

  // runs the quick command in the given tabs, the active tab by default. An
  // empty list runs nothing: the terminal picker can come back with no tab.
  runQuickCommandItem (id: DataId, tabIds?: readonly string[]) {
    const {
      store
    } = window

    const qm = store.currentQuickCommands.find(
      a => a.id === id
    )
    if (!qm) {
      return
    }
    let ids = [store.activeTabId]
    if (Array.isArray(tabIds)) {
      const targets = getBatchTerminals(tabIds)
      if (!targets) return
      ids = Array.from(targets.keys())
    } else if (blockedByMove(store.activeTabId)) {
      return
    }
    if (ids.includes(store.activeTabId)) {
      terminalRef(store.activeTabId)?.term?.focus()
    }
    // count the run, not the steps: frequency sorting follows how often a
    // quick command is used
    store.editQuickCommand(qm.id, {
      clickCount: ((qm.clickCount || 0) + 1)
    })
    const multi = ids.length > 1
    const group = createAskGroup(options => openPrompt(options, qm, multi, group.setShared))
    return Promise.all(ids.map(tabId => runInTab(
      qm, tabId, (step, index) => group.ask(step, index, tabId)
    )))
  },

  // open the terminal picker for a quick command
  openQmRunInTabs (id: DataId) {
    const { store } = window
    store.filterBatchInputSelectedTabIds()
    store.qmRunInTabsId = id
  },

  editQuickCommandItem (id: DataId) {
    const { store } = window
    store.storeAssign({
      settingTab: settingMap.quickCommands
    })
    // the settings list holds copies; selecting the live store object
    // instead freezes the page
    const qm = store.settingSidebarList.find((item): item is { id: DataId } =>
      typeof item === 'object' && 'id' in item && item.id === id
    )
    if (!qm) {
      return
    }
    store.setSettingItem(qm)
    store.openSettingModal()
    store.settingMobileView = 'content'
  },

  // value is null when the user cancels
  answerQmPrompt (id: string, value: string | null) {
    removePrompt(id)?.resolve(value)
    const { store } = window
    terminalRef(store.activeTabId)?.term?.focus()
  },

  // "send to all terminals" in a prompt dialog
  setQmPromptShared (id: string, shared: boolean) {
    prompts.find(p => p.id === id)?.onShared(shared)
  },

  // stops every quick command running in the tab
  stopQuickCommand (tabId?: string) {
    const tid = tabId || window.store.activeTabId
    for (const entry of runs.get(tid) || []) {
      entry.run.stop()
    }
  },

  // record what the user types in a tab, to save as a quick command
  startQuickCommandRecording (tabId?: string) {
    const { store } = window
    const tid = tabId || store.activeTabId
    const term = terminalRef(tid)
    if (!term || blockedByMove(tid)) {
      return
    }
    // steps are built as input arrives, so a long recording is not parsed
    // again on every key press
    recording = { tabId: tid, recorder: createRecorder(generate) }
    store.qmRecording = { tabId: tid, count: 0 }
    // every keystroke is kept, so a password typed during the recording
    // would end up in the quick command and in sync
    message.warning(e('recordingSecretsWarning'))
    term.term?.focus()
  },

  // called with every chunk of user input, from the terminal's onData
  recordQuickCommandInput (tabId: string, data: string) {
    if (!recording || recording.tabId !== tabId) {
      return
    }
    const { store } = window
    recording.recorder.push(data)
    const count = recording.recorder.count()
    if (count !== store.qmRecording?.count) {
      store.qmRecording = { tabId, count }
    }
  },

  // save: open the recorded steps in the new quick command form
  stopQuickCommandRecording (save = true) {
    const { store } = window
    const r = recording
    recording = null
    store.qmRecording = null
    if (!save || !r) {
      return
    }
    const steps = r.recorder.done()
    if (!steps.length) {
      message.info(e('nothingRecorded'))
      return
    }
    store.qmRecordedSteps = steps
  },

  setQmSortByFrequency (v: boolean) {
    window.store.qmSortByFrequency = v
    ls.setItem(qmSortByFrequencyKey, v ? 'yes' : 'no')
  },

  setQmGroupByLabel (v: boolean) {
    window.store.qmGroupByLabel = v
    ls.setItem(qmGroupByLabelKey, v ? 'yes' : 'no')
  },

  toggleQmLabelCollapsed (label: string) {
    const { store } = window
    const list = store.qmCollapsedLabels
    const next = list.includes(label)
      ? list.filter(l => l !== label)
      : [...list, label]
    store.qmCollapsedLabels = next
    ls.setItemJSON(qmCollapsedLabelsKey, next)
  },

  handleSortByFrequency () {
    window.store.setQmSortByFrequency(!window.store.qmSortByFrequency)
  }
}
