import type { StoreConfig } from '../../types/platform'
import { useSyncExternalStore, type ComponentProps } from 'react'
import { Button, Switch } from 'antd'
import { getAIConfigsLabel } from '../../common/ai-feature'
import { agentNotificationHelpLink } from '../../common/constants'
import { requestNotificationPermission } from '../../common/desktop-notification'
import AiCache from '../ai/ai-cache'
import AgentApprovalModeSelect from '../ai/agent-approval-mode-select'
import ActiveAIConfigSelect from '../ai/active-ai-config-select'
import { agentCommandLimit, parseAgentCommandLines } from '../ai/agent-permissions'
import {
  permissionSaveError,
  readAgentCommandAllowlist,
  setAgentCommandAllowlist,
  subscribeAgentPermissions
} from '../ai/agent-permission-preferences'
import message from '../common/message'
import { SettingsHeader, SettingsLabel, SettingsSection } from './settings-layout'
import TextareaConfirm from '../common/textarea-confirm'

const e = window.translate

function readCommandLines () {
  return readAgentCommandAllowlist().join('\n')
}

type SwitchRowProps = ComponentProps<typeof Switch> & {
  id: string
  label: string
  help?: string
}

function SwitchRow ({ id, label, help, ...props }: SwitchRowProps) {
  return (
    <div className='preferences-row'>
      <SettingsLabel htmlFor={id} label={label} help={help} />
      <div className='preferences-control'>
        <Switch id={id} aria-label={label} {...props} />
      </div>
    </div>
  )
}

export default function SettingAI ({ autoCompress, config }: { autoCompress: boolean, config: Partial<StoreConfig> }) {
  const notify = config.agentCompletionNotification !== false
  const commands = useSyncExternalStore(subscribeAgentPermissions, readCommandLines)
  return (
    <div className='preferences'>
      <SettingsHeader
        title='AI'
        action={<Button onClick={() => window.store.toggleAIConfig()}>{getAIConfigsLabel()}</Button>}
      />
      <SettingsSection title={e('common')}>
        <div className='preferences-row'>
          <label className='preferences-label' htmlFor='activeAIConfig'>{e('modelAi')}</label>
          <div className='preferences-control'><ActiveAIConfigSelect id='activeAIConfig' /></div>
        </div>
        <SwitchRow
          id='aiAutoCompress' label={e('autoCompress')} checked={autoCompress}
          onChange={checked => window.store.setAiAutoCompress(checked)}
        />
        <AiCache />
      </SettingsSection>
      <SettingsSection title='Agent'>
        <SwitchRow
          id='agentCompletionNotification'
          label={e('agentCompletionNotification')}
          help={agentNotificationHelpLink}
          checked={notify}
          onChange={checked => {
            if (checked) requestNotificationPermission(window.Notification)
            window.store.setConfig({ agentCompletionNotification: checked })
          }}
        />
        <SwitchRow
          id='agentNotificationSound'
          label={e('agentNotificationSound')}
          help={agentNotificationHelpLink}
          checked={config.agentNotificationSound !== false}
          disabled={!notify}
          onChange={checked => window.store.setConfig({ agentNotificationSound: checked })}
        />
        <div className='preferences-row'>
          <label className='preferences-label' htmlFor='agentApprovalMode'>{e('permission')}</label>
          <div className='preferences-control'><AgentApprovalModeSelect id='agentApprovalMode' /></div>
        </div>
        <div className='preferences-row stacked'>
          <div className='preferences-label'>
            <label htmlFor='agentCommandAllowlist'>{e('agentCommandAllowlist')}</label>
            <small id='agentCommandCount' className='pd1l'>
              {commands ? commands.split('\n').length : 0} / {agentCommandLimit}
            </small>
          </div>
          <TextareaConfirm
            id='agentCommandAllowlist'
            aria-describedby='agentCommandCount'
            getConfirmedValue={readCommandLines}
            rows={3}
            spellCheck={false}
            value={commands}
            onChange={value => {
              if (!setAgentCommandAllowlist(parseAgentCommandLines(value))) {
                message.error(permissionSaveError)
              }
            }}
          />
        </div>
      </SettingsSection>
    </div>
  )
}
