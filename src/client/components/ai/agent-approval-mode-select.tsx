import { useSyncExternalStore } from 'react'
import { Select, type SelectProps } from 'antd'
import message from '../common/message'
import { permissionSaveError, readAgentApprovalMode, setAgentApprovalMode, subscribeAgentPermissions } from './agent-permission-preferences'

const e = window.translate

type Props = Pick<SelectProps, 'id' | 'size' | 'variant'>

export default function AgentApprovalModeSelect (props: Props) {
  const value = useSyncExternalStore(subscribeAgentPermissions, readAgentApprovalMode)
  return (
    <Select
      {...props}
      aria-label={e('permission')}
      value={value}
      onChange={next => {
        if (!setAgentApprovalMode(next)) message.error(permissionSaveError)
      }}
      popupMatchSelectWidth={false}
      options={[
        { value: 'manual', label: e('agentManualApproval') },
        { value: 'auto', label: e('agentAutoApproval') }
      ]}
    />
  )
}
