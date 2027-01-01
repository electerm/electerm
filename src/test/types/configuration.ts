import { type DbName, dbNamesForSync, type SettingName } from '../../client/common/db-names.ts'
import { settingMap, modals, syncTokenCreateUrls, allowedSyncTypes } from '../../client/common/constants.ts'
import { getWindowControlsOverlayWidth } from '../../client/common/window-controls.ts'

settingMap.profiles satisfies 'profiles'
modals.setting satisfies 1
'widgets' satisfies SettingName
'addressBookmarksLocal' satisfies DbName
for (const name of allowedSyncTypes()) syncTokenCreateUrls[name].toUpperCase()
getWindowControlsOverlayWidth().toFixed()
// @ts-expect-error Widget install data is excluded from sync.
'widgets' satisfies typeof dbNamesForSync[number]
// @ts-expect-error Local-only data does not have a settings panel.
settingMap.addressBookmarksLocal.toUpperCase()
