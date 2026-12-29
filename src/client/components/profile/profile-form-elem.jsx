import { useEffect, useState } from 'react'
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
import { action } from 'manate'
import ProfileTabs from './profile-tabs'
import { mergeSshIdentity, syncSavedSshIdentity } from '../../common/ssh-auth-fields.js'

const FormItem = Form.Item
const e = window.translate

export default function ProfileFormElem (props) {
  const [form] = Form.useForm()
  const [activeTab, setActiveTab] = useState('ssh')
  const [newId, setNewId] = useState('')
  const { formData, store } = props
  useEffect(() => {
    if (formData.id) return
    const ids = store.profiles.map(p => p.id)
    if (window.et.isWebApp) {
      let n = ids.length
      let id = 'PROFILE' + (n || '')
      while (ids.includes(id)) id = 'PROFILE' + ++n
      setNewId(id)
      return
    }
    let active = true
    window.pre.runGlobalAsync('reserveProfileId', ids).then(id => {
      if (active) setNewId(id)
    }).catch(store.onError)
    return () => {
      active = false
      window.pre.runGlobalAsync('reserveProfileId', null).catch(store.onError)
    }
  }, [formData.id, store.profiles.length])
  const handleSubmit = action(async function (res) {
    const id = formData.id || newId
    if (!id) return
    if (formData.id) {
      const updated = mergeSshIdentity(formData, res)
      syncSavedSshIdentity(form, updated)
      props.store.editItem(formData.id, updated, settingMap.profiles)
    } else {
      props.store.addItem({ ...res, id }, settingMap.profiles)
      setNewId('')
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
  const profileDefaultWikiLink = 'https://github.com/electerm/electerm/wiki/Default-Profile'
  const defaultLabel = (
    <span>
      {e('default')} <HelpIcon link={profileDefaultWikiLink} />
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
      <p>ID: {props.formData.id || newId}</p>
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
          disabled={!formData.id && !newId}
        >
          {e('submit')}
        </Button>
      </FormItem>
    </Form>
  )
}
