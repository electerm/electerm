import type { ComponentProps } from 'react'
import type TermSearch from '../../client/components/terminal/term-search'
import type SuggestionItem from '../../client/components/terminal/cmd-item'
import type SearchResultBar from '../../client/components/terminal/terminal-search-bar'
import type TerminalSelectText from '../../client/components/terminal/terminal-select-text'
import { getTerminalRef, refsStatic } from '../../client/components/common/ref'

const { store } = window
const search: ComponentProps<typeof TermSearch> = { tab: store.tabs[0], store, visible: true }
const pane = getTerminalRef(search.tab.id)
pane?.searchNext(store.termSearch, store.termSearchOptions)
pane?.releaseSearchViewport?.(false)
refsStatic.get('term-search')?.close()
declare const bar: ComponentProps<typeof SearchResultBar>
pane?.setState({ searchResults: [...bar.matches], matchIndex: bar.matchIndex })
// @ts-expect-error The result bar plots row numbers.
pane?.setState({ searchResults: ['first'] })
// @ts-expect-error The search addon is unloaded on disconnect.
pane?.searchAddon.clearDecorations()

const picker = refsStatic.get('terminal-suggestions')
const cursor = { left: 5, top: 4, cellHeight: 16 }
picker?.openSuggestions(cursor, 'echo')
picker?.openPasswordSuggestions(cursor)
picker?.getAiSuggestions({ stopPropagation () {} })
// @ts-expect-error The picker needs the cell height to avoid the cursor.
picker?.openPasswordSuggestions({ left: 0, top: 0 })
declare const row: ComponentProps<typeof SuggestionItem>
row.onSelect({ id: 'H:echo', command: 'echo', type: 'H' })
// @ts-expect-error Only AI suggestions may enter the AI history.
picker?.state.aiSuggestions.push(row.item)

declare const overlay: ComponentProps<typeof TerminalSelectText>
overlay.textareaRef = { current: document.createElement('textarea') }
// @ts-expect-error The touch selection overlay uses a textarea.
overlay.textareaRef = { current: document.createElement('canvas') }
