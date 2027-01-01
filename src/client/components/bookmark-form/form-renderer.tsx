/**
 * Generic form renderer driven by config (flattened path)
 */
import { bookmarkFormValues } from './common/init-values.ts'
import { syncSavedSshIdentity } from '../../common/ssh-auth-fields.ts'
import { startTransition, useEffect, useLayoutEffect, useState, useRef } from 'react'
import type { ReactNode } from 'react'
import type { StoredBookmarkGroup } from '../../store/init-state'
import type { DataId } from '../../common/bookmark-types'
import type {
  BookmarkConfig,
  BookmarkEditorProps,
  BookmarkField,
  BookmarkFormValues,
  BookmarkTab,
  FormReady
} from '../../types/bookmark-form'
import { errorText } from '../../common/error-text'
import { Form, Tabs } from 'antd'
import message from '../common/message'
import { renderFormItem, type FieldContext } from './common/fields'
import { assignBookmarkGroup, bookmarkEditFields, normalizeBookmark } from './common/edit-fields.ts'
import { selectedAuthType } from './common/ssh-auth-type-selector'
import SubmitButtons from './common/submit-buttons'
import {
  settingMap,
  isNewBookmarkId
} from '../../common/constants'
import copy from 'json-deep-copy'
import generate from '../../common/uid'
import getInitItem from '../../common/init-setting-item'
import testCon from '../../common/test-connection'
import getProxy from '../../common/get-proxy'
import generateTabId from '../../common/id-with-stamp.ts'
import { tabFromBookmark } from '../../models/tab.ts'
import { isValidIP } from '../../common/is-ip'
import { action as manateAction } from '@electerm/manate'

interface Props {
  config: BookmarkConfig
  props: BookmarkEditorProps
  onForm?: FormReady
}

type FormAction = 'submit' | 'save' | 'saveAndCreateNew' | 'connect' | 'testConnection'
interface Rows {
  fields: readonly BookmarkField[]
  children?: ReactNode
}

// Ant Form validates only registered fields. Keep the rules for unvisited
// advanced settings (including imported values) without mounting controls.
function DeferredField () {
  return null
}

function FieldRules ({ fields }: Rows) {
  return fields.filter(field => field.rules).map(({ name, rules }) => (
    <Form.Item key={name} name={name} rules={rules} noStyle>
      <DeferredField />
    </Form.Item>
  ))
}

// Ant preserves values across unmounts, but errors belong to the Form.Item.
// Read them while FieldRules is still mounted and give them to the real inputs.
function RestoreFieldErrors ({ fields, children }: Rows) {
  const form = Form.useFormInstance<BookmarkFormValues>()
  const [errors] = useState(() => {
    const names = fields.filter(field => field.rules).map(field => field.name).filter(name => name !== undefined)
    return names.length ? form.getFieldsError(names).filter(field => field.errors.length) : []
  })
  useLayoutEffect(() => {
    if (errors.length) form.setFields(errors)
  }, [form, errors])
  return children
}

// Mount the connection fields through the SSH port first. Give input
// priority while the remaining rows mount.
const initialRows = 7

function RemainingRows ({ fields, children }: Rows) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    startTransition(() => setReady(true))
  }, [])
  return ready
    ? <RestoreFieldErrors fields={fields}>{children}</RestoreFieldErrors>
    : <FieldRules fields={fields} />
}

interface TabProps {
  tabs: readonly BookmarkTab[]
  renderTabBody(tab: BookmarkTab): ReactNode
}

function BookmarkTabs ({ tabs, renderTabBody }: TabProps) {
  const [visited, setVisited] = useState<string[]>([tabs[0].key])
  const items = tabs.map(tab => ({
    key: tab.key,
    label: tab.label,
    // Keep the lightweight rules inside their pane until its inputs mount.
    forceRender: tab.fields.some(field => field.rules),
    children: visited.includes(tab.key) ? renderTabBody(tab) : <FieldRules fields={tab.fields} />
  }))
  return (
    <Tabs
      className='bf-tabs'
      items={items}
      animated={false}
      tabBarGutter={0}
      onChange={key => {
        if (!visited.includes(key)) setVisited([...visited, key])
      }}
    />
  )
}

export default function FormRenderer ({ config, props, onForm }: Props) {
  const initialValues = config.initValues(props)
  const [form] = Form.useForm<BookmarkFormValues>()
  const [ips, setIps] = useState<string[]>([])
  const [authType, setAuthType] = useState(() => selectedAuthType(initialValues.authType))
  const [testing, setTesting] = useState(false)
  const action = useRef<FormAction>('submit')
  const lastSaved = useRef<BookmarkFormValues | undefined>(undefined)

  // hand the form instance up so the header can read the current values
  useEffect(() => {
    if (onForm) {
      onForm(form)
    }
    return () => {
      if (onForm) {
        onForm(null)
      }
    }
  }, [onForm, form])

  useEffect(() => {
    const init = initialValues
    // Compare the same shape we submit, even when the displayed host is
    // a full Remote URL and the saved address has separate room and port.
    const firstMount = !lastSaved.current
    lastSaved.current = normalizeBookmark(copy(config.formValues ? config.formValues(init) : init))
    // Form already installed these initialValues. resetFields would remount
    // every input, start effects twice and steal focus from the first tap.
    if (firstMount) return
    action.current = 'submit'
    form.resetFields()
    form.setFieldsValue(init)
    setAuthType(selectedAuthType(init.authType))
  }, [
    props.currentBookmarkGroupId,
    props.formData?.id,
    config.key
  ])

  const updateBookmarkGroups = manateAction((groups: StoredBookmarkGroup[], bid: DataId, categoryId?: DataId) => {
    assignBookmarkGroup(groups, bid, categoryId, props.store.createDefaultBookmarkGroup)
    message.success('OK', 3)
  })

  const setNewItem = (settingItem: BookmarkFormValues = getInitItem([], settingMap.bookmarks)) => {
    const { store } = props
    store.setSettingItem(settingItem)
  }

  const submit = (evt: FormAction, item: BookmarkFormValues, groups: StoredBookmarkGroup[]) => {
    const obj = normalizeBookmark(item)
    const { addItem, editItem } = props.store
    const categoryId = obj.category
    delete obj.category
    if (obj.id !== undefined && !isNewBookmarkId(obj.id)) {
      const current = copy(obj)
      const changes = bookmarkEditFields(lastSaved.current ?? initialValues, current, window.pre.profileConnectionKeys || [])
      editItem(obj.id, changes, settingMap.bookmarks)
      lastSaved.current = current
      updateBookmarkGroups(groups, obj.id, categoryId)
      if (evt === 'saveAndCreateNew') {
        setNewItem()
      }
    } else {
      const created = Object.assign(obj, { id: generate() })
      addItem(created, settingMap.bookmarks)
      updateBookmarkGroups(groups, created.id, categoryId)
      setNewItem(evt === 'saveAndCreateNew'
        ? getInitItem([], settingMap.bookmarks)
        : obj
      )
    }
  }

  const test = async (update: BookmarkFormValues) => {
    const options = window.store.applyProfileToTabs({
      ...props.formData,
      ...update
    })
    let msg = ''
    setTesting(true)
    delete options.runScripts
    if (['ftp', 'vnc', 'rdp', 'spice', 'ssh', 'telnet'].includes(config.key)) {
      options.proxy = getProxy(options, window.store.config)
      options.readyTimeout ??= window.store.config.sshReadyTimeout
    }
    const res = await testCon(options)
      .catch((e: unknown) => {
        msg = errorText(e)
        return false
      })
    setTesting(false)
    if (res) {
      message.success('connection ok')
    } else {
      const err = 'connection fails' +
        (msg ? `: ${msg}` : '')
      message.error(err)
    }
  }

  const handleSubmit = async (evt: FormAction, res: BookmarkFormValues) => {
    const obj = bookmarkFormValues(config, form, res, props.formData)
    if (config.key === 'ssh' && obj.enableSsh === false && obj.enableSftp === false) {
      return message.warning('SSH and SFTP all disabled')
    }
    if (!obj.terminalBackground?.terminalBackgroundImagePath) {
      delete obj.terminalBackground
    }
    if (evt === 'testConnection') {
      return test(obj)
    }
    if (evt !== 'connect') {
      const groups = props.store.bookmarkGroups
      // Wait for the serialized placeholder to be replaced. Keep this draft
      // open, including when the user requested save-and-connect.
      if (props.store.initLoadingData || !groups.every(group => typeof group !== 'string')) {
        return message.warning(window.translate('loading'))
      }
      if (config.key === 'ssh') syncSavedSshIdentity(form, obj)
      submit(evt, obj, groups)
    }
    if (evt !== 'save' && evt !== 'saveAndCreateNew') {
      window.store.currentLayoutBatch = window.openTabBatch || 0
      props.store.addTab(tabFromBookmark(obj, generateTabId(), {
        saved: !!obj.id && !isNewBookmarkId(obj.id),
        batch: window.openTabBatch ?? window.store.currentLayoutBatch
      }))
      delete window.openTabBatch
      props.hide()
    }
  }

  // Button handlers - exactly like original use-form-funcs
  const save = () => {
    action.current = 'save'
    form.submit()
  }

  const saveAndCreateNew = () => {
    action.current = 'saveAndCreateNew'
    form.submit()
  }

  const testConnection = () => {
    action.current = 'testConnection'
    form.submit()
  }

  const connect = () => {
    action.current = 'connect'
    form.submit()
  }

  const handleFinish = (res: BookmarkFormValues) => {
    handleSubmit(action.current, res)
    action.current = 'submit'
  }

  const trim = (v?: string) => {
    return (v || '').replace(/^\s+|\s+$/g, '')
  }
  const useIp: FieldContext['useIp'] = (form, ip) => {
    form.setFieldsValue({
      host: ip
    })
  }
  const onPaste: FieldContext['handlePaste'] = (e, form) => {
    const txt = e.clipboardData.getData('Text')
    // support name:passsword@host:23
    const arr = txt.match(/([^:@]+)(:[^:@]+)?@([^:@]+)(:\d+)?/)
    if (!arr) {
      return
    }
    const username = arr[1]
    const password = arr[2] ? arr[2].slice(1) : ''
    const host = arr[3]
    const port = arr[4] ? arr[4].slice(1) : ''
    const obj: BookmarkFormValues = {
      username,
      host
    }
    if (password) {
      obj.password = password
    }
    if (port) {
      obj.port = port
    }
    setTimeout(() => {
      form.setFieldsValue(obj)
    }, 20)
  }

  const onBlur: FieldContext['handleBlur'] = async (e) => {
    const value = e.target.value.trim()
    const { type } = props
    if (
      type !== settingMap.bookmarks ||
      !value ||
      isValidIP(value)
    ) {
      return
    }
    const ips = await window.pre.runGlobalAsync('lookup', value)
      .catch(err => {
        console.debug(err)
      })
    setIps(ips || [])
  }

  const onChangeAuthType: FieldContext['onChangeAuthType'] = e => {
    setAuthType(selectedAuthType(e.target.value))
  }

  const ctxProps: FieldContext = {
    ...props,
    bookmarkType: config.key,
    form,
    authType,
    ips,
    loaddingSerials: props.loaddingSerials || false,
    trim,
    onChangeAuthType,
    handleBlur: onBlur,
    handlePaste: onPaste,
    useIp
  }

  const hasProxy = Form.useWatch((values: BookmarkFormValues) => config.key === 'ftp' && !!getProxy(values, window.store.config), form)
  const tabs = typeof config.tabs === 'function' ? (config.tabs({ hasProxy }) || []) : (config.tabs || [])

  const renderFields = (fields: readonly BookmarkField[]) => fields.map(
    f => renderFormItem(f, config.layout, form, ctxProps)
  )

  // Settings-panel look: each tab is one card of labelled rows
  // Only SSH Expect steps need nested prompt/response validators before
  // an immediate Save or Connect. New bookmarks save an empty command row.
  const hasExpect = config.key === 'ssh' && Array.isArray(initialValues.runScripts) &&
    initialValues.runScripts.some(step => step?.type === 'expect')
  const deferRows = tabs.length > 1 && !hasExpect
  const renderTabBody = (tab: Pick<BookmarkTab, 'fields'>) => {
    const rows = renderFields(tab.fields)
    if (deferRows && tab === tabs[0] && rows.length > initialRows) {
      return (
        <div className='bf-card'>
          {rows.slice(0, initialRows)}
          <RemainingRows fields={tab.fields.slice(initialRows)}>{rows.slice(initialRows)}</RemainingRows>
        </div>
      )
    }
    const deferred = tabs.length > 1 && tab !== tabs[0] && tab.fields.some(field => field.rules)
    return (
      <div className='bf-card'>
        {deferred ? <RestoreFieldErrors fields={tab.fields}>{rows}</RestoreFieldErrors> : rows}
      </div>
    )
  }

  const content = tabs.length > 1
    ? <BookmarkTabs tabs={tabs} renderTabBody={renderTabBody} />
    : renderTabBody(tabs[0] || { fields: config.fields || [] })
  const formName = `${config.key}-form`
  return (
    <Form
      form={form}
      onFinish={handleFinish}
      onFinishFailed={({ outOfDate, errorFields }) => {
        if (outOfDate) return
        action.current = 'submit'
        const error = errorFields?.[0]
        // An unvisited tab has no visible field to display its error.
        if (error && !form.getFieldInstance(error.name)) {
          message.warning(window.translate(String(error.name[0])) + ': ' + error.errors[0])
        }
      }}
      initialValues={initialValues}
      name={formName}
    >
      {content}
      <SubmitButtons
        onSave={save}
        onSaveAndCreateNew={saveAndCreateNew}
        onConnect={connect}
        onTestConnection={config.testConnection === false ? undefined : testConnection}
        testing={testing}
      />
    </Form>
  )
}
