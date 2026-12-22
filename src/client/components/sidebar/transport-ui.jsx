/**
 * transporter UI component
 */
import { useRef } from 'react'
import Tag from '../sftp/transfer-tag'
import { Button } from 'antd'
import { filesize } from 'filesize'
import {
  ClockCircleOutlined,
  CloseOutlined,
  HourglassOutlined,
  PlayCircleOutlined,
  PauseCircleOutlined,
  VerticalAlignTopOutlined
} from '@ant-design/icons'
import { action } from 'manate'
import { addClass, removeClass } from '../../common/class'
import { refsStatic } from '../common/ref'
import { isDropAfterHalf, setDropIndicator, clearDropIndicator } from '../../common/drop-position'
import './transfer.styl'

const e = window.translate

export default function Transporter (props) {
  const dom = useRef()
  const {
    typeTo,
    typeFrom,
    percent,
    speed,
    pausing = false,
    leftTime,
    passedTime,
    id
  } = props.transfer
  const { index, zh } = props
  const onDragCls = 'ondrag-tr'
  const onDragOverCls = 'dragover-tr'
  function moveToTop () {
    refsStatic.get('transfer-queue')?.addToQueue(
      'moveTop',
      id
    )
  }
  function cancel () {
    refsStatic.get('transfer-queue')?.addToQueue(
      'delete',
      id
    )
  }
  function handlePauseOrResume () {
    refsStatic.get('transfer-queue')?.addToQueue(
      'update',
      id,
      {
        pausing: !pausing
      }
    )
  }

  function clearCls () {
    document.querySelectorAll('.' + onDragOverCls).forEach((d) => {
      removeClass(d, onDragOverCls)
    })
  }

  function onDrag () {
    addClass(dom.current, onDragCls)
  }

  function updateDropIndicator (e) {
    clearCls()
    setDropIndicator(dom.current, isDropAfterHalf(e, dom.current))
  }

  function onDragEnter (e) {
    e.preventDefault()
    updateDropIndicator(e)
  }

  function onDragExit () {
    // debug('ondragexit')
  }

  function onDragLeave () {
    clearDropIndicator(dom.current)
  }

  function onDragOver (e) {
    // debug('ondragover')
    e.preventDefault()
    updateDropIndicator(e)
  }

  function onDragStart (e) {
    // debug('ondragstart')
    // debug(e.target)
    e.dataTransfer.setData('id', JSON.stringify(dom.current.getAttribute('data-id')))
    // e.effectAllowed = 'copyMove'
  }

  function onDrop (e) {
    e.preventDefault()
    clearDropIndicator(dom.current)
    const { target } = e
    if (!target) {
      return
    }
    let onDropTab = target
    while (onDropTab) {
      if (onDropTab.classList && onDropTab.classList.contains('sftp-transport')) {
        break
      }
      onDropTab = onDropTab.parentElement
    }
    const fromId = JSON.parse(e.dataTransfer.getData('id'))
    if (!onDropTab || !fromId) {
      return
    }

    const dropId = onDropTab.getAttribute('data-id')
    if (!dropId || dropId === fromId) {
      return
    }

    const arr = window.store.fileTransfers
    const indexFrom = arr.findIndex(t => t.id === fromId)
    const indexDrop = arr.findIndex(t => t.id === dropId)
    // bottom half of the target row => insert after it, so the last
    // transfer can receive a drop (append to the end of the queue).
    const insertAfter = isDropAfterHalf(e, onDropTab)
    if (indexFrom >= 0 && indexDrop >= 0) {
      // Reorder tabs and update batch
      action(function () {
        const [tr] = arr.splice(indexFrom, 1)
        let insertIndex = insertAfter ? indexDrop + 1 : indexDrop
        if (indexFrom < insertIndex) {
          insertIndex = insertIndex - 1
        }
        arr.splice(insertIndex, 0, tr)
      })()
    }
  }

  function onDragEnd (e) {
    removeClass(dom.current, onDragCls)
    clearCls()
    clearDropIndicator(dom.current)
    e && e.dataTransfer && e.dataTransfer.clearData()
  }
  const isTransfer = typeTo !== typeFrom
  const queued = !props.transfer.inited && !props.transfer.error
  const Icon = !pausing ? PauseCircleOutlined : PlayCircleOutlined
  const pauseTitle = pausing ? e('resume') : e('pause')
  const progress = percent === null ? filesize(props.transfer.transferred || 0) : `${percent || 0}%`
  return (
    <div
      className='sftp-transport transfer-row'
      ref={dom}
      id={`transfer-unit-${id}`}
      draggable
      data-touch-drag='transfer'
      data-id={id}
      onDrag={onDrag}
      onDragEnter={onDragEnter}
      onDragExit={onDragExit}
      onDragLeave={onDragLeave}
      onDragOver={onDragOver}
      onDragStart={onDragStart}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      <Tag transfer={props.transfer}>
        {index > 0 && (
          <Button
            size='small' type='text' icon={<VerticalAlignTopOutlined />}
            title={e('top')} aria-label={e('top')} onClick={moveToTop}
          />
        )}
        {isTransfer && (
          <Button
            size='small' type='text' icon={<Icon className='transfer-control-icon' />}
            title={pauseTitle} aria-label={pauseTitle} onClick={handlePauseOrResume}
          />
        )}
        <Button
          size='small' type='text' icon={<CloseOutlined />}
          title={e('cancel')} aria-label={e('cancel')} onClick={cancel}
        />
      </Tag>
      <div className='transfer-stats'>
        {!queued && typeFrom === 'local' && typeTo === 'remote' && (
          <span>{pausing ? (zh ? '已暂停' : 'Paused') : props.transfer.status === 'active' ? (zh ? '上传中' : 'Uploading') : (zh ? '准备中' : 'Preparing')}</span>
        )}
        {percent !== null && (
          <div className='transfer-track'>
            <div className={pausing ? 'paused' : ''} style={{ width: `${percent || 0}%` }} />
          </div>
        )}
        {queued
          ? <span><HourglassOutlined /> {e('queued')}</span>
          : <strong>{progress}</strong>}
        {speed && !pausing && <span>{speed}</span>}
        {passedTime && <span><ClockCircleOutlined /> {passedTime}</span>}
        {leftTime && !pausing && <span><HourglassOutlined /> {leftTime}</span>}
      </div>
    </div>
  )
}
