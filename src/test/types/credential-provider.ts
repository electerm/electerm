import {
  connectedToProvider,
  credentialsFromProvider,
  hasCredentialProvider,
  noteWidgets,
  offerSaveToProvider,
  rememberTyped,
  saveToProvider
} from '../../client/common/credential-provider.tsx'
import { credentialOptions, credentialTarget } from '../../client/common/credential-provider-utils.ts'

const provider = noteWidgets(await window.store.listWidgets())
hasCredentialProvider() satisfies boolean
provider?.get.toUpperCase()
// @ts-expect-error The manifest names an exported function.
noteWidgets([{ id: 'vault', state: 'ok', info: { credentialProvider: { get: true } } }])

const tab = { id: 'tab', host: 'server', port: 22, usePasswordManager: true }
const target = credentialTarget({ ...tab, password: 'fixture' })
// @ts-expect-error Lookup targets never include the bookmark password.
target.password?.trim()
if (provider) {
  const response = await window.pre.runGlobalAsync('callWidgetFunc', provider.id, provider.get, target)
  // @ts-expect-error Widgets can return arbitrary data.
  response.pick.toString()
  // @ts-expect-error A widget invocation requires a method name.
  window.pre.runGlobalAsync('callWidgetFunc', provider.id)
}

const answer = await credentialsFromProvider(tab)
credentialOptions(answer, 'ftp').user?.trim()
connectedToProvider(window.store.tabs[0], answer)
if (answer && !answer.newEntry && !answer.declined) {
  answer.password.trim()
  answer.uuid.trim()
}
if (answer?.newEntry) {
  // @ts-expect-error The user still needs to enter a password.
  answer.password.trim()
}
// @ts-expect-error Choosing to create and declining are mutually exclusive.
connectedToProvider(tab, { newEntry: true, declined: true })
// @ts-expect-error Opt-in is a boolean, even when the bookmark has a host.
credentialsFromProvider({ ...tab, usePasswordManager: 'yes' })

rememberTyped(tab.id, { prompts: [{ prompt: 'Password', echo: false }] }, ['fixture'])
// @ts-expect-error Prompt replies are text.
rememberTyped(tab.id, {}, [true])
saveToProvider(tab)
offerSaveToProvider(tab, { username: 'alice', password: 'fixture' })
connectedToProvider(tab, null, { password: 'fixture' })
// @ts-expect-error Typed passwords are strings.
connectedToProvider(tab, answer, { password: 7 })
