import { Component } from 'react'
import type { FileTransfer } from '../../models/transfer'
import {
  Button, Select
} from 'antd'
import Transport from './transport-ui'
import { transferSummary } from '../file-transfer/transfer-speed-format'
import {
  PlayCircleOutlined,
  PauseCircleOutlined,
  ClockCircleOutlined
} from '@ant-design/icons'

const e = window.translate

interface Props {
  fileTransfers: readonly FileTransfer[]
}

interface State {
  filter: FileTransfer['tabId']
}

export default class TransferModalUI extends Component<Props, State> {
  state: State = {
    filter: 'all'
  }

  render () {
    const { fileTransfers } = this.props
    const groups = new Map<FileTransfer['tabId'], FileTransfer['title']>()
    for (const task of fileTransfers) groups.set(task.tabId, task.title)
    const filter = groups.has(this.state.filter) ? this.state.filter : 'all'
    const transfers = filter === 'all' ? fileTransfers : fileTransfers.filter(t => t.tabId === filter)
    const active = transfers.filter(t => t.inited)
    const longest = active.reduce<FileTransfer | null>((prev, t) => (Number(t.leftTimeInt) > (prev?.leftTimeInt ?? -1) ? t : prev), null)
    const remaining = active.some(t => t.totalBytes === null) ? null : longest?.leftTime
    const paused = fileTransfers.every(t => t.pausing || t.typeFrom === t.typeTo)
    const pauseLabel = e(paused ? 'resume' : 'pause') + ' · ' + e('all')
    return (
      <>
        <div className='transfer-toolbar'>
          <Select
            size='small'
            value={filter}
            onChange={filter => this.setState({ filter })}
            popupMatchSelectWidth={false}
            options={[
              { value: 'all', label: e('all') },
              ...Array.from(groups, ([value, label]) => ({ value, label }))
            ]}
          />
          <span className='transfer-meta'>{active.length} / {transfers.length}</span>
          <span className='transfer-meta'>{transferSummary(transfers).progress}</span>
          {remaining && <span className='transfer-meta'><ClockCircleOutlined /> {remaining}</span>}
          <Button
            className='transfer-push' type='text' size='small'
            title={pauseLabel} aria-label={pauseLabel}
            disabled={!fileTransfers.some(t => t.typeFrom !== t.typeTo)}
            onClick={paused ? window.store.resumeAll : window.store.pauseAll}
            icon={paused ? <PlayCircleOutlined /> : <PauseCircleOutlined />}
          />
          <Button danger type='text' size='small' onClick={() => window.store.cancelAll()}>
            {e('cancelAll')}
          </Button>
        </div>
        <div className='transfer-rows'>
          {transfers.map((transfer, index) => (
            <Transport transfer={transfer} index={index} key={transfer.id} />
          ))}
        </div>
      </>
    )
  }
}
