import type { BookmarkFormValues } from '../../client/types/bookmark-form'
import BookmarkQuickCommands from '../../client/components/bookmark-form/common/quick-commands.tsx'
import renderRunScripts from '../../client/components/bookmark-form/common/run-scripts.tsx'
import WatcherEditor from '../../client/components/bookmark-form/common/watchers.tsx'

const saved: BookmarkFormValues = {
  quickCommands: [
    { id: 7, command: 'pwd', inputOnly: true },
    { commands: [{ type: 'key', key: 'Enter' }, { type: 'wait', text: 'Ready', timeout: '3' }] }
  ],
  watchers: [{ id: 'clock', command: 'watch -n 2 date' }],
  runScripts: [{ script: 'pwd', delay: '500' }, { type: 'expect', prompt: 'Ready?', response: 'yes' }]
}

// Form.Item supplies value and onChange when the field mounts.
BookmarkQuickCommands({ quickCommandTags: window.store.quickCommandTags })
WatcherEditor({})
BookmarkQuickCommands({
  value: saved.quickCommands,
  onChange (commands) {
    commands[0].command?.trim()
    commands[0].commands?.[0].delay satisfies number | string | null | undefined
    // @ts-expect-error A bookmark command can have a numeric ID.
    commands[0].id?.trim()
  }
})
WatcherEditor({
  value: saved.watchers,
  onChange (watchers) {
    watchers[0].interval.toFixed()
    watchers[0].enabled satisfies boolean
    // @ts-expect-error A normalized watcher always has a numeric interval.
    watchers[0].interval.trim()
  }
})
renderRunScripts(true)
renderRunScripts(false)

// @ts-expect-error Quick commands use runner steps, not startup expect steps.
BookmarkQuickCommands({ value: [{ commands: [{ type: 'expect' }] }] })
// @ts-expect-error Quick command labels are strings.
BookmarkQuickCommands({ quickCommandTags: [1] })
// @ts-expect-error Watcher IDs are strings.
WatcherEditor({ value: [{ id: 1, command: 'date' }] })
// @ts-expect-error The renderer takes a protocol capability flag.
renderRunScripts('ssh')
// @ts-expect-error Expect steps match a prompt and send a response.
saved.runScripts?.push({ type: 'expect', script: 'pwd' })
