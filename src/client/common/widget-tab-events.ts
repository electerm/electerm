import { canUseNativeRdp } from './platform.ts'
import { widgetThemeHost } from './widget-theme.ts'
import type { WidgetMessage, WidgetSettings } from './widget-theme.ts'

type TabEvent = 'tabOpen' | 'tabStatusChange'
type Tab = { id: string } & Record<string, unknown>
type WidgetEvent = { event: string, detail: Record<string, unknown> } | { event: TabEvent, tab: ReturnType<typeof publicTab> }
type ClosePanel = () => void

const ports = new Set<MessagePort>()
const panels = new Map<string, ClosePanel>()

export function registerWidgetPanel (id: string, close: ClosePanel): () => void {
  panels.set(id, close)
  return () => panels.delete(id)
}

function broadcast (message: WidgetEvent) {
  for (const port of ports) {
    port.postMessage(message)
  }
}

export function publishWidgetEvent (event: string, detail: Record<string, unknown>) {
  broadcast({ event, detail })
}

// Tab records also hold passwords, commands, environment variables and live
// session state. Review new fields here before sending them to widget code.
const publicFields = [
  'srcId', 'from', 'pane', 'batch', 'tabCount', 'isPinned', 'isTransporting',
  'isEditting', 'mcpStatus', 'category', 'color', 'icon', 'fontFamily', 'fontSize',
  'host', 'port', 'username', 'user', 'domain', 'authType', 'profile',
  'startDirectory', 'startDirectoryLocal', 'autoReConnect', 'keepaliveEnabled',
  'keepaliveInterval', 'enableSsh', 'enableSftp', 'sshSftpSplitView',
  'useSshAgent', 'agentForward', 'x11', 'isMFA', 'ignoreKeyboardInteractive',
  'usePasswordManager', 'notifyOnData',
  'enableTerminalImage', 'term', 'encode', 'envLang', 'displayRaw',
  'secure', 'tls', 'hostSubject', 'nla', 'viewOnly', 'clipViewport', 'scaleViewport',
  'qualityLevel', 'compressionLevel', 'shared', 'hideAddressBar', 'useragent',
  'path', 'baudRate', 'dataBits', 'stopBits', 'parity', 'lock', 'rtscts', 'xon',
  'xoff', 'xany', 'txLineEnding', 'rxLineEnding', 'closeSequenceDelay'
] as const

type TabValue = string | boolean | number
type PublicTab = {
  id: string
  type: string
  title: string
  status: string
  nativeRdp?: boolean
} & Partial<Record<typeof publicFields[number], TabValue>>
  & Partial<Record<'kex' | 'serverHostKey' | 'cipher' | 'hmac' | 'compress', string[]>>

function publicTab (tab: Tab) {
  const result: PublicTab = {
    id: tab.id,
    type: typeof tab.type === 'string' && tab.type ? tab.type : (tab.host ? 'ssh' : 'local'),
    title: typeof tab.title === 'string' ? tab.title : '',
    status: typeof tab.status === 'string' ? tab.status : ''
  }
  for (const key of publicFields) {
    const value = tab[key]
    if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
      result[key] = value as TabValue
    }
  }
  for (const key of ['kex', 'serverHostKey', 'cipher', 'hmac', 'compress'] as const) {
    const value = tab[key]
    if (Array.isArray(value) && value.every(item => typeof item === 'string')) {
      result[key] = [...value]
    }
  }
  if (typeof tab.nativeRdp === 'boolean') {
    result.nativeRdp = tab.nativeRdp && canUseNativeRdp()
  }
  return result
}

export function publishTabEvent (event: TabEvent, tab: Tab) {
  if (!ports.size || typeof tab.id !== 'string') {
    return
  }
  // Web renderers and widget hosts can update independently. Older workers
  // read the public snapshot from the tab field.
  broadcast({ event, tab: publicTab(tab) })
}

// A port belongs to one widget document in one app window. Messages queue
// while its scripts are loading, and removing the frame revokes the port.
export function widgetTabChannel (settings?: WidgetSettings) {
  const { port1, port2 } = new MessageChannel()
  const theme = widgetThemeHost.attach(port1, settings)
  ports.add(port1)
  port1.onmessage = ({ data }: MessageEvent<WidgetMessage>) => {
    if (!ports.has(port1)) {
      return
    }
    if (data?.method === 'closeTab' && typeof data.id === 'string') {
      window.store.delTab(data.id)
    } else if (data?.method === 'closePanel') {
      panels.get(data.id)?.()
    } else {
      theme.receive(data)
    }
  }
  return {
    connect (frame: globalThis.HTMLIFrameElement) {
      frame.contentWindow!.postMessage(null, '*', [port2])
    },
    dispose () {
      ports.delete(port1)
      theme.dispose()
      port1.close()
      port2.close()
    }
  }
}
