import {
  Form,
  Input,
  Table,
  type FormInstance,
  type TableColumnsType
} from 'antd'
import { useState } from 'react'
import { MinusCircleFilled, EditOutlined } from '@ant-design/icons'
import { tailFormItemLayout } from '../../../common/form-layout'
import formatSshTunnel from '../../../common/format-ssh-tunnel'
import uid from '../../../common/uid'
import Modal from '../../common/modal'
import SshTunnelForm, { defaultInitialValues, type Tunnel } from './ssh-tunnel-form'
import type { BookmarkFormValues } from '../../../types/bookmark-form'

const FormItem = Form.Item
const e = window.translate

interface Props {
  form: FormInstance<BookmarkFormValues>
  formData?: BookmarkFormValues
}

export default function renderSshTunnels (props: Props) {
  const {
    form,
    formData
  } = props
  const [formChild] = Form.useForm<Tunnel>()
  const [editFormChild] = Form.useForm<Tunnel>()
  const [initialValues] = useState(defaultInitialValues)
  const [editingItem, setEditingItem] = useState<Tunnel | null>(null)
  const [list, setList] = useState(formData?.sshTunnels || [])

  function getTunnels (): Tunnel[] {
    return form.getFieldValue('sshTunnels') || []
  }

  function handleFinish (data: Tunnel) {
    const nd = {
      ...data,
      id: uid()
    }
    const v = [
      ...getTunnels(),
      nd
    ]
    form.setFieldsValue({
      sshTunnels: v
    })
    setList(old => {
      return [
        ...old,
        nd
      ]
    })
    formChild.resetFields()
  }

  function remove (id: Tunnel['id']) {
    setList(old => {
      return old.filter(i => i.id !== id)
    })
    const v = getTunnels().filter(i => i.id !== id)
    form.setFieldsValue({
      sshTunnels: v
    })
    formChild.resetFields()
  }

  function openEdit (record: Tunnel) {
    setEditingItem(record)
    setTimeout(() => {
      editFormChild.setFieldsValue(record)
    }, 100)
  }

  function handleEditFinish (data: Tunnel) {
    if (!editingItem) return
    const updatedItem = {
      ...data,
      id: editingItem.id
    }
    setList(old => old.map(item => item.id === editingItem.id ? updatedItem : item))
    const v = getTunnels().map(
      item => item.id === editingItem.id ? updatedItem : item
    )
    form.setFieldsValue({
      sshTunnels: v
    })
    closeEditModal()
  }

  function closeEditModal () {
    setEditingItem(null)
    editFormChild.resetFields()
  }

  const cols: TableColumnsType<Tunnel & { index: number }> = [
    {
      title: 'NO.',
      dataIndex: 'index',
      key: 'index'
    }, {
      title: e('sshTunnel'),
      key: 'sshTunnel',
      render: (k, item) => (
        <span>{item.name && `[${item.name}] `}{formatSshTunnel(item)}</span>
      )
    }, {
      title: e('op'),
      key: 'op',
      dataIndex: 'id',
      render: (_, record) => {
        return (
          <span>
            <EditOutlined
              className='pointer mg1r'
              onClick={() => openEdit(record)}
            />
            <MinusCircleFilled
              className='pointer'
              onClick={() => remove(record.id)}
            />
          </span>
        )
      }
    }
  ]

  function renderList () {
    return (
      <FormItem {...tailFormItemLayout}>
        <Table
          columns={cols}
          className='mg3b'
          pagination={false}
          size='small'
          dataSource={list.map((d, i) => {
            return {
              ...d,
              index: i + 1
            }
          })}
        />
      </FormItem>
    )
  }

  return (
    <>
      <FormItem
        name='sshTunnels'
        className='hide'
      >
        <Input />
      </FormItem>
      {renderList()}
      <SshTunnelForm
        formChild={formChild}
        initialValues={initialValues}
        onFinish={handleFinish}
      />
      {editingItem && (
        <Modal
          open
          onCancel={closeEditModal}
          footer={null}
          title={e('edit') + ' ' + e('sshTunnel')}
          width={600}
        >
          <SshTunnelForm
            key={editingItem.id}
            formChild={editFormChild}
            initialValues={editingItem}
            onFinish={handleEditFinish}
            isEdit
          />
        </Modal>
      )}
    </>
  )
}
