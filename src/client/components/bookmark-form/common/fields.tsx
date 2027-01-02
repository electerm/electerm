/**
 * Field renderers for config-driven forms
 * Maps field types to React components
 */
import React, { type ClipboardEvent, type FocusEvent, type ReactElement } from 'react'
import type { RadioChangeEvent } from 'antd'
import type { AuthType, ConnectionType } from '../../../common/constants/connection'
import type { BookmarkConfig, BookmarkEditorProps, BookmarkField, BookmarkForm } from '../../../types/bookmark-form'
import { Form, Input, InputNumber, Select, AutoComplete, Alert, Radio } from 'antd'
import { ColorPickerItem } from './color-picker-item.tsx'
import Password from '../../common/password.tsx'
import SwitchLabel from '../../common/switch.tsx'
import InputAutoFocus from '../../common/input-auto-focus.tsx'
import ProxyField from './proxy.tsx'
import SshAlgorithms from './ssh-algorithms.tsx'
import SshTunnels from './ssh-tunnels.tsx'
import SshAgent from './ssh-agent.tsx'
import ConnectionHopping from './connection-hopping.tsx'
import TerminalBackgroundField from './terminal-background.tsx'
import ExecSettingsField from './exec-settings-field.tsx'
import BookmarkQuickCommands from './quick-commands.tsx'
import TriggersField from '../../triggers/triggers-field.tsx'
import WatcherEditor from './watchers.tsx'
import ProfileItem from './profile-item.tsx'
import renderRunScripts from './run-scripts.tsx'
import SerialPathSelector from './serial-path-selector.tsx'
import VvFileField from './vv-file-field.tsx'
import HostCheck from './host-check.tsx'
import SshHostSelector from './ssh-host-selector.tsx'
import SshAuthTypeSelector from './ssh-auth-type-selector.tsx'
import SshAuthSelector from './ssh-auth-selector.tsx'
import CategorySelect from './category-select.tsx'
import ExternalLink from '../../common/external-link.tsx'
const Fragment = React.Fragment
const FormItem = Form.Item

const { TextArea } = Input
export interface FieldContext extends BookmarkEditorProps {
  bookmarkType: ConnectionType
  form: BookmarkForm
  authType?: AuthType
  ips: string[]
  trim(value?: string): string
  useIp(form: BookmarkForm, ip: string): void
  handleBlur(e: FocusEvent<globalThis.HTMLInputElement>): void
  handlePaste(e: ClipboardEvent<globalThis.HTMLInputElement>, form: BookmarkForm): void
  onChangeAuthType(e: RadioChangeEvent): void
}

// Editors and notices get a full-width block in the card.
const wideFieldTypes = new Set([
  'sshAuthTypeSelector',
  'runScripts',
  'terminalBackground',
  'execSettings',
  'sshAlgorithms',
  'sshTunnels',
  'connectionHopping',
  'quickCommands',
  'triggers',
  'watchers',
  'helpLink',
  'alert',
  'info',
  'warning'
])

export function renderFormItem (
  item: BookmarkField,
  formItemLayout: BookmarkConfig['layout'],
  form: BookmarkForm,
  ctxProps: FieldContext
): ReactElement | null {
  const { type, name, rules, hidden, showWhen } = item

  if (showWhen) {
    return (
      <FormItem key={name} noStyle shouldUpdate>
        {() => showWhen(form.getFieldsValue())
          ? renderFormItem({ ...item, showWhen: undefined }, formItemLayout, form, ctxProps)
          : null}
      </FormItem>
    )
  }

  // Render simple AntD controls directly inside Form.Item
  let control: ReactElement
  switch (type) {
    case 'input':
      control = <Input {...item.props} />
      break
    case 'textarea':
      control = <TextArea autoSize={{ minRows: 1 }} {...item.props} />
      break
    case 'number':
      control = (
        <InputNumber
          min={1} max={65535} step={1}
          {...item.props}
          placeholder={item.props?.placeholder?.toString()}
        />
      )
      break
    case 'switch':
      control = <SwitchLabel {...item.props} />
      break
    case 'select':
      control = <Select options={item.options} {...item.props} />
      break
    case 'autocomplete':
      control = <AutoComplete options={item.options} {...item.props} />
      break
    case 'radio':
      control = (
        <Radio.Group
          options={item.options}
          optionType='button'
          buttonStyle='solid'
          size='small'
          {...item.props}
        />
      )
      break
    case 'colorTitle':
      control = <InputAutoFocus skipOnMobile prefix={<ColorPickerItem />} {...item.props} />
      break
    case 'password':
      control = <Password {...item.props} />
      break
    default: {
      const node = renderCustomItem(item, form, ctxProps)
      if (!node) return null
      return wideFieldTypes.has(type) ? <div key={name} className='bf-wide'>{node}</div> : node
    }
  }

  const { label } = item
  return (
    <FormItem
      key={name}
      {...formItemLayout}
      className={hidden ? 'hide' : undefined}
      label={typeof label === 'string' ? label : label()}
      extra={item.extra}
      name={name}
      rules={rules}
      valuePropName={item.type === 'switch' ? item.valuePropName : undefined}
      normalize={'normalize' in item ? item.normalize : undefined}
    >
      {control}
    </FormItem>
  )
}

function renderCustomItem (item: BookmarkField, form: BookmarkForm, ctxProps: FieldContext) {
  const { type, name } = item
  switch (type) {
    case 'helpLink':
      return (
        <Alert
          key={name}
          type='warning'
          className='mg2b'
          showIcon
          description={
            <>
              <ExternalLink to={item.link}>{item.link}</ExternalLink>
            </>
          }
        />
      )
    case 'alert':
      return <Alert key={name} {...item.props} />
    case 'info':
      return <Alert key={name} type='info' {...item.props} />
    case 'warning':
      return <Alert key={name} type='warning' {...item.props} />
    case 'categorySelect':
      return (
        <CategorySelect
          key={name}
          bookmarkGroups={ctxProps.bookmarkGroups || []}
          form={ctxProps.form}
          name={item.name}
          formData={ctxProps.formData}
        />
      )
    case 'proxy':
      return <ProxyField key={name} rules={item.rules} bookmarks={ctxProps.bookmarks} />
    case 'vvFile':
      return <VvFileField key={name} form={form} />
    case 'hostCheck':
      return <HostCheck key={name} form={form} />
    case 'sshAlgorithms':
      return <SshAlgorithms key={name} />
    case 'sshTunnels':
      return <SshTunnels key={name} form={form} formData={ctxProps.formData} />
    case 'sshAgent':
      return <SshAgent key={name} useProfile={ctxProps.authType === 'profiles'} />
    case 'connectionHopping':
      return (
        <ConnectionHopping
          key={name}
          form={form}
          formData={ctxProps.formData || {}}
          trim={ctxProps.trim}
          store={ctxProps.store}
        />
      )
    case 'terminalBackground':
      return <TerminalBackgroundField key={name} />
    case 'execSettings':
      return <ExecSettingsField key={name} />
    case 'profileItem':
      return <ProfileItem key={name} store={ctxProps.store} form={form} profileFilter={item.profileFilter} />
    case 'quickCommands':
      return (
        <FormItem key={name} name='quickCommands'>
          <BookmarkQuickCommands quickCommandTags={ctxProps.store.quickCommandTags} />
        </FormItem>
      )
    case 'triggers':
      return <TriggersField key={name} />
    case 'watchers':
      // the field name is fixed here (like triggers): the editor owns the list
      // and antd injects value/onChange into it
      return (
        <FormItem key={name} label='Watchers' name='watchers'>
          <WatcherEditor />
        </FormItem>
      )
    case 'runScripts':
      return <Fragment key={name}>{renderRunScripts(ctxProps.bookmarkType === 'ssh')}</Fragment>
    case 'serialPathSelector':
      return (
        <SerialPathSelector
          key={name}
          serials={ctxProps.serials}
          loaddingSerials={ctxProps.loaddingSerials}
          store={ctxProps.store}
          {...item.props}
        />
      )
    case 'sshHostSelector':
      return (
        <SshHostSelector
          key={name}
          ips={ctxProps.ips || []}
          useIp={ctxProps.useIp}
          form={ctxProps.form}
          onBlur={ctxProps.handleBlur}
          onPaste={ctxProps.handlePaste}
          trim={ctxProps.trim}
          {...item.props}
        />
      )
    case 'sshAuthTypeSelector':
      return (
        <SshAuthTypeSelector
          key={name}
          authType={ctxProps.authType}
          handleChangeAuthType={ctxProps.onChangeAuthType}
          {...item.props}
        />
      )
    case 'sshAuthSelector':
      return (
        <SshAuthSelector
          key={name}
          store={ctxProps.store}
          form={form}
          authType={ctxProps.authType}
          profileFilter={item.profileFilter}
          {...item.props}
        />
      )
    default:
      console.warn(`Unknown field type: ${type}`)
      return null
  }
}
