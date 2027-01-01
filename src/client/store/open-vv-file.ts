import type { ClientStore } from './store'
import message from '../components/common/message'
import fs from '../common/fs'
import { parseVv, describeVv } from '../common/parse-vv'
import { vvToTab } from '../common/vv-to-tab'

/**
 * Open a .vv (virt-viewer) connection file as a new Spice session.
 *
 * Used when electerm is handed a file from outside:
 *   electerm /path/to/console.vv
 *
 * This opens a session, it does not import a bookmark. For a Proxmox file that
 * is the only shape that can work at all: the signed proxy ticket it carries is
 * refused by the node's :3128 daemon once it is more than about 40 seconds old,
 * so a bookmark saved from one could never connect.
 *
 * The parse itself is shared with the bookmark form's "Load .vv file" button --
 * src/client/common/parse-vv.ts is the single implementation.
 *
 * The main process resolves the absolute file path.
 */
export async function openVvFile (store: Pick<ClientStore, 'ipcOpenTab'>, filePath: string) {
  console.debug('opening .vv file', filePath)
  let text
  try {
    // fs.readFile resolves the file as a utf8 string (src/app/lib/fs.js)
    if (!fs.readFile) throw new Error('File access unavailable')
    text = await fs.readFile(filePath)
  } catch (err) {
    message.error('cannot read ' + filePath + ': ' + (err instanceof Error ? err.message : String(err)))
    return null
  }
  const parsed = parseVv(text)
  if (!parsed.ok) {
    message.error(describeVv(parsed) + ' (' + filePath + ')')
    return null
  }
  const tab = vvToTab(parsed, { filePath })
  // A file that did not come from a person clicking through a form gets no
  // chance to read a hint, so anything dropped from it has to be said out loud.
  if (parsed.warnings.length) {
    console.debug('.vv warnings', parsed.warnings)
  }
  if (parsed.ignored.length) {
    message.warning(
      parsed.ignored.length + ' option(s) in this .vv were skipped: ' +
        parsed.ignored.map(d => d.key).join(', ')
    )
  }
  store.ipcOpenTab(tab)
  return parsed
}
