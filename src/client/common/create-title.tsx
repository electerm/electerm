/**
 * tab title create rule
 */

import {
  terminalLocalType,
  terminalRemoteLabel,
  terminalRemoteType
} from './constants'
import { maskIPv4 } from './is-ip.ts'
import ItemIcon from '../components/common/item-icon.tsx'

interface TitleTag {
  color?: string
  icon?: string
}

interface TitleItem extends TitleTag {
  host?: string
  port?: string | number
  username?: string
  title?: string
  type?: string
  url?: string
  path?: string
  from?: string
  mcpStatus?: string
  connectionHoppings?: readonly unknown[]
  sshTunnels?: readonly { sshTunnel?: string | null, sshTunnelRemoteHost?: string | null }[]
}

interface TitleOptions {
  hideIP?: boolean
  onlyShowTitleInTab?: boolean
}

const e = window.translate

function maskHost (hostOrIp = '') {
  if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostOrIp)) {
    return maskIPv4(hostOrIp)
  } else {
    return hostOrIp.replace(/^.{3}/, '***')
  }
}

export default function createTitle (res: TitleItem | null | undefined, hide = true, config: TitleOptions = window.store.config) {
  if (!res) {
    return ''
  }
  const {
    host, port, username, title, type, url,
    path, connectionHoppings, sshTunnels
  } = res
  const h = hide && config.hideIP ? maskHost(host) : host
  const fixTitle = `${username ? `${username}@` : ''}${h}:${port}`
  const extra = host || path ? (path || fixTitle) : (url || '')
  // onlyShowTitleInTab: a session that was given its own title shows just that
  // title. One without a title is left alone and keeps the host/user fallback,
  // otherwise the tab would read as empty.
  const onlyTitle = title && config.onlyShowTitleInTab
  let f: string | undefined = title
    ? `${title}` + (extra && !onlyTitle ? ` - ${extra}` : '')
    : extra
  if (type === terminalRemoteType && hide && config.hideIP) f = maskIPv4(f)
  if (connectionHoppings && connectionHoppings.length) {
    f = `[⋙]${f}`
  }
  if (
    sshTunnels &&
    sshTunnels.length &&
    sshTunnels[0].sshTunnel &&
    sshTunnels[0].sshTunnelRemoteHost
  ) {
    f = `[T]${f}`
  }
  if (res.mcpStatus) {
    f = `[${res.mcpStatus}]${f}`
  }
  if (res.from === 'mcp') {
    f = `[mcp]${f}`
  }
  if (type && type !== 'ssh') {
    f = `[${type === terminalRemoteType ? terminalRemoteLabel : type}]${f}`
  }
  return f || e(terminalLocalType)
}

/**
 * Icon (or colour) shown before the name of a bookmark, a bookmark group or a
 * tab. The icon wins when the item has one.
 */
export function createTitleTag (obj: TitleTag) {
  const { color, icon } = obj
  if (!color && !icon) {
    return null
  }
  const styleTag = color
    ? { color }
    : {}
  return (
    <span className='tab-title-tag'>
      <ItemIcon
        icon={icon}
        color={color}
        size={13}
        fallback={<span style={styleTag}>●</span>}
      />
    </span>
  )
}

export function createTitleWithTag (obj: TitleItem) {
  return (
    <span className='tab-title'>
      {createTitleTag(obj)} {createTitle(obj)}
    </span>
  )
}
