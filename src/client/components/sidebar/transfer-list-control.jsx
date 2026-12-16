import { Component } from 'react'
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

export default class TransferModalUI extends Component {
  state = {
    filter: 'all'
  }

  handlePauseOrResumeAll = () => {
    const { store } = window
    store.pauseAllTransfer ? store.resumeAll() : store.pauseAll()
  }

  render () {
    const { fileTransfers } = this.props
    const groups = new Map()
    for (const task of fileTransfers) groups.set(task.tabId, task.title)
    const filter = groups.has(this.state.filter) ? this.state.filter : 'all'
    const transfers = filter === 'all' ? fileTransfers : fileTransfers.filter(t => t.tabId === filter)
    const active = transfers.filter(t => t.inited)
    const longest = active.reduce((prev, t) => (t.leftTimeInt > (prev?.leftTimeInt ?? -1) ? t : prev), null)
    const remaining = active.some(t => t.totalBytes === null) ? null : longest?.leftTime
    const paused = window.store.pauseAllTransfer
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
            onClick={this.handlePauseOrResumeAll}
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
