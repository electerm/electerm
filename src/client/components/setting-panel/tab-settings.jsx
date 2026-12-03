import { auto } from 'manate/react'
import SettingsPage from './settings-page'
import SettingAI from './setting-ai'
import SettingCol from './col'
import SyncSetting from '../setting-sync/setting-sync'
import Shortcuts from '../shortcuts/shortcuts'
import SettingPasswords from './setting-passwords'
import {
  CodeOutlined, ControlOutlined, KeyOutlined, RobotOutlined,
  SwapOutlined, ThunderboltOutlined
} from '@ant-design/icons'
import {
  settingMap,
  settingCommonId,
  settingSyncId,
  settingTerminalId,
  settingAIId,
  settingShortcutsId,
  settingPasswordsId
} from '../../common/constants'
import { pick } from 'lodash-es'
import { isAIDisabled } from '../../common/ai-feature'

const icons = {
  [settingCommonId]: ControlOutlined,
  [settingTerminalId]: CodeOutlined,
  [settingAIId]: RobotOutlined,
  [settingShortcutsId]: ThunderboltOutlined,
  [settingSyncId]: SwapOutlined,
  [settingPasswordsId]: KeyOutlined
}

export default auto(function TabSettings (props) {
  const {
    settingTab
  } = props
  if (settingTab !== settingMap.setting) {
    return null
  }
  const {
    settingItem,
    listProps,
    store
  } = props
  let elem = null

  const sid = settingItem.id
  if (sid === settingSyncId) {
    const syncProps = pick(store, [
      'config',
      'isSyncingSetting',
      'isSyncDownload',
      'isSyncUpload',
      'syncType',
      'syncServerStatus'
    ])
    elem = <SyncSetting {...syncProps} />
  } else if (sid === settingAIId && !isAIDisabled()) {
    elem = <SettingAI autoCompress={store.aiAutoCompress} />
  } else if (sid === settingShortcutsId) {
    const shortcutsProps = {
      quickCommands: store.quickCommands,
      config: store.config
    }
    elem = <Shortcuts {...shortcutsProps} />
  } else if (sid === settingPasswordsId) {
    const passwordsProps = {
      bookmarks: store.bookmarks,
      editItem: store.editItem,
      copyToClipboard: window.copyToClipboard
    }
    elem = <SettingPasswords {...passwordsProps} />
  } else {
    elem = (
      <SettingsPage key={sid} terminal={sid === settingTerminalId} config={store.config} store={store} />
    )
  }

  return (
    <div
      className='setting-tabs-setting'
    >
      <SettingCol>
        <nav className='item-type-setting preferences-nav' aria-label={window.translate('settings')}>
          {listProps.list.map(item => {
            const Icon = icons[item.id]
            return (
              <button
                key={item.id} type='button' className='item-list-unit'
                aria-current={sid === item.id ? 'page' : undefined}
                onClick={() => listProps.onClickItem(item, settingMap.setting)}
              >
                {Icon && <Icon />}
                <span className='list-item-title'>{item.title}</span>
              </button>
            )
          })}
        </nav>
        {elem}
      </SettingCol>
    </div>
  )
})
