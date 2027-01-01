import { aiSuggestionsCache } from '../../client/common/cache.ts'
import { chooseSaveDirectory } from '../../client/common/choose-save-folder.ts'
import {
  getItem, getItemJSON, restoreWindowStorage, safeGetItem, safeGetItemJSON,
  safeSetItemOnce, setItem
} from '../../client/common/safe-local-storage.ts'

const keys = new Set(['workspace', 'sidebar'])
restoreWindowStorage(keys, { workspace: '[]', sidebar: null })
// @ts-expect-error Mirrored values are raw strings or removal markers.
restoreWindowStorage(keys, { workspace: [] })
setItem('sidebar', 320)
getItem('sidebar').trim()
safeSetItemOnce('workspace', safeGetItem('workspace'))
// @ts-expect-error Encrypted writes require serialized text.
safeSetItemOnce('workspace', [])
// @ts-expect-error Fallback values do not validate persisted JSON.
getItemJSON('settings', {}).theme.trim()
// @ts-expect-error Encrypted JSON also needs narrowing.
safeGetItemJSON('workspace').slice()

aiSuggestionsCache.set('cmd', [{ command: 'pwd', type: 'AI' }])
// @ts-expect-error A command suggestion must include the command.
aiSuggestionsCache.set('cmd', [{ type: 'AI' }])
aiSuggestionsCache.get('cmd') satisfies unknown[] | undefined
aiSuggestionsCache.subscribe(() => aiSuggestionsCache.getSize())()

chooseSaveDirectory({ filename: 'settings.json', content: '{}' })
const path = await chooseSaveDirectory({ defaultPath: '/tmp', noBrowserTransfer: true })
path?.trim()
// @ts-expect-error The user can cancel the picker.
path.trim()
