import { createElement } from 'react'

function chinese () {
  return (window.store?.config?.language || window.initLanguage || '').startsWith('zh')
}

export function serverLink (inline = false) {
  const label = chinese() ? '使用自建服务' : inline ? 'deploy a custom server' : 'Deploy a custom server'
  return createElement('a', {
    href: 'https://github.com/electerm/electerm-remote-server',
    target: '_blank',
    rel: 'noreferrer'
  }, label)
}

export function limitNotice ({ limit, amount }) {
  const n = unit => amount ? ' (' + amount + unit + ')' : ''
  const labels = {
    daily: ['Daily server traffic limit' + n(' GB') + ' reached. Resets at 00:00 UTC.', '服务器每日出站流量已达上限' + n(' GB') + '，UTC 零点重置。'],
    expired: ['Session time limit' + n(' s') + ' reached. Ask the host to start sharing again.', '会话时长已达上限' + n(' 秒') + '，请重新启动共享。'],
    sessions: ['Concurrent session limit' + n('') + ' reached.', '并发会话数已达上限' + n('') + '。'],
    waiting: ['Waiting invitation limit' + n('') + ' reached.', '等待中的邀请数已达上限' + n('') + '。'],
    connections: ['Server connection limit reached.', '服务器连接数已达上限。'],
    ipConnections: ['IP connection limit' + n('') + ' reached.', '当前 IP 的并发连接数已达上限' + n('') + '。'],
    rate: ['Connection rate limit' + n('/min') + ' reached. Try again later.', '连接请求频率已达上限' + n(' 次/分钟') + '，请稍后重试。'],
    invitation: ['Invitation expired' + n(' s') + '. Start sharing again.', '邀请已超过有效期' + n(' 秒') + '，请重新启动共享。'],
    setup: ['Connection setup timed out' + n(' s') + '.', '建立连接超时' + n(' 秒') + '。'],
    hello: ['Initial connection timed out.', '初始连接超时。'],
    timeout: ['Invitation or connection timed out.', '邀请或连接超时。'],
    bytes: ['Signaling data limit' + n(' KiB') + ' reached.', '信令流量已达上限' + n(' KiB') + '。'],
    frames: ['Signaling frame limit' + n('') + ' reached.', '信令帧数已达上限' + n('') + '。'],
    buffer: ['Signaling buffer limit' + n(' KiB') + ' reached.', '信令缓冲区已达上限' + n(' KiB') + '。'],
    size: ['Signaling message too large.', '单条信令消息超出大小限制。'],
    limit: ['Signaling limit reached.', '信令已达上限。'],
    bandwidth: ['TURN relay speed limit' + n(' Mbps') + ' reached. Try lower video quality.', 'TURN 中继速率已达上限' + n(' Mbps') + '，请尝试降低画质。'],
    allocations: ['TURN allocation limit reached.', 'TURN 中继分配数已达上限。'],
    relayCapacity: ['TURN relay capacity exhausted.', 'TURN 中继容量已用尽。'],
    meter: ['Daily traffic metering is unavailable. Try again later.', '暂时无法核实每日流量用量，请稍后重试。']
  }
  const zh = chinese()
  return createElement('span', null, labels[limit][zh ? 1 : 0],
    zh ? '也可以' : ' You can also ', serverLink(true), zh ? '。' : '.')
}
