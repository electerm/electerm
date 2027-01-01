import { useState, memo, useCallback, useEffect, useRef, type ChangeEvent, type KeyboardEvent } from 'react'
import { debounce } from 'lodash-es'
import { Space, Button } from 'antd'
import { SortAscendingOutlined, CaretUpOutlined, CaretDownOutlined } from '@ant-design/icons'
import Search from '../common/search'
import runIdle from '../../common/run-idle'

const sortFields = ['title', 'host'] as const
type SortField = typeof sortFields[number]
export interface TreeSort {
  field: SortField
  dir: 'asc' | 'desc'
}

export function readTreeSort (value: unknown): TreeSort | null {
  if (!value || typeof value !== 'object' || !('field' in value) || !('dir' in value)) return null
  const { field, dir } = value
  if ((field === 'title' || field === 'host') && (dir === 'asc' || dir === 'desc')) return { field, dir }
  return null
}

interface Props {
  onSearch(keyword: string): void
  keyword: string
  autoFocus?: boolean
  onKeyDown?(e: KeyboardEvent<globalThis.HTMLInputElement>): void
  sort: TreeSort | null
  onSortChange(sort: TreeSort | null): void
}

function cycleSort (current: TreeSort | null, clickedField: SortField): TreeSort | null {
  if (current?.field === clickedField) {
    if (current.dir === 'asc') {
      return { field: clickedField, dir: 'desc' }
    }
    if (current.dir === 'desc') {
      return null
    }
  }
  return { field: clickedField, dir: 'asc' }
}

export default memo(function TreeSearchComponent ({
  onSearch,
  keyword,
  autoFocus,
  onKeyDown,
  sort,
  onSortChange
}: Props) {
  const [searchTerm, setSearchTerm] = useState(keyword)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<globalThis.HTMLDivElement>(null)

  const performSearch = debounce((term: string) => {
    runIdle(() => {
      onSearch(term)
    })
  })

  const handleChange = (e: ChangeEvent<globalThis.HTMLInputElement>) => {
    const term = e.target.value
    setSearchTerm(term)
    performSearch(term)
  }

  const handleKeyDown = (e: KeyboardEvent<globalThis.HTMLInputElement>) => {
    if (onKeyDown) {
      onKeyDown(e)
    }
  }

  const handleSortClick = useCallback((field: SortField) => {
    const next = cycleSort(sort, field)
    onSortChange(next)
  }, [sort, onSortChange])

  const handleTriggerClick = () => {
    setOpen(v => !v)
  }

  const handleItemClick = (field: SortField) => {
    handleSortClick(field)
  }

  const isSortActive = !!sort?.field

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: globalThis.MouseEvent) => {
      if (wrapRef.current && e.target instanceof globalThis.Node && !wrapRef.current.contains(e.target)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', onMouseDown)
    return () => document.removeEventListener('mousedown', onMouseDown)
  }, [open])

  return (
    <div className={`tree-sort-wrap iblock${open ? ' open' : ''}`} ref={wrapRef}>
      <Space.Compact className='width-100'>
        <Search
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          value={searchTerm}
          allowClear
          autoFocus={autoFocus}
        />
        <Button
          className={`tree-sort-trigger pointer${isSortActive ? ' active' : ''}`}
          onClick={handleTriggerClick}
          icon={<SortAscendingOutlined />}
        />
      </Space.Compact>
      <div className='tree-sort-dropdown'>
        {sortFields.map(field => {
          const isActive = sort?.field === field
          const isAsc = isActive && sort?.dir === 'asc'
          const isDesc = isActive && sort?.dir === 'desc'
          const cap = window.translate(field)
          return (
            <div
              key={field}
              className={`tree-sort-popover-item${isActive ? ' active' : ''}`}
              onClick={() => handleItemClick(field)}
            >
              {isDesc
                ? <CaretDownOutlined />
                : <CaretUpOutlined className={isAsc ? '' : 'hidden'} />}
              {cap}
            </div>
          )
        })}
      </div>
    </div>
  )
})
