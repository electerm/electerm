/**
 * transporter UI component
 */
import { useRef } from 'react'
import Tag from '../sftp/transfer-tag'
import { Flex } from 'antd'
import { filesize } from 'filesize'
import {
  CloseCircleOutlined,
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
    fromPath,
    toPath,
    fromPathReal,
    toPathReal,
    typeTo,
    typeFrom,
    percent,
    speed,
    pausing = false,
    leftTime,
    passedTime,
    error,
    inited,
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
  const Icon = !pausing ? PauseCircleOutlined : PlayCircleOutlined
  const pauseTitle = pausing ? e('resume') : e('pause')
  const cls = 'sftp-transport mg1b pd1x'
  const typeFromTitle = e(typeFrom)
  const typeToTitle = e(typeTo)
  const progress = percent === null ? filesize(props.transfer.transferred || 0) : `${percent || 0}%`
  const title = `${typeFromTitle}→${typeToTitle}: ${fromPath} -> ${toPath} ${speed || ''} ${progress}`
  const cancelIcon = (
    <CloseCircleOutlined
      className='transfer-control-icon transfer-control-cancel pointer hover-black font14'
      onClick={cancel}
      title={e('cancel')}
    />
  )
  const toTopIcon = index === 0
    ? null
    : (
      <VerticalAlignTopOutlined
        className='transfer-control-icon pointer hover-black font14'
        onClick={moveToTop}
      />
      )
  const controlIcon = isTransfer
    ? (
      <Icon
        className='flex-child transfer-control-icon pointer hover-black font14'
        onClick={handlePauseOrResume}
        title={pauseTitle}
      />
      )
    : null
  const flexProps = {
    className: cls,
    gap: 3,
    title,
    ref: dom,
    id: `transfer-unit-${id}`,
    draggable: true,
    'data-id': id,
    onDrag,
    onDragEnter,
    onDragExit,
    onDragLeave,
    onDragOver,
    onDragStart,
    onDrop,
    onDragEnd
  }
  return (
    <Flex
      {...flexProps}
    >
      <Flex>
        <Tag
          transfer={{
            typeTo,
            typeFrom,
            error,
            inited
          }}
        />
      </Flex>
      <Flex>
        <span
          className='sftp-file sftp-local-file elli'
          title={fromPath}
        >{fromPathReal || fromPath}
        </span>
      </Flex>
      <Flex>
        <span className='sftp-transfer-arrow'>
          →
        </span>
      </Flex>
      <Flex>
        <span
          className='sftp-file sftp-remote-file elli'
        >{toPathReal || toPath}
        </span>
      </Flex>
      <Flex>
        <span
          className='sftp-file-percent'
        >
          {progress}
          {speed ? `(${speed})` : null}
        </span>
      </Flex>
      <Flex>
        <span
          className='sftp-file-percent'
        >
          {passedTime || '-'}|{leftTime || '-'}
        </span>
      </Flex>
      <Flex>{controlIcon}</Flex>
      <Flex>{cancelIcon}</Flex>
      <Flex>{toTopIcon}</Flex>
    </Flex>
  )
}
