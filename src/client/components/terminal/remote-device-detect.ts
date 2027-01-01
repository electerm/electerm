import { stripAnsi } from './automation/strip-ansi.ts'

// Passive screen fingerprints of network device CLIs. They are checked before
// any injected script and never drive input or discovery: only output the
// server has already sent is inspected. A single `#` or `>` prompt is
// deliberately absent because bash/fish use those too.
const networkCliPatterns = [
  // Vendor banners are strong evidence even when the prompt is renamed.
  /^\s*Huawei\s+Versatile\s+Routing\s+Platform\s+Software\b/im,
  /^\s*VRP\s+\(R\)\s+software\b/im,
  /^\s*H3C\s+Comware\s+Software\b/im,
  /^\s*Comware\s+Software\b/im,
  /^\s*Cisco\s+(?:IOS(?:\s+XE)?|NX-OS|Internetwork\s+Operating\s+System)\b/im,
  /^\s*Juniper\s+Networks,?\s+Inc\.?\b/im,
  /^\s*Junos\b/im,
  // User view prompts in Huawei VRP / H3C (e.g. <HUAWEI>, <H3C>).
  /^\s*<[A-Za-z0-9][\w.-]{0,63}>\s*$/m,
  // Configuration views (e.g. [HUAWEI], [H3C-GigabitEthernet1/0/1]).
  /^\s*\[~?[A-Za-z0-9][\w.-]{0,63}(?:[- ][^\]\n]{0,120})?\]\s*$/m,
  // Cisco/Junos-style configuration prompts (e.g. Switch(config)#).
  /^\s*[A-Za-z0-9][\w.-]{0,63}\([A-Za-z0-9][\w.-]*(?:#[0-9-]+)?\)[#>]\s*$/m,
  // Junos routing-engine prompt (e.g. {master:0} or {primary:node0}).
  /^\s*\{(?:master|backup|primary|secondary)(?::(?:node\d+|\d+))?\}\s*$/m,
  // Errors produced by network CLI grammars.
  /^\s*%\s+(?:Invalid input|Ambiguous command|Incomplete command|Unrecognized command)\b/im,
  /^\s*Error:\s+Unrecognized command\b/im
]

/**
 * Does passively received startup output look like a network-device CLI?
 * Used only to veto shell integration; false positives keep a plain terminal.
 */
export function isNetworkCliOutput (text: unknown) {
  if (typeof text !== 'string' || !text) {
    return false
  }
  const visible = stripAnsi(text).replace(/\r\n?/g, '\n')
  return networkCliPatterns.some(pattern => pattern.test(visible))
}
