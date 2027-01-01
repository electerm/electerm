import { parseQuickConnect, isRemoteLanAddress } from '../../common/parse-quick-connect.ts'
import type { BookmarkFormValues } from '../../types/bookmark-form'

type StaticEndpoint = Pick<BookmarkFormValues, 'type' | 'host' | 'port' | 'remoteRoom' | 'remoteFingerprint'>

export function staticEndpoint (value?: string): StaticEndpoint | undefined {
  if (!value || !/^electerm-remote:\/\//i.test(value)) return
  const parsed = parseQuickConnect(value)
  return parsed?.type === 'electerm-remote' && parsed.remoteRoom?.length === 64 ? parsed : undefined
}

// Both the header's Copy menu and Save must see the normalized address.
// Explicitly clear the old room when editing an Internet bookmark into LAN.
export function remoteFormValues (values: BookmarkFormValues): BookmarkFormValues {
  if (values.remoteFingerprint) values = { ...values, remoteFingerprint: '' }
  const endpoint = staticEndpoint(values.host)
  if (endpoint) return { ...values, ...endpoint }
  if (!isRemoteLanAddress(values.host)) return { ...values, host: '', remoteRoom: '' }
  return values.remoteRoom ? { ...values, remoteRoom: '' } : values
}
