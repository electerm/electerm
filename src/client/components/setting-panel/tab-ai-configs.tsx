import type { ComponentProps } from 'react'
import type { DataId } from '../../common/bookmark-types'
import type { ClientStore, NewAIConfig } from '../../types/platform'
import type { AIConfig, AIConfigValues } from '../ai/ai-config-props'
import type { SettingsTabProps } from './setting-modal'
import { auto } from '@electerm/manate/react'
import deepCopy from 'json-deep-copy'
import { getAIConfigName, getAIConfigsLabel } from '../../common/ai-feature'
import AIConfigForm from '../ai/ai-config'
import AIConfigList from '../ai/ai-config-list'
import message from '../common/message'
import SettingCol from './col'

const e = window.translate

type AISelection = AIConfig | NewAIConfig
type AIList = Extract<SettingsTabProps, { settingTab: 'aiConfigs' }>['listProps']

interface StandaloneProps {
  store: ClientStore
  settingTab?: undefined
  settingItem: AISelection
  listProps: Omit<AIList, 'activeItemId' | 'onClickItem'> & {
    onClickItem: (item: AISelection) => void
  }
}

type Props = (SettingsTabProps | StandaloneProps) & {
  colProps?: Omit<ComponentProps<typeof SettingCol>, 'children'>
  onApplied?: () => void
  setSelection?: (item: AISelection) => void
}

export default auto(function TabAIConfigs (props: Props) {
  if (props.settingTab && props.settingTab !== 'aiConfigs') return null
  const {
    store, listProps, colProps, onApplied, setSelection = store.setSettingItem
  } = props
  const settingItem: ClientStore['settingItem'] = props.settingItem
  const appliedId = store.activeAIConfig?.id
  // The selected item is a snapshot. Sync can replace or delete its table row
  // while this editor is open.
  const config: ClientStore['settingItem'] = settingItem.id
    ? listProps.list.find(item => item.id === settingItem.id) || store.newAIConfig()
    : settingItem
  function applyConfig (id: DataId | undefined) {
    if (id === undefined) return
    store.applyAIConfig(id)
    onApplied?.()
  }

  function save (values: Partial<AIConfigValues>, apply: boolean) {
    const saved = store.saveAIConfig({ ...values, id: config.id })
    setSelection(deepCopy(saved))
    if (apply) applyConfig(saved.id)
    message.success(e('saved'))
  }

  return (
    <div className='setting-tabs-ai-configs'>
      <SettingCol
        {...colProps}
        parentLabel={getAIConfigsLabel()}
        currentLabel={config.id ? getAIConfigName(config) : e('new')}
      >
        <AIConfigList
          {...listProps}
          activeItemId={config.id}
          appliedId={appliedId}
          onApply={applyConfig}
          setSelection={setSelection}
        />
        <AIConfigForm
          key={config.id || 'new'}
          initialValues={config}
          onSubmit={save}
          applied={!!config.id && config.id === appliedId}
          onApply={() => applyConfig(config.id)}
        />
      </SettingCol>
    </div>
  )
})
