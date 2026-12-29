import React, { useMemo, useCallback, useState, useEffect } from 'react'
import { Select } from 'antd'

const e = window.translate

export default function FontSelect ({
  id,
  value,
  onChange,
  placeholder,
  style
}) {
  const [fonts, setFonts] = useState(window.et.fonts || [])

  useEffect(() => {
    window.store.loadFontList().then(setFonts)
  }, [])

  const options = useMemo(() => {
    return fonts.map(f => ({
      value: f,
      label: (
        <span
          className='iblock'
          style={{ fontFamily: f }}
        >
          {f}
        </span>
      )
    }))
  }, [fonts])

  const handleChange = useCallback((vals) => {
    onChange(vals)
  }, [onChange])

  return (
    <Select
      id={id}
      mode='tags'
      value={value}
      onChange={handleChange}
      className='width-100'
      placeholder={placeholder || e('fontFamily')}
      showSearch
      options={options}
      filterOption={(input, option) =>
        (option?.value ?? '').toLowerCase().includes(input.toLowerCase())}
    />
  )
}
