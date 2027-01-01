// Compile-only contracts shared by bookmark, jump host and profile forms.
import { createElement } from 'react'
import type { FormInstance } from 'antd'
import type { BookmarkFormValues } from '../../client/types/bookmark-form'
import type { Profile } from '../../client/models/profile'
import type { ClientStore } from '../../client/types/platform'
import renderAuth from '../../client/components/bookmark-form/common/render-auth-ssh'
import { authLabel } from '../../client/components/bookmark-form/common/ssh-auth-type-selector'
import SshHostSelector from '../../client/components/bookmark-form/common/ssh-host-selector'
import { AgentIdentityField } from '../../client/components/bookmark-form/common/ssh-agent'
import SshAgentKeys from '../../client/components/bookmark-form/common/ssh-agent-keys'
import GenerateSshKeyModal, { defaultKeyFileName, sshKeyTypes } from '../../client/components/bookmark-form/common/generate-ssh-key-modal'

declare const store: ClientStore
declare const form: FormInstance<BookmarkFormValues>
declare const profile: FormInstance<Profile>
renderAuth({ store, form, authType: 'profiles', profileFilter: row => !!row.id })
renderAuth({ store, form: profile })
renderAuth({ store, form: profile, authType: 'password', formItemName: ['telnet', 'password'] })
// @ts-expect-error The nested password field must name the Telnet password.
renderAuth({ store, form: profile, authType: 'password', formItemName: ['telnet', 'username'] })
authLabel('privateKey') satisfies string
// @ts-expect-error The agent is a separate setting from the authentication mode.
authLabel('agent')

createElement(SshHostSelector, {
  form,
  ips: ['127.0.0.1'],
  useIp: (target, ip) => target.setFieldsValue({ host: ip }),
  onPaste: (event, target) => target.setFieldsValue({ host: event.clipboardData.getData('Text') })
})
createElement(AgentIdentityField, {})
createElement(AgentIdentityField, { defaults: { useSshAgent: false, sshAgent: 'none' } })
// @ts-expect-error The agent socket must be a path.
createElement(AgentIdentityField, { defaults: { sshAgent: false } })
declare const onCancel: () => void
createElement(SshAgentKeys, { onCancel, onSelect: fingerprint => form.setFieldsValue({ agentIdentity: fingerprint }) })
window.pre.runGlobalAsync('listAgentIdentities').then(agent => agent?.identities[0].fingerprint.toUpperCase())
// @ts-expect-error The picker only accepts a socket path.
window.pre.runGlobalAsync('listAgentIdentities', 22)
// @ts-expect-error Provider changes only support load and unload.
window.pre.runGlobalAsync('changeSshProvider', 'refresh')

sshKeyTypes.forEach(({ value }) => defaultKeyFileName[value].toUpperCase())
createElement(GenerateSshKeyModal, {
  open: false,
  onCancel,
  onGenerated: (key, passphrase) => {
    form.setFieldsValue({ privateKeyPath: key.privateKeyPath, passphrase })
    // @ts-expect-error The generated key result only records whether it was protected.
    key.passphrase.toUpperCase()
  }
})
