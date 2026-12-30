import { parseQuickConnect, isRemoteLanAddress } from '../../common/parse-quick-connect.js'

export function staticEndpoint (value) {
  if (!/^electerm-remote:\/\//i.test(value)) return
  const parsed = parseQuickConnect(value)
  if (parsed?.remoteRoom?.length === 64) return parsed
}

// Both the header's Copy menu and Save must see the normalized address.
// Explicitly clear the old room when editing an Internet bookmark into LAN.
export function remoteFormValues (values) {
  if (values.remoteFingerprint) values = { ...values, remoteFingerprint: '' }
  const endpoint = staticEndpoint(values.host)
  if (endpoint) return { ...values, ...endpoint }
  if (!isRemoteLanAddress(values.host)) return { ...values, host: '', remoteRoom: '' }
  return values.remoteRoom ? { ...values, remoteRoom: '' } : values
}
