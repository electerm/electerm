/**
 * edit modal for the shortcut bar.
 *
 * - tap a candidate to append it to the active list (order = click order)
 * - tap the × on an active item to remove it
 * - build a custom button (label + literal text to send)
 * - search filters the candidate library
 *
 * Rendered through a portal to document.body so it isn't trapped inside the
 * bar's (z-index 400, 44px tall) stacking context — otherwise higher-z app
 * layers would paint over it on mobile.
 */

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Input, Select } from 'antd'
import {
  CloseOutlined,
  ReloadOutlined,
  SearchOutlined
} from '@ant-design/icons'
import classnames from 'classnames'
import Modal from '../common/modal'
import { useSettingsLocale } from '../setting-panel/settings-antd-locale'
import {
  type Modifier,
  type ShortcutButton,
  defaultActive,
  keyOptions,
  modifierOptions,
  isModifier,
  buildComboData,
  buildComboLabel
} from './shortcut-bar-defs'

const e = window.translate
const modifierKeys = modifierOptions.map(m => m.label).join(' / ')

interface Props {
  active: readonly ShortcutButton[]
  candidates: readonly ShortcutButton[]
  isMobile: boolean
  onCancel(): void
  onSave(buttons: ShortcutButton[]): void
}

export default function ShortcutBarEdit (props: Props) {
  const {
    active,
    candidates: allCandidates,
    isMobile,
    onCancel,
    onSave
  } = props

  const optional = useSettingsLocale(window.store.config.language || window.initLanguage).Form.optional
  const [keyword, setKeyword] = useState('')
  const [customMod1, setCustomMod1] = useState<Modifier>()
  // second slot takes a modifier OR a bare key: a modifier stacks onto the
  // first one (Ctrl+Shift+D), a key becomes a prefix typed before the third
  // slot's key (Ctrl+A then D).
  const [customMod2, setCustomMod2] = useState<string>()
  const [customKey, setCustomKey] = useState<string>()

  // antd Select portals its dropdown to document.body by default (~z-index
  // 1050), which renders BEHIND this modal (z-index 1100). Anchor each popup
  // to its trigger's parent so it stays inside the modal's stacking context.
  const popupContainer = (trigger: globalThis.HTMLElement) => trigger.parentElement!

  // edits persist immediately — there is no Save/Cancel, so every change calls
  // onSave to push it live.
  const activeIds = new Set(active.map(b => b.id))

  function handleAddCandidate (btn: ShortcutButton) {
    if (activeIds.has(btn.id)) {
      return
    }
    onSave([...active, { ...btn }])
  }

  function handleRemoveActive (id: string) {
    onSave(active.filter(b => b.id !== id))
  }

  function handleAddCustom () {
    if (!customKey) {
      return
    }
    const key = keyOptions.find(k => k.id === customKey)
    if (!key) {
      return
    }
    const mods = customMod1 ? [customMod1] : []
    let prefix
    if (customMod2) {
      if (isModifier(customMod2)) {
        mods.push(customMod2)
      } else {
        prefix = keyOptions.find(k => k.id === customMod2)
      }
    }
    const label = buildComboLabel(mods, key, prefix)
    const data = buildComboData(mods, key, prefix)
    const id = 'custom-' + label + '-' + Date.now()
    onSave([...active, { id, label, data, custom: true }])
    setCustomMod1(undefined)
    setCustomMod2(undefined)
    setCustomKey(undefined)
  }

  function handleReset () {
    onSave(defaultActive())
  }

  // second slot option list: modifiers first, then the same bare-key list the
  // third slot offers (so Ctrl+A then D is expressible).
  const secondOptions = [
    {
      label: modifierKeys,
      options: modifierOptions.map(m => ({
        value: m.id,
        label: m.label,
        disabled: m.id === customMod1
      }))
    },
    {
      label: e('key'),
      options: keyOptions.map(k => ({
        value: k.id,
        label: k.label
      }))
    }
  ]

  const kw = keyword.trim().toLowerCase()
  const filtered = allCandidates.filter(b => {
    if (!kw) {
      return true
    }
    return b.label.toLowerCase().includes(kw) || b.id.includes(kw)
  })

  function renderActive (b: ShortcutButton) {
    return (
      <div
        key={b.id}
        className='shortcut-active-item'
      >
        <span className='shortcut-active-label'>{b.label}</span>
        <button
          type='button'
          className='shortcut-active-remove'
          onClick={() => handleRemoveActive(b.id)}
        >
          <CloseOutlined />
        </button>
      </div>
    )
  }

  function renderCandidate (b: ShortcutButton) {
    const added = activeIds.has(b.id)
    return (
      <button
        type='button'
        key={b.id}
        className={classnames('shortcut-candidate-item', { added })}
        onClick={() => handleAddCandidate(b)}
      >
        {b.label}
      </button>
    )
  }

  const footer = (
    <div className='custom-modal-footer-buttons shortcut-edit-footer'>
      <button
        type='button'
        className='custom-modal-cancel-btn'
        onClick={handleReset}
      >
        <ReloadOutlined /> {e('reset')}
      </button>
    </div>
  )
  const shortcutsLabel = e('keyboardShortcuts')
  return createPortal(
    <Modal
      open
      title={e('edit')}
      onCancel={onCancel}
      footer={footer}
      width={560}
      zIndex={1100}
      wrapClassName={classnames('shortcut-edit-wrap', { 'is-mobile': isMobile })}
    >
      <div className='shortcut-edit-section'>
        <div className='shortcut-edit-section-title'>{shortcutsLabel}</div>
        <div className='shortcut-active-list'>
          {active.length === 0 && (
            <div className='shortcut-active-empty'>0 {shortcutsLabel}</div>
          )}
          {active.map(renderActive)}
        </div>
      </div>

      <div className='shortcut-edit-section'>
        <div className='shortcut-custom-form'>
          <Input
            prefix={<SearchOutlined />}
            value={keyword}
            onChange={ev => setKeyword(ev.target.value)}
            placeholder={e('search')}
            className='shortcut-search-input'
            allowClear
          />
        </div>
        <div className='shortcut-candidate-list'>
          {filtered.map(renderCandidate)}
        </div>
      </div>

      <div className='shortcut-edit-section'>
        <div className='shortcut-edit-section-title'>+ {shortcutsLabel}</div>
        <div className='shortcut-custom-form'>
          <Select
            value={customMod1}
            onChange={setCustomMod1}
            placeholder={`${modifierKeys} ${optional}`}
            className='shortcut-custom-select'
            allowClear
            getPopupContainer={popupContainer}
            options={modifierOptions.map(m => ({
              value: m.id,
              label: m.label,
              disabled: m.id === customMod2
            }))}
          />
          <Select
            value={customMod2}
            onChange={setCustomMod2}
            placeholder={`${modifierKeys} / ${e('key')} ${optional}`}
            className='shortcut-custom-select'
            allowClear
            showSearch
            optionFilterProp='label'
            getPopupContainer={popupContainer}
            options={secondOptions}
          />
          <Select
            value={customKey}
            onChange={setCustomKey}
            placeholder={e('key')}
            className='shortcut-custom-select shortcut-custom-key'
            allowClear
            showSearch
            optionFilterProp='label'
            getPopupContainer={popupContainer}
            options={keyOptions.map(k => ({
              value: k.id,
              label: k.label
            }))}
          />
          <button
            type='button'
            className='custom-modal-ok-btn shortcut-custom-add'
            disabled={!customKey}
            onClick={handleAddCustom}
          >
            + {shortcutsLabel}
          </button>
        </div>
      </div>
    </Modal>,
    document.body
  )
}
