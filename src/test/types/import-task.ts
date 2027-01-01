import { cancelImportTask, runImportTask } from '../../client/common/import-task.ts'

const result = await runImportTask({
  stopWatchers: ['bookmarks', 'bookmarkGroups'],
  steps: [
    {
      items: [{ host: 'example.org' }],
      process (chunk, step) {
        chunk[0].host.toUpperCase()
        step.items[0].host.toUpperCase()
        // @ts-expect-error The groups belong to a different batch.
        chunk[0].bookmarkIds.push('two')
      }
    },
    {
      items: [{ bookmarkIds: ['one'] }],
      process: chunk => chunk[0].bookmarkIds.push('two')
    },
    { weight: 2, run: async step => step.weight?.toFixed() }
  ],
  onProgress (current, total) {
    if (current > total) cancelImportTask()
  },
  onAbort ({ cancelled, error }) {
    cancelled satisfies boolean
    // @ts-expect-error A callback can throw any value.
    error.message.toUpperCase()
  }
})
result.cancelled satisfies boolean
if (result.error instanceof Error) result.error.message.toUpperCase()

// @ts-expect-error A batch must supply a processor.
runImportTask({ steps: [{ items: [1] }] })
// @ts-expect-error The callback must accept the items in this batch.
runImportTask({ steps: [{ items: [1], process: (chunk: string[]) => chunk.join() }] })
// @ts-expect-error A single action cannot also process batches.
runImportTask({ steps: [{ run () {}, items: [1], process () {} }] })
// @ts-expect-error Only database collections have watchers.
runImportTask({ stopWatchers: ['setting'] })
