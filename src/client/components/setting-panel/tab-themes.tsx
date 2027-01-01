import type { ThemeItem } from '../../types/theme-panel'
import type { SettingsTabProps } from './setting-modal'
import { useEffect } from 'react'
import { matchesOnlineTheme } from '../../common/online-themes'
import SettingCol from './col'
import TerminalThemeForm from '../theme/theme-form'
import TerminalThemeList from '../theme/theme-list'
import {
  settingMap
} from '../../common/constants'

function isTheme (item: SettingsTabProps['settingItem']): item is ThemeItem {
  return item.id !== undefined && ('themeConfig' in item || 'uiThemeConfig' in item)
}

function isOnlineTheme (item: SettingsTabProps['settingItem']): item is Parameters<typeof matchesOnlineTheme>[1] {
  return 'type' in item && item.type === 'online'
}

export default function TabThemes (props: SettingsTabProps) {
  const {
    settingTab, store
  } = props
  useEffect(() => {
    if (settingTab === settingMap.terminalThemes) store.fetchItermThemes().catch(store.onError)
  }, [settingTab, store])
  if (settingTab !== settingMap.terminalThemes) {
    return null
  }
  const {
    settingItem,
    listProps,
    formProps
  } = props
  const { theme, favoriteThemeIds } = store.config
  const active = listProps.list.find(item => item.id === theme) || listProps.list[0]
  const applied = isOnlineTheme(settingItem)
    ? matchesOnlineTheme(active, settingItem)
    : settingItem.id === active?.id
  return (
    <div
      className='setting-tabs-terminal-themes'
    >
      <SettingCol>
        <TerminalThemeList
          {...listProps}
          active={active}
          favoriteIds={favoriteThemeIds}
        />
        {isTheme(settingItem) && (
          <TerminalThemeForm {...formProps} formData={settingItem} applied={applied} key={settingItem.id} />
        )}
      </SettingCol>
    </div>
  )
}
