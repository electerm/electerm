import type { SettingsTabProps } from './setting-modal'
import { auto } from '@electerm/manate/react'
import { useState } from 'react'
import SettingCol from './col'
import QuickCommandsList from '../quick-commands/quick-commands-list'
import QuickCommandsForm from '../quick-commands/quick-commands-form'
import {
  settingMap,
  settingPanelMobileBreakpoint
} from '../../common/constants'

export default auto(function TabQuickCommands (props: SettingsTabProps) {
  const [saveContainer, setSaveContainer] = useState<globalThis.HTMLDivElement | null>(null)
  const {
    settingTab
  } = props
  if (settingTab !== settingMap.quickCommands) {
    return null
  }
  const {
    settingItem,
    listProps,
    formProps,
    store
  } = props
  return (
    <div
      className='setting-tabs-quick-commands'
    >
      <SettingCol>
        <>
          <div ref={setSaveContainer} className='qm-save-container' />
          <QuickCommandsList
            {...listProps}
            quickCommandId={store.quickCommandId}
            groupByLabel={store.qmGroupByLabel}
            collapsedLabels={store.qmCollapsedLabels}
          />
        </>
        <QuickCommandsForm
          {...formProps}
          saveContainer={store.innerWidth > settingPanelMobileBreakpoint ? saveContainer : null}
          quickCommandTags={store.quickCommandTags}
          key={settingItem.id}
        />
      </SettingCol>
    </div>
  )
})
