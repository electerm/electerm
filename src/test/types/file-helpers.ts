import { copy, copyFullSelection, hasFileInClipboardText, readClipboard, readClipboardAsync } from '../../client/common/clipboard.ts'
import { getDropFileList, getFilePath, isUnsafeFilename } from '../../client/common/file-drop-utils.ts'
import { builtinIconUrl, forgetFileIcon, loadFileIcon } from '../../client/common/icon-assets.ts'

declare const input: globalThis.HTMLInputElement
copyFullSelection({ currentTarget: input, preventDefault () {} }, () => copy(input.value))
hasFileInClipboardText(readClipboard()) satisfies boolean
hasFileInClipboardText(await readClipboardAsync()) satisfies boolean
// @ts-expect-error A failed clipboard read returns null.
copy(readClipboard())
// @ts-expect-error A web host may return a string synchronously.
readClipboardAsync() satisfies Promise<string | null>

declare const drop: globalThis.DataTransfer
const [file] = getDropFileList(drop)
file.type satisfies 'local' | 'remote'
isUnsafeFilename(file.name) satisfies boolean
// @ts-expect-error Electron can fail to resolve a dropped file.
isUnsafeFilename(getFilePath(drop.files[0]))
// @ts-expect-error A pane entry is not a native File.
getFilePath(file)

builtinIconUrl('ubuntu').toUpperCase()
loadFileIcon('/tmp/logo.png') satisfies Promise<string>
forgetFileIcon('/tmp/logo.png')
// @ts-expect-error The cache is keyed by path.
forgetFileIcon(file)
