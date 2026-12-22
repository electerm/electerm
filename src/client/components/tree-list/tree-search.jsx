import React, { useState, memo, useCallback, useEffect, useRef } from 'react'
import { Space, Button } from 'antd'
import { SortAscendingOutlined, CaretUpOutlined, CaretDownOutlined } from '@ant-design/icons'
import Search from '../common/search'

function cycleSort (currentField, currentDir, clickedField) {
  if (currentField === clickedField) {
    if (currentDir === 'asc') {
      return { field: clickedField, dir: 'desc' }
    }
    if (currentDir === 'desc') {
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
}) {
  const [searchTerm, setSearchTerm] = useState(keyword)
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)

  useEffect(() => {
    if (!keyword) setSearchTerm(term => term.trim() ? '' : term)
  }, [keyword])

  const handleChange = (e) => {
    setSearchTerm(e.target.value)
    onSearch(e.target.value)
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape' && (open || searchTerm)) {
      e.stopPropagation()
      e.preventDefault()
      if (open) setOpen(false)
      else {
        setSearchTerm('')
        onSearch('')
      }
    } else onKeyDown?.(e)
  }

  const handleSortClick = useCallback((field) => {
    const next = cycleSort(sort?.field, sort?.dir, field)
    onSortChange(next)
  }, [sort, onSortChange])

  const handleTriggerClick = () => {
    setOpen(v => !v)
  }

  const handleItemClick = (field) => {
    handleSortClick(field)
  }

  const isSortActive = !!sort?.field

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) {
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
          placeholder={/^zh/i.test(window.initLanguage || window.store.config.language) ? '搜索名称、主机、用户或分组' : window.translate('search')}
          allowClear
          autoFocus={autoFocus}
        />
        <Button
          className={`tree-sort-trigger pointer${isSortActive ? ' active' : ''}`}
          title={window.translate('sort')}
          onClick={handleTriggerClick}
          icon={<SortAscendingOutlined />}
        />
      </Space.Compact>
      <div className='tree-sort-dropdown'>
        {['title', 'host'].map(field => {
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
