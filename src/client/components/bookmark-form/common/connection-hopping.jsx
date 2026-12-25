import {
  Form,
  Input,
  Table
} from 'antd'
import {
  tailFormItemLayout
} from '../../../common/form-layout'
import {
  MinusCircleFilled,
  EditOutlined,
  HolderOutlined
} from '@ant-design/icons'
import { resolveSshAuth, savedSshAuthFields } from '../../../common/ssh-auth-fields.js'
import uid from '../../../common/uid'
import {
  authTypeMap,
  connectionHoppingWarnKey
} from '../../../common/constants'
import { useState, useRef, useCallback } from 'react'
import { isDropAfterHalf } from '../../../common/drop-position'
import ConnectionHoppingWarningText from '../../common/connection-hopping-warning-text'
import * as ls from '../../../common/safe-local-storage'
import Modal from '../../common/modal'
import ConnectionHoppingForm from './connection-hopping-form'

const FormItem = Form.Item
const e = window.translate

export default function renderConnectionHopping (props) {
  const {
    store,
    form,
    formData
  } = props
  const [formChild] = Form.useForm()
  const [initialValues] = useState({
    port: 22,
    authType: authTypeMap.password
  })
  const [showWarn, setShowWarn] = useState(
    window.store.hasOldConnectionHoppingBookmark && ls.getItem(connectionHoppingWarnKey) !== 'yes'
  )
  const [editModalVisible, setEditModalVisible] = useState(false)
  const [editingItem, setEditingItem] = useState(null)

  function closeWarn () {
    setShowWarn(false)
  }
  const [list, setList] = useState(formData.connectionHoppings || [])
  const dragItem = useRef(null)
  const [overRow, setOverRow] = useState(null)

  const handleDragOver = useCallback((e, index) => {
    if (dragItem.current === null) return
    e.preventDefault()
    setOverRow({ index, after: isDropAfterHalf(e, e.currentTarget) })
  }, [])

  const handleDragEnd = useCallback(() => {
    dragItem.current = null
    setOverRow(null)
  }, [])

  // Commit only on a drop. A canceled touch or release outside the table
  // also fires dragend and must not reorder the last row hovered.
  function handleDrop (e, index) {
    e.preventDefault()
    const from = dragItem.current
    handleDragEnd()
    if (from === null || from === index) return
    let to = isDropAfterHalf(e, e.currentTarget) ? index + 1 : index
    const next = [...list]
    const [item] = next.splice(from, 1)
    if (from < to) to--
    next.splice(to, 0, item)
    setList(next)
    form.setFieldsValue({ connectionHoppings: next })
  }

  function handleFinish (data) {
    const nd = {
      ...data,
      id: uid()
    }
    const v = [
      ...(form.getFieldValue('connectionHoppings') || []),
      nd
    ]
    form.setFieldsValue({
      connectionHoppings: v
    })
    setList(old => {
      return [
        ...old,
        nd
      ]
    })
    formChild.resetFields()
  }

  function remove (id) {
    setList(old => {
      return old.filter(i => i.id !== id)
    })
    const v = (form.getFieldValue('connectionHoppings') || []).filter(i => i.id !== id)
    form.setFieldsValue({
      connectionHoppings: v
    })
    formChild.resetFields()
  }

  function openEdit (record) {
    setEditingItem(list.find(hop => hop.id === record.id))
    setEditModalVisible(true)
  }

  function handleEditFinish (data) {
    const updatedItem = savedSshAuthFields(editingItem, data)
    setList(old => {
      return old.map(item => item.id === editingItem.id ? updatedItem : item)
    })
    const v = (form.getFieldValue('connectionHoppings') || []).map(
      item => item.id === editingItem.id ? updatedItem : item
    )
    form.setFieldsValue({
      connectionHoppings: v
    })
    closeEditModal()
  }

  function closeEditModal () {
    setEditModalVisible(false)
    setEditingItem(null)
  }

  const cols = [
    {
      title: '',
      key: 'drag',
      width: 30,
      render: () => (
        <HolderOutlined
          className='drag'
        />
      )
    },
    {
      title: 'NO.',
      dataIndex: 'index',
      key: 'index',
      render: (k) => k
    }, {
      title: e('connectionHopping'),
      key: 'connectionHopping',
      render: (k, item) => {
        const active = resolveSshAuth(item, store.profiles)
        const pass = active.password ? ':*****' : ''
        const ph = active.passphrase ? '(passphrase:*****)' : ''
        const pk = active.privateKey || active.privateKeyPath ? '(privateKey:*****)' : ''
        const useProfile = active.authType === 'profiles' && active.profile ? '[profile] ' : ''
        return <span>{useProfile}{active.username}{pass}@{item.host}:{item.port}{pk}{ph}</span>
      }
    }, {
      title: e('op'),
      key: 'op',
      dataIndex: 'id',
      render: (id, record) => {
        return (
          <span>
            <EditOutlined
              className='pointer mg1r'
              data-touch-ignore
              onClick={() => openEdit(record)}
            />
            <MinusCircleFilled
              className='pointer'
              data-touch-ignore
              onClick={() => remove(id)}
            />
          </span>
        )
      }
    }
  ]

  function renderPaths () {
    return [
      '👤',
      ...list.map(d => d.host),
      form.getFieldValue('host')
    ].join(' -> ')
  }

  function renderList () {
    return (
      <FormItem {...tailFormItemLayout}>
        <Table
          columns={cols}
          className='mg3b connection-hopping-table'
          pagination={false}
          size='small'
          onRow={(record, index) => ({
            draggable: true,
            'data-touch-drag': 'hop',
            'data-touch-label': record.host,
            className: overRow && overRow.index === index
              ? (overRow.after ? 'dnd-after' : 'dnd-before')
              : '',
            onDragStart: () => { dragItem.current = index },
            onDragLeave: () => setOverRow(null),
            onDrop: e => handleDrop(e, index),
            onDragOver: (e) => handleDragOver(e, index),
            onDragEnd: handleDragEnd
          })}
          dataSource={list.map((d, i) => {
            return {
              ...d,
              index: i + 1
            }
          })}
        />
        {renderPaths()}
      </FormItem>
    )
  }
  function renderWarn () {
    if (!showWarn) {
      return null
    }
    return (
      <FormItem {...tailFormItemLayout}>
        <ConnectionHoppingWarningText closeWarn={closeWarn} />
      </FormItem>
    )
  }

  const editModalProps = {
    open: editModalVisible,
    onCancel: closeEditModal,
    footer: null,
    title: e('edit') + ' ' + e('connectionHopping'),
    width: 600
  }

  return (
    <>
      <FormItem
        name='connectionHoppings'
        className='hide'
      >
        <Input />
      </FormItem>
      {renderList()}
      {renderWarn()}
      <ConnectionHoppingForm
        store={store}
        formChild={formChild}
        initialValues={initialValues}
        onFinish={handleFinish}
        authTypes={props.authTypes}
        trim={props.trim}
      />
      {editModalVisible && (
        <Modal {...editModalProps}>
          <ConnectionHoppingForm
            key={editingItem?.id}
            store={store}
            initialValues={editingItem}
            onFinish={handleEditFinish}
            authTypes={props.authTypes}
            trim={props.trim}
            isEdit
          />
        </Modal>
      )}
    </>
  )
}
