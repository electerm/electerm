import type { FormInstance } from 'antd'
import { createElement, createRef } from 'react'
import { refsStatic } from '../../client/components/common/ref'
import BatchOpEditor from '../../client/components/batch-op/batch-op-editor'
import BatchOpLogs, { type BatchOpLogsHandle } from '../../client/components/batch-op/batch-op-logs'
import BatchOpRunner from '../../client/components/batch-op/batch-op-runner'
import TriggerEditor, { actionSummary, matchSummary } from '../../client/components/triggers/trigger-editor'
import TriggerForm, { buildTriggerFromFormValues, type TriggerValues } from '../../client/components/triggers/trigger-form'
import TriggerSessionModal from '../../client/components/triggers/trigger-session-modal'
import TriggerSettingList from '../../client/components/triggers/trigger-setting-list'
import TriggerTransport from '../../client/components/triggers/trigger-transport'
import type { SettingsTabProps } from '../../client/components/setting-panel/setting-modal'

const { store } = window
const draft = { id: 7, match: { value: 'ready' }, cooldownMs: '300' }
declare const form: FormInstance<TriggerValues>
createElement(TriggerForm, { form, initial: draft })
form.setFieldsValue({ matchType: 'regex', actionType: 'notify', cooldownMs: null })
const rule = buildTriggerFromFormValues(draft, form.getFieldsValue())
store.editTrigger(rule.id, rule)
matchSummary(rule).trim()
actionSummary(draft).trim()
// The bookmark field relies on Form.Item to inject both props.
createElement(TriggerEditor, {})
createElement(TriggerEditor, {
  value: store.currentTab?.triggers,
  onChange: rules => store.setSessionTriggers(store.activeTabId, rules)
})
createElement(TriggerSessionModal, { store })
declare const settings: Extract<SettingsTabProps, { settingTab: 'triggers' }>
createElement(TriggerSettingList, settings.listProps)
const transport = new TriggerTransport({ store })
transport.beforeUpload({ fileName: 'rules.json', fileContent: '[]' }) satisfies Promise<boolean>
transport.beforeUpload({ filePath: '/rules.json', path: '/rules.json' })

// @ts-expect-error Match and action types are separate controls.
form.setFieldsValue({ matchType: 'send' })
// @ts-expect-error A sparse rule still needs a supported mode.
createElement(TriggerEditor, { value: [{ mode: 'periodic' }] })
// @ts-expect-error The footer must supply its live store.
createElement(TriggerSessionModal, {})
// @ts-expect-error The settings list only displays saved triggers.
createElement(TriggerSettingList, { ...settings.listProps, list: store.quickCommands })

createElement(BatchOpEditor, { widget: { id: 'batch-op' } })
const runner = new BatchOpRunner({})
refsStatic.add('batch-op-runner', runner)
const active = refsStatic.get('batch-op-runner')
active?.reset()
active?.runBatchOpFromFile('/workflow.json')
active?.executeWorkflow([
  { action: 'connect', params: { host: 'example', port: 22, identityFiles: ['key'] } },
  { action: 'command', command: 'pwd', prevDelay: 50 },
  { action: 'command', params: { command: 'pwd' } },
  { action: 'sftp_upload', localPath: '/local', remotePath: '/remote' },
  { action: 'sftp_download', params: { localPath: '/copy', remotePath: '/remote' } }
]) satisfies Promise<void> | undefined
const logs = createRef<BatchOpLogsHandle>()
createElement(BatchOpLogs, { ref: logs })
logs.current?.setLogs(runner.getState())
refsStatic.get('batch-op-logs')?.setLogs({ status: 'running', currentIndex: 0, steps: [] })
window.pre.ipcOnEvent('file-change', (_, text) => text.trim())

// @ts-expect-error A command needs its text.
active?.executeWorkflow([{ action: 'command' }])
// @ts-expect-error Both paths are required for a transfer.
active?.executeWorkflow([{ action: 'sftp_upload', params: { localPath: '/file' } }])
// @ts-expect-error A failed step must carry its error.
logs.current?.setLogs({ status: 'error', currentIndex: 0, steps: [{ status: 'error' }] })
