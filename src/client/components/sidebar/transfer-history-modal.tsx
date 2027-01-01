import { useState } from 'react'
import { auto } from '@electerm/manate/react'
import { ClearOutlined, SortAscendingOutlined, SortDescendingOutlined } from '@ant-design/icons'
import { Button, Pagination, Select } from 'antd'
import time from '../../common/time'
import Tag from '../sftp/transfer-tag'
import { filesize } from 'filesize'
import type { TransferHistory } from '../../models/transfer'
import './transfer-history.styl'

const e = window.translate
const sortKeys = ['finishTime', 'startTime', 'typeFrom', 'host', 'fromPath', 'toPath', 'size', 'speed'] as const
type SortKey = typeof sortKeys[number]
const options = sortKeys.map(value => ({ value, label: e(value === 'typeFrom' ? 'type' : value) }))

function timeRange ({ startTime, finishTime }: TransferHistory) {
  const start = startTime && time(startTime)
  const end = finishTime && time(finishTime)
  if (!start || !end) return start || end
  return start + ' → ' + (start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end)
}

export default auto(function TransferHistoryModal () {
  const [pageSize, setPageSize] = useState(5)
  const [page, setPage] = useState(1)
  const [sort, setSort] = useState<SortKey>('finishTime')
  const [descending, setDescending] = useState(true)
  const { transferHistory, clearTransferHistory } = window.store
  // History is already newest-first. Only copy it for a custom ordering.
  const history = sort === 'finishTime' && descending
    ? transferHistory
    : transferHistory.slice().sort((a, b) => {
      const x = a[sort] ?? ''
      const y = b[sort] ?? ''
      if (x === y) return 0
      return (x > y ? 1 : -1) * (descending ? -1 : 1)
    })
  const start = (page - 1) * pageSize
  const direction = e(descending ? 'descending' : 'ascending')
  return (
    <>
      <div className='transfer-toolbar'>
        <Select
          size='small' value={sort} options={options}
          onChange={key => { setSort(key); setPage(1) }}
          popupMatchSelectWidth={false}
          aria-label={e('sort')}
        />
        <Button
          size='small' type='text' title={direction} aria-label={direction}
          icon={descending ? <SortDescendingOutlined /> : <SortAscendingOutlined />}
          onClick={() => { setDescending(!descending); setPage(1) }}
        />
        <Button
          className='transfer-push' size='small' type='text'
          icon={<ClearOutlined />} onClick={clearTransferHistory}
        >
          {e('clear')}
        </Button>
      </div>
      <div className='transfer-rows transfer-history-rows' key={start}>
        {history.slice(start, start + pageSize).map(transfer => (
          <div className='transfer-row' key={transfer.id}>
            <Tag transfer={transfer}>
              <span>{filesize(transfer.size || 0)}</span>
              {transfer.speed && <span className='transfer-meta'>{transfer.speed}</span>}
            </Tag>
            <div className='transfer-stats'>{timeRange(transfer)}</div>
          </div>
        ))}
      </div>
      <Pagination
        size='small' current={page} pageSize={pageSize} total={history.length}
        pageSizeOptions={[5, 10, 20, 50, 100]} showSizeChanger
        hideOnSinglePage={history.length <= 5}
        onChange={(page, size) => { setPage(page); setPageSize(size) }}
      />
    </>
  )
})
