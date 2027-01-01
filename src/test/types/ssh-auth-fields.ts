// Compile-only checks for imported bookmarks, SSH editors and launch options.
import { fixBookmarks } from '../../client/common/db-fix.ts'
import parseBookmarkImport from '../../client/common/parse-bookmark-import.ts'
import {
  cliSshAuthFields, editedSshAuthFields, mergeSshIdentity, resolveSshAuth, savedSshAuthFields,
  sshFormValues, syncSavedSshIdentity, upgradeSshBookmark, usesSshProfile
} from '../../client/common/ssh-auth-fields.ts'

declare const input: unknown
const raw = parseBookmarkImport(input).bookmarks
// @ts-expect-error A parsed ID does not verify the imported host.
savedSshAuthFields({}, raw[0])
// @ts-expect-error Profile resolution expects a checked endpoint.
resolveSshAuth(raw[0], [])
// @ts-expect-error Launch options require a checked endpoint.
cliSshAuthFields(raw[0])
// @ts-expect-error Overwriting the host cannot validate a password or any other JSON field.
resolveSshAuth({ ...raw[0], host: 'checked' }, [])
const [unverified] = fixBookmarks(raw)
// @ts-expect-error Legacy upgrades also leave the imported password unchecked.
resolveSshAuth({ ...unverified, host: 'checked', authType: 'password', connectionHoppings: [] }, [])
unverified.id satisfies string | number
unverified.proxy.toUpperCase()
// @ts-expect-error An imported RDP bookmark can still have a non-string mode.
unverified.authType?.trim()
// @ts-expect-error Only array-valued connectionHoppings are upgraded.
unverified.connectionHoppings?.map(Object.keys)
// @ts-expect-error The import can preserve existing runScripts of unknown shape.
unverified.runScripts?.map(Object.keys)
fixBookmarks([{ sshTunnel: 'dynamicForward', sshTunnelLocalPort: '1080', proxy: null }])
const [imported] = fixBookmarks([{
  id: 7,
  color: 'blue',
  proxy: { proxyType: 5, proxyIp: 'localhost', proxyPort: '1080' },
  sshTunnel: { sshTunnel: 'dynamicForward', sshTunnelLocalPort: 1080 },
  loginScript: 'pwd',
  loginScriptDelay: null,
  connectionHoppings: [null, false, [], { host: 'jump' }]
}])
imported.id.toFixed()
imported.color.toUpperCase()
imported.proxy.toUpperCase()
imported.sshTunnels?.[0].sshTunnel?.toUpperCase()
imported.runScripts?.[0].script?.toUpperCase()
imported.connectionHoppings?.[0] satisfies Record<string, unknown> | undefined
// @ts-expect-error The legacy script field is removed on migration.
imported.loginScript.toUpperCase()

// @ts-expect-error An imported hop is filtered to an object, without checking its fields.
resolveSshAuth(imported, [])
const upgraded = upgradeSshBookmark({ host: 'example', authType: 'agent' as const, password: 'old' })
// @ts-expect-error Legacy auth modes may change during the upgrade.
upgraded.authType satisfies 'agent'
const active = resolveSshAuth(upgraded, [{ id: 7, identityFiles: ['team'] }] as const)
// @ts-expect-error A profile can remove the bookmark password.
active.password.toUpperCase()
// @ts-expect-error A legacy hop can return the profile ID itself.
usesSshProfile({ profile: 7 }) satisfies boolean

const submitted = sshFormValues({ getFieldsValue: () => ({ privateKeyPath: 'key' }) }, {})
const saved = savedSshAuthFields(submitted, { identityFiles: ['team'] }, { editIdentityFiles: true })
syncSavedSshIdentity({ setFieldsValue: fields => fields.privateKeyPath?.trim() }, saved)
cliSshAuthFields(saved, 'key', '/cwd').authType satisfies 'password' | 'privateKey' | 'profiles'
// @ts-expect-error The import preview accepts arbitrary JSON and only checks the outer object.
editedSshAuthFields(saved, input).host.toUpperCase()
// @ts-expect-error An arbitrary JSON edit does not produce a validated Endpoint.
resolveSshAuth(editedSshAuthFields({}, { host: 21 }), [])
// @ts-expect-error A jump host may still have a non-string host after an upgrade.
resolveSshAuth(upgradeSshBookmark({ connectionHoppings: [{ host: 21 }] }), [])
// @ts-expect-error Explicit identity lists must contain paths.
mergeSshIdentity(null, { identityFiles: [1] })

declare const checked: import('../../client/models/profile').Endpoint
resolveSshAuth(upgradeSshBookmark(checked), [])
declare const looseHops: Record<string, unknown>[]
// @ts-expect-error The upgrade does not validate a hop imported from untyped JSON.
resolveSshAuth(upgradeSshBookmark({ connectionHoppings: looseHops }), [])

const hostOnly: Record<string, unknown> & { host: string } = { host: 'jump', password: 3 }
const partial = upgradeSshBookmark({ connectionHoppings: [hostOnly] })
// @ts-expect-error A known host does not verify any of the other fields of a JSON hop.
partial.connectionHoppings?.[0].password?.trim()
// @ts-expect-error An unchecked nested credential cannot be used as a checked SSH endpoint.
resolveSshAuth(partial, [])

const nested = upgradeSshBookmark({ connectionHoppings: [{ host: 'outer', connectionHoppings: looseHops }] })
// @ts-expect-error The upgrade does not check credentials inside a nested hop.
nested.connectionHoppings?.[0].connectionHoppings?.[0].password?.trim()
// @ts-expect-error Nested dictionaries must stay unchecked too.
resolveSshAuth(nested, [])
