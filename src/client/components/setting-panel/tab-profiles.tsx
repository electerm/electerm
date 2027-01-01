import type { SettingsTabProps } from './setting-modal'
import SettingCol from './col'
import ProfileForm from '../profile/profile-form'
import ProfileList from '../profile/profile-list'
import {
  settingMap
} from '../../common/constants'

export default function TabProfiles (props: SettingsTabProps) {
  const {
    settingTab
  } = props
  if (settingTab !== settingMap.profiles) {
    return null
  }
  const {
    settingItem,
    listProps,
    formProps
  } = props
  return (
    <div
      className='setting-tabs-profile'
    >
      <SettingCol>
        <ProfileList
          {...listProps}
        />
        <ProfileForm
          {...formProps}
          key={settingItem.id}
        />
      </SettingCol>
    </div>
  )
}
