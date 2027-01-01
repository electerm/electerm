import { osResolve } from './resolve.ts'
import uid from './uid.ts'

// fs.access(W_OK) can succeed even when Windows ACLs deny file creation.
export async function checkWritableDirectory (directory: string) {
  const probe = osResolve(directory, '.electerm-' + uid() + '.tmp')
  const fd = await window.fs.openCustom!(probe, 'wx', 0o600)
  try {
    await window.fs.closeCustom!(fd)
  } finally {
    await window.fs.unlink!(probe)
  }
}
