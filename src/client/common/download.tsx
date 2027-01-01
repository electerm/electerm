/**
 * simulate download
 */
import { notification } from '../components/common/notification'
import ShowItem from '../components/common/show-item'
import { chooseSaveDirectory } from './choose-save-folder'
import { DownloadOutlined } from '@ant-design/icons'

const e = window.translate

/**
 * Save `text` through the mobile bridge or a folder the user picks.
 *
 * @returns {Promise<boolean>} true when the file was written, false when the
 * user cancelled the picker or the write failed -- callers that hold a panel
 * open across the save (the bookmark export) need to tell those apart.
 */
export default async function download (filename: string, text: string) {
  // Mobile WebViews save outside the app sandbox. Android's MediaStore
  // appends .txt if a JSON backup is sent through the plain-text bridge.
  const { et } = window
  if (et.isWebApp && et.saveTextNative) {
    let location
    try {
      location = /\.json$/i.test(filename) && et.saveBlobNative
        ? await et.saveBlobNative(filename, new Blob([text], { type: 'application/json' }))
        : await et.saveTextNative(filename, text)
    } catch (err) {
      console.log('native save failed, falling back to sandbox save:', err)
      return saveToFolder(filename, text)
    }
    // Show the folders visible in Files, without the iOS or HarmonyOS
    // sandbox prefix. Older bridges may only acknowledge the save.
    const savedPath = typeof location === 'string' && location
      ? location.replace(/^.*\/(Documents|Download)\//, '$1/')
      : filename
    notification.success({
      message: e('saved'),
      description: savedPath
    })
    return true
  }
  return saveToFolder(filename, text)
}

async function saveToFolder (filename: string, text: string) {
  const opts = window.et.isWebApp
    ? { filename, content: text }
    : undefined
  const savePath = await chooseSaveDirectory(opts)
  if (!savePath) {
    return false
  }
  const path = window.require('path')
  const filePath = path.join(savePath, filename)
  if (!window.fs.writeFile) return false
  const r = await window.fs.writeFile(filePath, text).catch(window.store.onError)
  if (!r) {
    return false
  }
  notification.success({
    message: <DownloadOutlined />,
    description: (
      <>
        <ShowItem
          to={filePath}
        >
          {filePath}
        </ShowItem>
        <div className='mg1t'>
          {e('exportDataWarn')}
        </div>
      </>
    )
  })
  return true
}
