import BookmarkTransport from '../tree-list/bookmark-transport'
import download from '../../common/download'
import time from '../../common/time'
import { runImportTask } from '../../common/import-task'
import { normalizeImportIds } from '../../common/validate-import-ids.js'

const e = window.translate

export default class QmTransport extends BookmarkTransport {
  name = 'quickCommands'

  beforeUpload = async (file) => {
    const { store } = this.props
    const txt = file.fileContent !== undefined
      ? file.fileContent
      : await window.fs.readFile(file.filePath)
    const watcher = window[`watch${this.name}`]
    let importing = false
    try {
      const arr = normalizeImportIds(JSON.parse(txt), this.name)
      const state = store[this.name]
      const existing = new Set(state.map(v => v.id))
      const fresh = arr.filter(bg => !existing.has(bg.id))
      if (!fresh.length) {
        return false
      }
      await runImportTask({
        title: e('import'),
        batch: 200,
        stopWatchers: [this.name],
        onCommit: () => {
          // Profiles reuse this importer. An ID collision here is a skip,
          // while two new profile forms need distinct generated IDs.
          if (watcher) importing = watcher.skipExisting = true
        },
        steps: [
          {
            label: e('quickCommands'),
            items: fresh,
            process: (chunk) => {
              state.push(...chunk)
            }
          }
        ]
      })
    } catch (err) {
      store.onError(err)
    } finally {
      if (importing) delete watcher.skipExisting
    }
    return false
  }

  handleDownload = () => {
    const { store } = this.props
    const arr = store[this.name]
    const txt = JSON.stringify(arr, null, 2)
    const stamp = time(undefined, 'YYYY-MM-DD-HH-mm-ss')
    download('electerm-' + this.name + '-' + stamp + '.json', txt)
  }
}
