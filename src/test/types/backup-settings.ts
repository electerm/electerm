import { isPlainRecord, upgradeBackupSettings, validBackupSettings } from '../../client/store/backup-settings.ts'

declare const parsed: unknown
const accounts = [{ id: 42 }, { id: '42' }] as const
validBackupSettings(parsed, accounts, false) satisfies boolean
if (isPlainRecord(parsed)) {
  upgradeBackupSettings(parsed)
  // @ts-expect-error Upgrading legacy fields doesn't validate the imported JSON.
  parsed.fontSize.toFixed()
}

// @ts-expect-error A primitive or array cannot be upgraded in place.
upgradeBackupSettings(parsed)
// @ts-expect-error An account must have a persisted ID.
validBackupSettings(parsed, [{}], true)
// @ts-expect-error Collection presence must be explicit.
validBackupSettings(parsed, accounts, 0)
