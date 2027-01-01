import type { ComponentProps } from 'react'
import type TerminalBackgroundConfig from '../../client/components/setting-panel/terminal-bg-config'
import type TextBgModal from '../../client/components/setting-panel/text-bg-modal'
import type KeywordForm from '../../client/components/setting-panel/keywords-form'
import type KeywordsTransport from '../../client/components/setting-panel/keywords-transport'
import type SettingPasswords from '../../client/components/setting-panel/setting-passwords'
import type SettingAI from '../../client/components/setting-panel/setting-ai'
import drop from '../../client/components/setting-panel/on-tree-drop'
import { toAccelerator, fromAccelerator } from '../../client/components/shortcuts/native-hotkey'

const { store } = window
declare const background: ComponentProps<typeof TerminalBackgroundConfig>
background.onChangeValue(true, 'terminalBackgroundCoverMode')
background.onChangeValue(null, 'terminalBackgroundFilterOpacity')
// @ts-expect-error The checkbox sends a boolean.
background.onChangeValue('yes', 'terminalBackgroundCoverMode')
// @ts-expect-error Text size is numeric.
background.onChangeValue(true, 'terminalBackgroundTextSize')
// @ts-expect-error Only filter controls can be cleared to null.
background.onChangeValue(null, 'terminalBackgroundText')
background.batchUpdate?.({ terminalBackgroundText: 'host', terminalBackgroundTextSize: 14 })
// @ts-expect-error Background controls cannot change unrelated options.
background.onChangeValue(true, 'hotkey')
declare const text: ComponentProps<typeof TextBgModal>
text.onLiveChange?.(20, 'terminalBackgroundTextSize')
// @ts-expect-error The numeric font size cannot be committed as text.
text.onLiveChange?.('20', 'terminalBackgroundTextSize')
declare const keywords: ComponentProps<typeof KeywordForm>
keywords.submit({ keywords: [{ keyword: '(error)', color: 'red' }] })
// @ts-expect-error The editor commits rules with a pattern and color.
keywords.submit({ keywords: ['error'] })
declare const instance: KeywordsTransport
declare const transport: ComponentProps<typeof KeywordsTransport>
transport.resetKeywordForm()
// @ts-expect-error The inherited React constructor requires the reset callback.
const missingReset: ComponentProps<typeof KeywordsTransport> = { store }
missingReset.resetKeywordForm()
// @ts-expect-error Selected files must provide a path or text content.
instance.beforeUpload({})

const passwordProps: ComponentProps<typeof SettingPasswords> = store
passwordProps.editItem(3, { password: 'example' }, 'bookmarks')
const ai: ComponentProps<typeof SettingAI> = { autoCompress: store.aiAutoCompress, config: store.config }
ai.autoCompress satisfies boolean

const node = { key: 'default', pos: '0-0' }
drop({ dragNode: { key: 1, pos: '0-0-0' }, node, dropToGap: false, dropPosition: 0 })
// @ts-expect-error List order is a number.
drop({ dragNode: node, node, dropToGap: true, dropPosition: '0' })
const layout = new Map([['KeyA', 'q']])
fromAccelerator(toAccelerator('ctrl+a', { layout }), { layout }).trim()
// @ts-expect-error Native keyboard labels are strings.
toAccelerator('ctrl+a', { layout: new Map([['KeyA', 1]]) })
