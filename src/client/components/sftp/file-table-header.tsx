import { Fragment, type MouseEventHandler } from 'react'
import classnames from 'classnames'
import { DownOutlined, UpOutlined } from '@ant-design/icons'
import { Dropdown, type MenuProps } from 'antd'
import DragHandle from '../common/drag-handle'

const e = window.translate

export const columnNames = ['name', 'size', 'modifyTime', 'accessTime', 'owner', 'group', 'mode', 'path', 'ext'] as const

export interface FileColumn {
  id: typeof columnNames[number]
  size: number
  min: number
  max: number
}

export function isColumnName (name: string): name is FileColumn['id'] {
  return columnNames.some(id => id === name)
}

interface Props {
  properties: readonly FileColumn[]
  sortDirection: string
  sortProp: string | null
  onClickName: MouseEventHandler<globalThis.HTMLDivElement>
  onResize: (index: number, size: number) => void
  renderContextMenu: () => MenuProps['items']
  onContextMenu: MenuProps['onClick']
}

export default function FileListTableHeader (props: Props) {
  const { properties, sortDirection, sortProp } = props

  function renderHeaderItem ({ id, size, min, max }: FileColumn, index: number) {
    const next = properties[index + 1]
    const pairSize = next && size + next.size
    const isSorting = sortProp === id
    const cls = classnames(
      'sftp-header-item sftp-header-box sftp-header-name',
      'shi-' + id,
      isSorting && ['is-sorting', sortDirection]
    )
    const text = e(id)
    const directionIcon = isSorting
      ? (sortDirection === 'asc' ? <UpOutlined /> : <DownOutlined />)
      : null
    return (
      <Fragment key={id}>
        <div
          className={cls}
          style={{ flexBasis: size + '%' }}
          data-id={id}
          title={text}
          onClick={props.onClickName}
        >
          {directionIcon} {text}
        </div>
        {next && (
          <DragHandle
            className='sftp-header-handle'
            aria-label={text}
            value={size}
            min={Math.max(min, pairSize - next.max)}
            max={Math.min(max, pairSize - next.min)}
            onResize={value => props.onResize(index, value)}
          />
        )}
      </Fragment>
    )
  }

  return (
    <Dropdown
      menu={{ items: props.renderContextMenu(), onClick: props.onContextMenu }}
      trigger={['contextMenu']}
    >
      <div className='sftp-file-table-header relative' data-touch-menu>
        {properties.map(renderHeaderItem)}
      </div>
    </Dropdown>
  )
}
