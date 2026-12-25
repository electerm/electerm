import { useEffect } from 'react'
import { matchesOnlineTheme } from '../../common/online-themes'
import SettingCol from './col'
import TerminalThemeForm from '../theme/theme-form'
import TerminalThemeList from '../theme/theme-list'
import {
  settingMap
} from '../../common/constants'

export default function TabThemes (props) {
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
  const applied = settingItem.type === 'online'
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
        <TerminalThemeForm {...formProps} applied={applied} key={settingItem.id} />
      </SettingCol>
    </div>
  )
}
