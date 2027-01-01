/**
 * Profile selector component for config-driven forms
 * Allows selecting from available profiles with filtering
 */
import { Form, Select, type FormInstance } from 'antd'
import { formItemLayout } from '../../../common/form-layout'
import { authTypeMap } from '../../../common/constants'
import type { DataId } from '../../../common/bookmark-types'
import type { Profile } from '../../../models/profile'
import type { BookmarkFormValues } from '../../../types/bookmark-form'
import type { ClientStore } from '../../../types/platform'

const FormItem = Form.Item
const e = window.translate

interface Props {
  store: Pick<ClientStore, 'profiles'>
  form?: Pick<FormInstance<BookmarkFormValues>, 'setFieldsValue'>
  profileFilter?: (profile: Profile) => boolean
}

export default function ProfileItem ({ store, form, profileFilter = Boolean }: Props) {
  const handleChange = (value: DataId | undefined) => {
    // applyProfile only resolves credentials when authType is 'profiles',
    // selecting a profile here means bookmark auth should come from it
    form?.setFieldsValue({
      authType: value ? authTypeMap.profiles : authTypeMap.password
    })
  }

  const opts = {
    options: store.profiles
      .filter(profileFilter)
      .map(d => ({
        label: d.name,
        value: d.id
      })),
    placeholder: e('profiles'),
    allowClear: true,
    onChange: handleChange
  }

  return (
    <FormItem
      {...formItemLayout}
      label={e('profiles')}
      name='profile'
      hasFeedback
    >
      <Select<DataId | undefined> {...opts} />
    </FormItem>
  )
}
