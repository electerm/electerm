/**
 * Sync data comparison component
 * Shows simple diff suggestions
 */

import { useState, useEffect } from 'react'
import { Spin } from 'antd'
import { getAIConfigsLabel } from '../../common/ai-feature'
import type { ClientStore } from '../../types/platform'
import type { SyncType } from '../../common/constants/sync'

type Comparison = Awaited<ReturnType<ClientStore['previewServerDataWithCompare']>>['comparison']
const e = window.translate

export default function SyncDataCompare ({ syncType }: { syncType: SyncType }) {
  const [comp, setComparison] = useState<Comparison | null>()

  useEffect(() => {
    let active = true
    window.store.previewServerDataWithCompare(syncType).then(
      result => { if (active) setComparison(result.comparison) },
      () => { if (active) setComparison(null) }
    )
    return () => { active = false }
  }, [syncType])

  if (comp === undefined) return <Spin size='small' />
  if (comp === null) {
    return <p role='alert' className='mg1t sync-diff-text'>{e('compare')} · {e('error')}</p>
  }

  // Encrypted-but-unreadable server data counts as a difference: hiding it
  // behind "0 items" would suggest the server is empty and invite an upload
  // that overwrites the encrypted data.
  const diffs = comp.filter(item => item.serverCount === null || item.encrypted || item.onlyLocal > 0 || item.onlyServer > 0)

  if (diffs.length === 0) {
    return (
      <p className='mg1t sync-diff-text'>
        {e('dataInSync') || 'Data in sync'}
      </p>
    )
  }

  const nameMap = {
    bookmarks: e('bookmarks') || 'Bookmarks',
    bookmarkGroups: 'Bookmark Groups',
    terminalThemes: e('terminalThemes') || 'Terminal Themes',
    quickCommands: e('quickCommands') || 'Quick Commands',
    profiles: e('profiles') || 'Profiles',
    aiConfigs: getAIConfigsLabel(),
    addressBookmarks: e('addressBookmarks') || 'Address Bookmarks',
    workspaces: e('workspaces') || 'Workspaces',
    triggers: e('triggers') || 'triggers'
  }

  // Transfer buttons replace the whole selection. Only suggest a direction
  // when every table was readable and no IDs would be lost on that side.
  const canDownload = diffs.every(item => !item.encrypted && item.onlyLocal === 0)
  const canUpload = diffs.every(item => !item.encrypted && item.onlyServer === 0)
  const lines = diffs.map(item => {
    const displayName = nameMap[item.name] || item.name
    if (item.encrypted) {
      return {
        text: `${e('remote') || 'remote'}: ${displayName} 🔒`,
        hint: `${e('encrypt') || 'encrypt'} ${e('password') || 'password'}?`
      }
    }
    const localCount = item.localCount
    const serverCount = item.serverCount
    let action = ''
    if (canDownload) action = e('download') || 'download'
    if (canUpload) action = e('upload') || 'upload'
    return {
      text: `${e('remote') || 'remote'}: ${serverCount ?? '?'} ${displayName}, ${e('local') || 'local'}: ${localCount} ${displayName}`,
      action
    }
  })

  return (
    <div className='sync-data-compare mg1t mg2b'>
      <div className='sync-diff-text'>
        {lines.map((line, i) => (
          <p key={i} className='mg0'>
            {line.text}
            {line.hint && (
              <span className='sync-suggest-action'> ({line.hint})</span>
            )}
            {line.action && (
              <span className='sync-suggest-action'> {'->'} {line.action} ?</span>
            )}
          </p>
        ))}
      </div>
    </div>
  )
}
