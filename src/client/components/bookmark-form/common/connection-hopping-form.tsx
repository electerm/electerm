import {
  Form,
  InputNumber,
  Input,
  Radio,
  Button,
  type FormInstance,
  type RadioChangeEvent
} from 'antd'
import {
  formItemLayout,
  tailFormItemLayout
} from '../../../common/form-layout'
import {
  PlusOutlined,
  SaveOutlined
} from '@ant-design/icons'
import RenderAuth from './render-auth-ssh'
import type { AuthType } from '../../../common/constants/connection'
import type { BookmarkFormValues, BookmarkHop } from '../../../types/bookmark-form'
import type { ClientStore } from '../../../types/platform'
import { useState } from 'react'
import { AgentIdentityField } from './ssh-agent'
import { sshFormValues } from '../../../common/ssh-auth-fields.ts'
import { authLabel, authTypes as allAuthTypes, selectedAuthType } from './ssh-auth-type-selector.tsx'
import BookmarkSelect from './bookmark-select'

const FormItem = Form.Item
const RadioButton = Radio.Button
const RadioGroup = Radio.Group
const e = window.translate

export interface HopFormProps {
  store: Pick<ClientStore, 'bookmarks' | 'bookmarkGroups' | 'profiles'>
  initialValues: BookmarkHop
  formChild?: FormInstance<BookmarkHop>
  onFinish: (hop: BookmarkHop) => void
  authTypes?: readonly AuthType[]
  trim?: (value: string) => string
  isEdit?: boolean
}

export default function ConnectionHoppingForm (props: HopFormProps) {
  const {
    store,
    initialValues,
    onFinish,
    authTypes = allAuthTypes,
    trim,
    isEdit
  } = props
  // Each edit dialog needs a fresh store, including unmounted agent overrides.
  const [formChild] = Form.useForm<BookmarkHop>(props.formChild)
  const [authType, setAuthType] = useState(() => selectedAuthType(initialValues.authType))
  const [dirty, setDirty] = useState(false)
  // Match session-hop: for RDP/VNC the final hop is the SSH destination.
  // An appended hop becomes that destination and inherits no agent settings.
  const agentDefaults = Form.useWatch((bookmark: BookmarkFormValues) => {
    let destination: BookmarkHop | undefined = bookmark
    if (bookmark.type === 'rdp' || bookmark.type === 'vnc') {
      if (!isEdit) return
      const hops = bookmark.connectionHoppings
      destination = hops?.[hops.length - 1]
    }
    return { sshAgent: destination?.sshAgent, useSshAgent: destination?.useSshAgent }
  }, { preserve: true })

  function onChangeAuthType (e: RadioChangeEvent) {
    setAuthType(selectedAuthType(e.target.value))
  }

  function onSubmit () {
    formChild.submit()
  }

  // mark the form as edited so the add/save button can flash as a reminder
  function handleValuesChange () {
    setDirty(true)
  }

  // called on a successful (validated) submit; clears the flash
  function onFinishLocal (data: BookmarkHop) {
    setDirty(false)
    onFinish(data)
  }

  const treeProps = {
    bookmarks: store.bookmarks.filter(d => {
      return d.host && d.port && d.username
    }),
    bookmarkGroups: store.bookmarkGroups,
    onSelect: onFinishLocal
  }

  return (
    <Form
      form={formChild}
      onFinish={values => onFinishLocal(sshFormValues(formChild, values))}
      onValuesChange={handleValuesChange}
      initialValues={initialValues}
      component='div'
    >
      <FormItem
        {...formItemLayout}
        label={e('chooseFromBookmarks')}
        className='mg60b'
        style={{ display: isEdit ? 'none' : '' }}
      >
        <BookmarkSelect {...treeProps} />
      </FormItem>
      <FormItem
        {...formItemLayout}
        label={e('host')}
        hasFeedback
        rules={[{
          max: 520, message: '520 chars max'
        }, {
          required: true, message: 'host required'
        }]}
        normalize={trim}
        name='host'
      >
        <Input />
      </FormItem>
      <FormItem
        {...formItemLayout}
        label={e('port')}
        hasFeedback
        name='port'
        rules={[{
          required: true, message: 'port required'
        }]}
      >
        <InputNumber
          placeholder={e('port')}
          min={1}
          max={65535}
          step={1}
        />
      </FormItem>
      <FormItem
        {...formItemLayout}
        label={e('username')}
        hasFeedback
        name='username'
        rules={[{
          max: 128, message: '128 chars max'
        }]}
        normalize={trim}
      >
        <Input />
      </FormItem>
      <FormItem
        {...tailFormItemLayout}
        className='mg1b'
        name='authType'
      >
        <RadioGroup
          size='small'
          onChange={onChangeAuthType}
          buttonStyle='solid'
        >
          {
            authTypes.map(t => {
              return (
                <RadioButton value={t} key={t}>
                  {authLabel(t)}
                </RadioButton>
              )
            })
          }
        </RadioGroup>
      </FormItem>
      <RenderAuth
        form={formChild}
        store={store}
        authType={authType}
      />
      {authType !== 'profiles' && <AgentIdentityField defaults={agentDefaults} />}
      <FormItem {...tailFormItemLayout} className='mg60b'>
        <Button
          type='default'
          htmlType='button'
          icon={isEdit ? <SaveOutlined /> : <PlusOutlined />}
          onClick={onSubmit}
          className={dirty ? 'btn-flash' : ''}
        >
          {isEdit ? e('save') : e('connectionHopping')}
        </Button>
      </FormItem>
    </Form>
  )
}
