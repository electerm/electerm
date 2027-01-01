import { createElement } from 'react'
import AutoSync from '../../client/components/setting-sync/auto-sync.tsx'
import DataTransport from '../../client/components/setting-sync/data-import.tsx'
import DataSelect from '../../client/components/setting-sync/data-select.tsx'
import DataSelectItem from '../../client/components/setting-sync/data-select-item.tsx'
import SyncSettingEntry from '../../client/components/setting-sync/setting-sync.tsx'
import SyncForm from '../../client/components/setting-sync/setting-sync-form.tsx'

const { store } = window
const { config, syncType } = store
createElement(AutoSync, { config })
createElement(DataTransport, { config })
createElement(SyncSettingEntry, { config, syncType })
createElement(DataSelect, { dataSyncSelected: store.getSyncGroups() })
const item = { title: 'Bookmarks', checked: true, onChange: () => store.toggleDataSyncSelected('bookmarks') }
createElement(DataSelectItem, { ...item, value: 'bookmarks' })
createElement(SyncForm, { syncType: 'webdav', formData: { serverUrl: 'https://example.org', skipVerify: false } })

// @ts-expect-error Automatic sync intervals are measured in minutes.
createElement(AutoSync, { config: { syncSetting: { autoSyncInterval: '5' } } })
// @ts-expect-error Only upload or download can be selected.
createElement(DataTransport, { config: { syncSetting: { autoSyncDirection: 'merge' } } })
// @ts-expect-error Tabs must correspond to a sync provider.
createElement(SyncSettingEntry, { config, syncType: 'other' })
// @ts-expect-error The menu receives the resolved groups, not the stored comma-separated string.
createElement(DataSelect, { dataSyncSelected: 'all' })
// @ts-expect-error Bookmark groups are transferred with bookmarks.
createElement(DataSelectItem, { ...item, value: 'bookmarkGroups' })
// @ts-expect-error The WebDAV switch holds a boolean.
createElement(SyncForm, { syncType: 'webdav', formData: { skipVerify: 'false' } })
