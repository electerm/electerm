import { confirmUnencryptedTransfer } from '../../client/components/setting-sync/transfer-confirmation.tsx'

const { store } = window
store.runAutoSync(0) satisfies Promise<boolean | undefined>
store.updateLastDataUpdateTime()
store.updateSyncSetting({ autoSync: false, autoSyncInterval: 5 })
store.testSyncToken('webdav')
store.uploadSetting('github', true)
store.downloadSetting('cloud')
store.handleExportAllData()
store.importAll({ fileName: 'settings.json', fileContent: '{}' })
store.importAll({ filePath: 'settings.json' })
const preview = await store.previewServerDataWithCompare('gitee')
preview.comparison[0].localCount.toFixed()
preview.serverData.profiles?.map(item => item.id)
confirmUnencryptedTransfer({ type: 'custom' })
confirmUnencryptedTransfer({ exporting: true })
// @ts-expect-error Unknown providers cannot be uploaded.
store.uploadSetting('gitlab')
// @ts-expect-error A file import must include a path or content.
store.importAll({})
// @ts-expect-error Sync time is measured in milliseconds.
store.updateSyncSetting({ webdavLastSyncTime: 'today' })
// @ts-expect-error A local theme selection is outside the sync transport settings.
store.updateSyncSetting({ theme: 'dark' })
// @ts-expect-error Shortcuts are not a separate synced table.
preview.serverData.shortcuts?.map(String)
