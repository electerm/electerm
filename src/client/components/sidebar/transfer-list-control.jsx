import Tag from '../sftp/transfer-tag'
import { filesize } from 'filesize'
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

  render () {
    const { fileTransfers, results, zh } = this.props
    const groups = new Map()
    for (const task of fileTransfers) groups.set(task.tabId, task.title)
    const filter = groups.has(this.state.filter) ? this.state.filter : 'all'
    const transfers = filter === 'all' ? fileTransfers : fileTransfers.filter(t => t.tabId === filter)
    const active = transfers.filter(t => t.inited)
    const longest = active.reduce((prev, t) => (t.leftTimeInt > (prev?.leftTimeInt ?? -1) ? t : prev), null)
    const remaining = active.some(t => t.totalBytes === null) ? null : longest?.leftTime
    const paused = fileTransfers.every(t => t.pausing || t.typeFrom === t.typeTo)
    const pauseLabel = e(paused ? 'resume' : 'pause') + ' · ' + e('all')
    return (
      <>
        {fileTransfers.length > 0 && (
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
        )}
        <div className='transfer-rows'>
          {transfers.map((transfer, index) => (
            <Transport transfer={transfer} index={index} key={transfer.id} zh={zh} />
          ))}
          {results.filter(item => filter === 'all' || item.tabId === filter).map(item => (
            <div className='transfer-row upload-result' key={item.id}>
              <Tag transfer={item}>
                {item.error
                  ? <span className='transfer-result failed'>{zh ? '上传失败' : 'Upload failed'}</span>
                  : item.skipped
                    ? <span>{zh ? '已跳过部分文件' : 'Some entries skipped'}</span>
                    : <span className='transfer-result'>{zh ? '上传完成' : 'Uploaded'} · 100%</span>}
                {!item.error && item.size != null && <span className='transfer-meta'>{filesize(item.size)}</span>}
              </Tag>
            </div>
          ))}
        </div>
      </>
    )
  }
}
