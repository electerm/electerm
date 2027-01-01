import ListItemActions from '../common/list-item-actions'
import {
  Popconfirm,
  Popover,
  Tooltip,
  Tag
} from 'antd'
import { CloseOutlined, CopyOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { copy } from '../../common/clipboard'
import { maskUrl } from '../../common/mask-url'
import classnames from 'classnames'
import { auto } from '@electerm/manate/react'
import type { WidgetInstance as Instance } from '../../types/widgets'

const e = window.translate

interface Props {
  item: Instance
  active: boolean
  onClick?: (item: Instance) => void
}

export default auto(function WidgetInstance ({ item, active, onClick }: Props) {
  const { id, title, serverInfo, autoRun } = item
  const cls = classnames('item-list-unit', {
    'autorun-active': autoRun,
    active
  })
  const delProps = {
    title: e('del'),
    className: 'pointer list-item-remove'
  }
  const icon = (
    <CloseOutlined
      {...delProps}
    />
  )
  function onConfirm () {
    // delete, not pause: the row must not be started again on the next reload
    window.store.deleteWidgetInstance(id)
  }
  function handleClick () {
    if (onClick) {
      onClick(item)
    }
  }
  const popProps = {
    title: e('del') + '?',
    onConfirm,
    okText: e('del'),
    cancelText: e('cancel'),
    placement: 'top' as const
  }
  const handleCopy = () => {
    if (serverInfo && serverInfo.url) {
      copy(serverInfo.url)
    }
  }
  const handleToggleAutoRun = () => {
    window.store.toggleAutoRunWidget(item)
  }
  const popoverContent = serverInfo
    ? (
      <div className='wil-pop-info'>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <span>URL: {maskUrl(serverInfo.url)}</span>
          <CopyOutlined
            className='pointer mg1l'
            onClick={handleCopy}
          />
        </div>
        <div>Path: {serverInfo.path}</div>
      </div>
      )
    : null
  const tag = autoRun ? <Tag color='green'>{e('autoRun')}</Tag> : null
  const titleDiv = (
    <div
      title={title}
      className='elli pd1y pd2x list-item-title'
    >
      {tag} {title}
    </div>
  )
  return (
    <div
      key={id}
      className={cls}
      onClick={handleClick}
    >
      {
        serverInfo
          ? (
            <Popover
              content={popoverContent}
              trigger='hover'
              placement='top'
            >
              {titleDiv}
            </Popover>
            )
          : titleDiv
      }
      <ListItemActions>
        <Tooltip title='Toggle auto-run'>
          <ThunderboltOutlined
            onClick={handleToggleAutoRun}
          />
        </Tooltip>
        <Popconfirm
          {...popProps}
        >
          {icon}
        </Popconfirm>
      </ListItemActions>
    </div>
  )
})
