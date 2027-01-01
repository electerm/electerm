import type { FormInstance } from 'antd'
import type { ConnectionType } from '../../client/common/constants/connection'
import type { BookmarkConfig, BookmarkFormValues, BookmarkTab } from '../../client/types/bookmark-form'
import { bookmarkFormValues, createBaseInitValues } from '../../client/components/bookmark-form/common/init-values.ts'
import { commonFields, getTerminalSettings, sshAuthFields } from '../../client/components/bookmark-form/config/common-fields.ts'
import sessions from '../../client/components/bookmark-form/config/session-config.ts'

declare const protocol: ConnectionType
declare const form: FormInstance<BookmarkFormValues>
const config: BookmarkConfig = sessions[protocol]
sessions.ssh.initValues({ bookmarkGroups: window.store.bookmarkGroups })
const initial = config.initValues({
  formData: { id: 5, host: 'box', importedOption: true },
  bookmarkGroups: [{ id: 2, bookmarkIds: [5] }],
  store: { config: { terminalType: 'xterm' } }
})
initial.type satisfies ConnectionType
initial.category satisfies number | string | undefined
initial.terminalBackground?.terminalBackgroundImagePath?.trim()
const saved = bookmarkFormValues(config, form, { title: 'Box' }, initial)
saved.connectionHoppings?.[0].host?.trim()
saved.runScripts?.some(step => step.type === 'expect' && step.prompt?.trim())
sessions.ssh.initValues({}).type satisfies 'ssh'
sessions.ftp.tabs({ hasProxy: true }) satisfies BookmarkTab[]
const remote = sessions['electerm-remote']
remote.type satisfies 'electerm-remote'
remote.fields[0].name satisfies string
remote.formValues({ host: '127.0.0.1' }).remoteRoom?.trim()
commonFields.envLang.normalize(undefined).toUpperCase()
for (const field of sshAuthFields) {
  if (field.type === 'sshHostSelector') field.name satisfies 'host'
  if (field.type === 'profileItem') field.profileFilter({ id: 2, ftp: { host: 'server' } })
}

// @ts-expect-error The registry contains only supported protocols.
sessions.sftp.initValues({})
// @ts-expect-error A config must initialize its own protocol.
sessions.ssh satisfies BookmarkConfig<'serial'>
// @ts-expect-error The flat Remote form also accepts only typed bookmark values.
remote.formValues({ host: 123 })
// @ts-expect-error The proxy flag is a boolean.
sessions.ftp.tabs({ hasProxy: 'proxy' })
// @ts-expect-error Switches bind boolean fields.
getTerminalSettings({ type: 'switch', name: 'port', label: '', valuePropName: 'checked' })
// @ts-expect-error Serial data bits are numeric options.
getTerminalSettings({ type: 'select', name: 'dataBits', label: '', options: [{ label: '8', value: '8' }] })
// @ts-expect-error The host must be text, even on a sparse imported row.
sessions.ssh.initValues({ formData: { host: false } })
// @ts-expect-error Defaults reject misspelled names despite allowing imported options.
createBaseInitValues({}, 'ssh', { enableSfftp: true })
// @ts-expect-error Form values retain the type of every jump host.
bookmarkFormValues(config, form, { connectionHoppings: [{ port: false }] })
