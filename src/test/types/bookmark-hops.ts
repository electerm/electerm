// Compile-only contracts for the bookmark editor and the session tunnel control.
import type { FormInstance } from 'antd'
import type { DataId } from '../../client/common/bookmark-types'
import type { BookmarkFormValues, BookmarkHop } from '../../client/types/bookmark-form'
import ConnectionHopping from '../../client/components/bookmark-form/common/connection-hopping'
import ConnectionHoppingForm from '../../client/components/bookmark-form/common/connection-hopping-form'
import SshTunnels from '../../client/components/bookmark-form/common/ssh-tunnels'
import SshTunnelForm, { defaultInitialValues, type Tunnel } from '../../client/components/bookmark-form/common/ssh-tunnel-form'

declare const form: FormInstance<BookmarkFormValues>
declare const hopForm: FormInstance<BookmarkHop>
declare const tunnelForm: FormInstance<Tunnel>
const { store } = window

const hop = { id: 0, bookmarkId: 7, host: 'jump', port: '22', profile: 3, useSshAgent: false }
const formData = { type: 'vnc', connectionHoppings: [hop, { id: '0', sshAgent: '/tmp/agent' }] } as const
ConnectionHopping({ store, form, formData, trim: value => value.trim() })
ConnectionHoppingForm({
  store,
  formChild: hopForm,
  initialValues: { port: 22, authType: 'password' },
  authTypes: ['profiles', 'privateKey'],
  onFinish (data) {
    data.bookmarkId satisfies DataId | undefined
    data.useSshAgent satisfies boolean | undefined
    form.setFieldsValue({ connectionHoppings: [data] })
    // @ts-expect-error A selected bookmark can carry a numeric profile ID.
    data.profile?.trim()
  }
})
ConnectionHoppingForm({ store, isEdit: true, initialValues: hop, onFinish: hopForm.setFieldsValue })
// @ts-expect-error Agent sockets are paths, independent of the enabled flag.
ConnectionHopping({ store, form, formData: { connectionHoppings: [{ sshAgent: false }] } })
// @ts-expect-error SSH agent selection is separate from the authentication tabs.
ConnectionHopping({ store, form, formData, authTypes: ['agent'] })

const tunnel = { id: 0, name: 'SOCKS', sshTunnel: 'remoteDynamicForward', sshTunnelRemotePort: '1080' }
SshTunnels({ form, formData: { sshTunnels: [tunnel, defaultInitialValues] } })
SshTunnelForm({ formChild: tunnelForm, isEdit: true, initialValues: tunnel, onFinish: tunnelForm.setFieldsValue })
SshTunnelForm({
  formChild: tunnelForm,
  initialValues: defaultInitialValues,
  disabled: false,
  submitLabel: window.translate('start'),
  onFinish (data) {
    data.id satisfies DataId | undefined
    data.sshTunnelLocalPort satisfies string | number | null | undefined
    form.setFieldsValue({ sshTunnels: [data] })
    // @ts-expect-error Older tunnel ports may still be strings.
    data.sshTunnelRemotePort?.toFixed()
  }
})
// @ts-expect-error A port can be a number or legacy string, never a boolean.
SshTunnels({ form, formData: { sshTunnels: [{ sshTunnelLocalPort: true }] } })
