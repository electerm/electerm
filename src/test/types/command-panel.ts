import type { ComponentProps } from 'react'
import type CommandItem from '../../client/components/quick-commands/quick-command-item'
import type CommandList from '../../client/components/quick-commands/quick-commands-list'
import type QuickCommandsBox from '../../client/components/quick-commands/quick-commands-box'
import type { DataId } from '../../client/common/bookmark-types'

const { store } = window
const box: ComponentProps<typeof QuickCommandsBox> = { store, inline: true }
const commands: ComponentProps<typeof CommandList> = {
  type: 'quickCommands',
  list: box.store.quickCommands,
  store,
  onClickItem () {},
  groupByLabel: store.qmGroupByLabel,
  collapsedLabels: store.qmCollapsedLabels
}
commands.list?.map(item => item.commands?.[0]?.text)
// @ts-expect-error The command list does not edit a different settings table.
commands.type = 'profiles'
declare const item: ComponentProps<typeof CommandItem>
item.onSelect(7)
item.onSelect('7')
item.item.id satisfies DataId
// @ts-expect-error A drag or menu action targets one saved ID.
item.onSelect([7])
// @ts-expect-error A draft without an ID cannot be selected from the terminal.
item.item = { name: 'Draft' }
