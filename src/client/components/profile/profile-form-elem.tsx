import type { Profile } from '../../models/profile'
import type { ClientStore } from '../../types/platform'
import { useState } from 'react'
import {
  Form,
  Button
} from 'antd'
import message from '../common/message'
import SwitchLabel from '../common/switch'
import InputAutoFocus from '../common/input-auto-focus'
import { formItemLayout } from '../../common/form-layout'
import HelpIcon from '../common/help-icon'
import {
  settingMap
} from '../../common/constants'
import { action as manateAction, type writeEmitter } from '@electerm/manate'
import ProfileTabs from './profile-tabs'
import { mergeSshIdentity, syncSavedSshIdentity } from '../../common/ssh-auth-fields.ts'

const FormItem = Form.Item
const e = window.translate

const action: typeof writeEmitter.action = manateAction

export interface ProfileProps {
  store: ClientStore
  formData: { [K in keyof Profile as string extends K ? never : K]?: Profile[K] }
}

export default function ProfileFormElem (props: ProfileProps) {
  const [form] = Form.useForm<Profile>()
  const [activeTab, setActiveTab] = useState('ssh')
  function genId () {
    const { profiles } = props.store
    let count = profiles.length
    let id = 'PROFILE' + (count || '')
    while (profiles.some(p => p.id === id)) id = 'PROFILE' + ++count
    return id
  }
  const handleSubmit = action(async function (res: Partial<Profile>) {
    const { formData } = props
    const id = formData.id || genId()
    if (formData.id) {
      const updated = mergeSshIdentity(formData, res)
      syncSavedSshIdentity(form, updated)
      props.store.editItem(formData.id, updated, settingMap.profiles)
    } else {
      props.store.addItem({ ...res, id }, settingMap.profiles)
      props.store.setSettingItem({
        id: '',
        name: e('profile')
      })
    }
    if (res.isDefault) window.store.makeSureProfileDefault(id)
    message.success(e('saved'))
  })
  const tabsProps = {
    activeTab,
    onChangeTab: setActiveTab,
    form,
    store: props.store
  }
  const profileDefaultHelpLink = 'https://docs.electerm.org/bookmarks/#reuse-settings-across-hosts'
  const defaultLabel = (
    <span>
      {e('default')} <HelpIcon link={profileDefaultHelpLink} />
    </span>
  )
  return (
    <Form
      form={form}
      onFinish={handleSubmit}
      className='form-wrap pd2l'
      layout='vertical'
      initialValues={props.formData}
    >
      <p>ID: {props.formData.id || genId()}</p>
      <FormItem
        label={e('profileName')}
        {...formItemLayout}
        rules={[{
          max: 60, message: '60 chars max'
        }, {
          required: true, message: 'Name required'
        }]}
        hasFeedback
        name='name'
      >
        <InputAutoFocus />
      </FormItem>
      <FormItem
        {...formItemLayout}
        label={defaultLabel}
        name='isDefault'
        valuePropName='checked'
      >
        <SwitchLabel />
      </FormItem>
      <ProfileTabs {...tabsProps} />
      <FormItem>
        <Button
          type='primary'
          htmlType='submit'
        >
          {e('submit')}
        </Button>
      </FormItem>
    </Form>
  )
}
