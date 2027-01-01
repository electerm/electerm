/**
 * transporter UI component
 */
import type { DragEvent } from 'react'
import type { FileTransfer } from '../../models/transfer'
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
import { action } from '@electerm/manate'
import { addClass, removeClass } from '../../common/class'
import { refsStatic } from '../common/ref'
import { isDropAfterHalf, setDropIndicator, clearDropIndicator } from '../../common/drop-position'
import './transfer.styl'

const e = window.translate

type RowDrag = DragEvent<globalThis.HTMLDivElement>

interface Props {
  transfer: FileTransfer
  index: number
}

export default function Transporter (props: Props) {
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
  const { index } = props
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

  function onDrag (e: RowDrag) {
    addClass(e.currentTarget, onDragCls)
  }

  function updateDropIndicator (e: RowDrag) {
    clearCls()
    setDropIndicator(e.currentTarget, isDropAfterHalf(e, e.currentTarget))
  }

  function onDragEnter (e: RowDrag) {
    e.preventDefault()
    updateDropIndicator(e)
  }

  function onDragExit () {
    // debug('ondragexit')
  }

  function onDragLeave (e: RowDrag) {
    clearDropIndicator(e.currentTarget)
  }

  function onDragOver (e: RowDrag) {
    // debug('ondragover')
    e.preventDefault()
    updateDropIndicator(e)
  }

  function onDragStart (e: RowDrag) {
    // The DOM stringifies numbers, but transfer IDs are compared by identity.
    e.dataTransfer.setData('id', JSON.stringify(id))
  }

  function onDrop (e: RowDrag) {
    e.preventDefault()
    // React keeps currentTarget on the row even when the drop hits an icon.
    const row = e.currentTarget
    clearDropIndicator(row)
    const data = e.dataTransfer.getData('id')
    if (!data) return
    let fromId: unknown
    try {
      fromId = JSON.parse(data)
    } catch {
      // A drop from outside the queue need not contain a transfer ID.
      return
    }
    if (id === fromId || (typeof fromId !== 'string' && typeof fromId !== 'number')) return

    const arr = window.store.fileTransfers
    const indexFrom = arr.findIndex(t => t.id === fromId)
    const indexDrop = arr.findIndex(t => t.id === id)
    // bottom half of the target row => insert after it, so the last
    // transfer can receive a drop (append to the end of the queue).
    const insertAfter = isDropAfterHalf(e, row)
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

  function onDragEnd (e: RowDrag) {
    removeClass(e.currentTarget, onDragCls)
    clearCls()
    clearDropIndicator(e.currentTarget)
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
