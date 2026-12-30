/**
 * Generic form renderer driven by config (flattened path)
 */
import { bookmarkFormValues } from './common/init-values.js'
import { syncSavedSshIdentity } from '../../common/ssh-auth-fields.js'
import { useEffect, useState, useRef } from 'react'
import { Form, Tabs } from 'antd'
import message from '../common/message'
import { renderFormItem } from './common/fields'
import { bookmarkEditFields, normalizeBookmark } from './common/edit-fields.js'
import SubmitButtons from './common/submit-buttons'
import { uniq } from 'lodash-es'
import {
  authTypeMap,
  settingMap,
  isNewBookmarkId,
  defaultBookmarkGroupId
} from '../../common/constants'
import copy from 'json-deep-copy'
import generate from '../../common/uid'
import getInitItem from '../../common/init-setting-item'
import testCon from '../../common/test-connection'
import getProxy from '../../common/get-proxy'
import newTerm from '../../common/new-terminal'
import { isValidIP } from '../../common/is-ip'
import { action as manateAction } from 'manate'

export default function FormRenderer ({ config, props, onForm }) {
  const initialValues = config.initValues(props)
  const [form] = Form.useForm()
  const [ips, setIps] = useState([])
  const [authType, setAuthType] = useState(initialValues.authType || authTypeMap.password)
  const [testing, setTesting] = useState(false)
  const action = useRef('submit')
  const lastSaved = useRef()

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
    const init = config.initValues(props)
    // Compare the same shape we submit, even when the displayed host is
    // a full Remote URL and the saved address has separate room and port.
    lastSaved.current = normalizeBookmark(copy(config.formValues ? config.formValues(init) : init))
    action.current = 'submit'
    form.resetFields()
    form.setFieldsValue(init)
    setAuthType(init.authType || authTypeMap.password)
  }, [
    props.currentBookmarkGroupId,
    props.formData?.id,
    config.key
  ])

  const updateBookmarkGroups = manateAction((bookmark, categoryId) => {
    const {
      bookmarkGroups
    } = window.store
    let index = bookmarkGroups.findIndex(
      bg => bg.id === categoryId
    )
    if (index < 0) {
      index = bookmarkGroups.findIndex(
        bg => bg.id === defaultBookmarkGroupId
      )
    }
    const bid = bookmark.id
    const bg = bookmarkGroups[index]
    if (!bg.bookmarkIds.includes(bid)) {
      bg.bookmarkIds.unshift(bid)
    }
    bg.bookmarkIds = uniq(bg.bookmarkIds)
    bookmarkGroups.forEach((bg, i) => {
      if (i === index) {
        return bg
      }
      bg.bookmarkIds = bg.bookmarkIds.filter(
        g => g !== bid
      )
      return bg
    })
    message.success('OK', 3)
  })

  const setNewItem = (settingItem = getInitItem([], settingMap.bookmarks)) => {
    const { store } = props
    store.setSettingItem(settingItem)
  }

  const submit = (evt, item) => {
    const obj = normalizeBookmark(item)
    const { addItem, editItem } = props.store
    const categoryId = obj.category
    delete obj.category
    if (!isNewBookmarkId(obj.id)) {
      const current = copy(obj)
      const changes = bookmarkEditFields(lastSaved.current, current, window.pre.profileConnectionKeys || [])
      editItem(obj.id, changes, settingMap.bookmarks)
      lastSaved.current = current
      updateBookmarkGroups(
        obj,
        categoryId
      )
      if (evt === 'saveAndCreateNew') {
        setNewItem()
      }
    } else {
      obj.id = generate()
      addItem(obj, settingMap.bookmarks)
      updateBookmarkGroups(
        obj,
        categoryId
      )
      setNewItem(evt === 'saveAndCreateNew'
        ? getInitItem([], settingMap.bookmarks)
        : obj
      )
    }
  }

  const test = async (update) => {
    let options = copy({
      ...props.formData,
      ...update
    })
    let msg = ''
    setTesting(true)
    options = window.store.applyProfileToTabs(options)
    delete options.runScripts
    if (['ftp', 'vnc', 'rdp', 'spice', 'ssh', 'telnet'].includes(config.key)) {
      options.proxy = getProxy(options, window.store.config)
      options.readyTimeout ??= window.store.config.sshReadyTimeout
    }
    const res = await testCon(options)
      .then(r => r)
      .catch((e) => {
        msg = e.message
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

  const onSelectProxy = (proxy, form) => {
    const obj = Object.keys(proxy)
      .reduce((prev, c) => {
        return {
          ...prev,
          [`proxy.${c}`]: proxy[c]
        }
      }, {})
    form.setFieldsValue(obj)
  }

  const handleSubmit = async (evt, res, isTest = false) => {
    if (res.enableSsh === false && res.enableSftp === false) {
      return message.warning('SSH and SFTP all disabled')
    }
    const obj = bookmarkFormValues(config, form, res, props.formData)
    if (!obj.terminalBackground?.terminalBackgroundImagePath) {
      delete obj.terminalBackground
    }
    if (isTest) {
      return test(obj)
    }
    if (evt && evt !== 'connect') {
      if (config.key === 'ssh') syncSavedSshIdentity(form, obj)
      submit(evt, obj)
    }
    if (evt !== 'save' && evt !== 'saveAndCreateNew') {
      window.store.currentLayoutBatch = window.openTabBatch || 0
      props.store.addTab({
        ...copy(obj),
        // remember which bookmark this session came from: the tab is a copy of
        // it, so anything bookmark-owned (watchers, credentials) has to be able
        // to write back to the original
        ...(obj.id && !isNewBookmarkId(obj.id) && { from: settingMap.bookmarks }),
        srcId: obj.id,
        ...newTerm(true, true),
        batch: window.openTabBatch ?? window.store.currentLayoutBatch
      })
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

  const handleFinish = (res) => {
    if (action.current === 'save') {
      handleSubmit('save', res, false)
    } else if (action.current === 'saveAndCreateNew') {
      handleSubmit('saveAndCreateNew', res, false)
    } else if (action.current === 'connect') {
      handleSubmit('connect', res, false)
    } else if (action.current === 'testConnection') {
      handleSubmit('test', res, true)
    } else {
      handleSubmit('submit', res, false)
    }
    action.current = 'submit'
  }

  const trim = (v) => {
    return (v || '').replace(/^\s+|\s+$/g, '')
  }
  const useIp = (form, ip) => {
    form.setFieldsValue({
      host: ip
    })
  }
  const onPaste = (e, form) => {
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
    const obj = {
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

  const onBlur = async (e) => {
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

  function onChangeAuthType (e) {
    const newAuthType = e.target.value
    setAuthType(newAuthType)
  }

  const ctxProps = {
    ...props,
    bookmarkType: config.key,
    form,
    authType,
    ips,
    testing,
    loaddingSerials: props.loaddingSerials || false,
    trim,
    onSelectProxy,
    onChangeAuthType,
    handleBlur: onBlur,
    handlePaste: onPaste,
    useIp
  }

  const hasProxy = Form.useWatch(values => config.key === 'ftp' && !!getProxy(values, window.store.config), form)
  const tabs = typeof config.tabs === 'function' ? (config.tabs({ hasProxy }) || []) : (config.tabs || [])

  const renderFields = fields => (fields || []).map(
    (f, index) => renderFormItem(f, config.layout, form, ctxProps, index)
  )

  // Settings-panel look: each tab is one card of labelled rows
  const renderTabBody = tab => (
    <div className='bf-card'>{renderFields(tab.fields)}</div>
  )

  let content = null
  if (tabs.length <= 1) {
    content = renderTabBody(tabs.length === 1 ? tabs[0] : { fields: config.fields })
  } else {
    const items = tabs.map(tab => ({
      key: tab.key,
      label: tab.label,
      forceRender: true,
      children: renderTabBody(tab)
    }))
    content = (
      <Tabs
        className='bf-tabs'
        items={items}
        animated={false}
        tabBarGutter={0}
      />
    )
  }
  const formName = `${config.key}-form`
  return (
    <Form
      form={form}
      onFinish={handleFinish}
      onFinishFailed={({ outOfDate }) => {
        if (!outOfDate) action.current = 'submit'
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
