import { useLayoutEffect, useState } from 'react'
import { Modal } from 'antd'
import { auto } from '@electerm/manate/react'
import { getAIConfigsLabel, isAIDisabled } from '../../common/ai-feature'
import { settingMap } from '../../common/constants'
import { requireTermOfUse } from '../../common/term-of-use'
import type { ClientStore, NewAIConfig } from '../../types/platform'
import type { AIConfig } from './ai-config-props'
import TabAIConfigs from '../setting-panel/tab-ai-configs'

// Load setup with the generator so a later network failure cannot strand a
// draft. Quick commands launched outside Settings keep their normal navigation.
export function useAIConfig (onMissing?: () => void) {
  const [show, setShow] = useState(false)

  function ensureAIConfig () {
    if (isAIDisabled()) return false
    if (!window.store.aiConfigMissing()) return true
    if (onMissing) onMissing()
    else requireTermOfUse('ai', () => setShow(true))
    return false
  }

  return {
    ensureAIConfig,
    configModal: show && <AIConfigModal store={window.store} afterClose={() => setShow(false)} />
  }
}

interface AIConfigModalProps {
  store: ClientStore
  afterClose: () => void
}

// Keep the caller mounted. Only the saved profiles and active provider are
// shared with Settings, not the selection or the narrow-screen navigation.
const AIConfigModal = auto(function AIConfigModal ({ store, afterClose }: AIConfigModalProps) {
  useLayoutEffect(() => window.et.deferProfileRefresh?.(settingMap.aiConfigs), [])
  const [open, setOpen] = useState(true)
  const [selected, setSelected] = useState(() => store.activeAIConfig || store.newAIConfig())
  const [mobileView, setMobileView] = useState<'menu' | 'content'>('content')

  const close = () => setOpen(false)

  const listProps = {
    store,
    type: settingMap.aiConfigs,
    list: store.getSidebarList(settingMap.aiConfigs),
    shouldConfirmDel: true,
    onClickItem: (item: AIConfig | NewAIConfig) => {
      setSelected(item)
      setMobileView('content')
    }
  }

  return (
    <Modal
      open={open}
      afterClose={afterClose}
      centered
      className='ai-config-modal'
      rootClassName={store.isTouchDevice ? 'is-touch-device' : undefined}
      title={getAIConfigsLabel()}
      width={1060}
      mask={{ closable: false }}
      onCancel={close}
      footer={null}
    >
      <TabAIConfigs
        store={store}
        settingItem={selected}
        setSelection={setSelected}
        listProps={listProps}
        colProps={{ mobileView, onBack: () => setMobileView('menu'), hidePlaceholder: true, resizable: false }}
        onApplied={close}
      />
    </Modal>
  )
})
