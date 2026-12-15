import { useState } from 'react'
import { Modal } from 'antd'
import { auto } from 'manate/react'
import { getAIConfigsLabel } from '../../common/ai-feature'
import { settingMap } from '../../common/constants'
import TabAIConfigs from '../setting-panel/tab-ai-configs'

// Keep the caller mounted. Only the saved profiles and active provider are
// shared with Settings, not the selection or the narrow-screen navigation.
export default auto(function AIConfigModal ({ store }) {
  const [selected, setSelected] = useState(() => store.activeAIConfig || store.newAIConfig())
  const [mobileView, setMobileView] = useState('content')

  function close () {
    store.showAIConfigModal = false
  }

  const listProps = {
    store,
    type: settingMap.aiConfigs,
    list: store.getSidebarList(settingMap.aiConfigs),
    shouldConfirmDel: true,
    onClickItem: item => {
      setSelected(item)
      setMobileView('content')
    }
  }

  return (
    <Modal
      open
      centered
      className='ai-config-modal'
      title={getAIConfigsLabel()}
      width={1060}
      mask={{ closable: false }}
      onCancel={close}
      footer={null}
    >
      <TabAIConfigs
        store={store}
        settingItem={selected}
        listProps={listProps}
        colProps={{ mobileView, onBack: () => setMobileView('menu'), hidePlaceholder: true }}
        onApplied={close}
      />
    </Modal>
  )
})
