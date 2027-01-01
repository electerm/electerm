import {
  Form,
  InputNumber,
  Space,
  Button,
  Table,
  type TableColumnsType
} from 'antd'
import { MinusCircleFilled, CheckOutlined } from '@ant-design/icons'
import { formItemLayout, tailFormItemLayout } from '../../common/form-layout'

import resolutions, { type Dimensions, type Resolution } from './resolutions'

const FormItem = Form.Item
const e = window.translate

interface Props {
  list: readonly Resolution[]
  initialValues: Dimensions
  submit(data: Dimensions): void
  remove(id: string): void
}

type Row = (Resolution | typeof resolutions[number]) & { index: number, readonly?: boolean }

export default function ResolutionForm (props: Props) {
  const {
    list,
    initialValues
  } = props
  const [formChild] = Form.useForm<Dimensions>()
  function handleFinish (data: Dimensions) {
    props.submit(data)
    formChild.resetFields()
  }

  const cols: TableColumnsType<Row> = [
    {
      title: 'NO.',
      dataIndex: 'index',
      key: 'index'
    }, {
      title: 'Resolutions',
      key: 'customResolutions',
      render: (k, item) => {
        return `${item.width}x${item.height}`
      }
    }, {
      title: e('del'),
      key: 'op',
      dataIndex: 'id',
      render: (_, item) => {
        if (item.readonly) {
          return '-'
        }
        return (
          <MinusCircleFilled
            className='pointer'
            onClick={() => props.remove(item.id)}
          />
        )
      }
    }
  ]

  function renderList () {
    const all = [
      ...list,
      ...resolutions
    ]
    return (
      <FormItem {...tailFormItemLayout}>
        <Table<Row>
          columns={cols}
          className='mg3b'
          pagination={false}
          size='small'
          dataSource={all.map((d, i) => {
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
    <div className='pd3t'>
      <Form
        form={formChild}
        onFinish={handleFinish}
        initialValues={initialValues}
      >
        <FormItem
          label={e('resolutions')}
          {...formItemLayout}
          required
          className='ssh-tunnels-host'
        >
          <Space.Compact>
            <FormItem
              name='width'
              label=''
              required
            >
              <InputNumber
                min={600}
                max={8192}
                placeholder={e('width')}
              />
            </FormItem>
            <span className='pd1x'>x</span>
            <FormItem
              label=''
              name='height'
              required
            >
              <InputNumber
                min={600}
                max={8192}
                placeholder={e('height')}
              />
            </FormItem>
            <Button
              htmlType='submit'
              icon={<CheckOutlined />}
            />
          </Space.Compact>
        </FormItem>
      </Form>

      {renderList()}
    </div>
  )
}
