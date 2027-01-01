// Compile-only checks for untrusted links and extensible bookmark settings.
import { getDefaultPort, getSupportedProtocols, inferSshAuthType, parseQuickConnect, parseRemoteServer } from '../../client/common/parse-quick-connect.ts'
import stringifyQuickConnect from '../../client/common/quick-connect-string.ts'

declare const input: unknown
const parsed = parseQuickConnect(input, { defaultAuthType: false })
// @ts-expect-error Invalid links return null.
parsed.type.toUpperCase()
if (parsed) {
  // @ts-expect-error Arbitrary options require narrowing.
  parsed.futureSetting.toUpperCase()
  if (parsed.type === 'ssh') {
    parsed.host.toLowerCase()
    // @ts-expect-error JSON options can replace the SSH port with any value.
    parsed.port.toFixed()
  }
  if (parsed.type === 'electerm-remote') {
    parsed.port.toFixed()
    parsed.remoteRoom?.toLowerCase()
  }
}
parseRemoteServer(input)?.port.toFixed()
inferSshAuthType({ privateKeyPath: 'test' }) satisfies 'password' | 'privateKey' | 'profiles'
getDefaultPort('ssh') satisfies number | undefined
// @ts-expect-error Unsupported protocols are absent from the list.
getSupportedProtocols().includes('smtp')
stringifyQuickConnect({ host: 'server', port: '22', futureSetting: { nested: true } }) satisfies string
// @ts-expect-error Hostnames must be strings.
stringifyQuickConnect({ host: 123 })
// @ts-expect-error The defaultAuthType option is a boolean.
parseQuickConnect(input, { defaultAuthType: 'password' })

if (parsed?.type === 'web') {
  // @ts-expect-error Raw JSON options can override the URL with a non-string.
  stringifyQuickConnect(parsed)
  if (typeof parsed.url === 'string') {
    stringifyQuickConnect({ type: parsed.type, url: parsed.url })
  }
}
