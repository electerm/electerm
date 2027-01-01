export function normalizeAgentApprovalMode (value: unknown): 'manual' | 'auto' {
  return value === 'auto' ? 'auto' : 'manual'
}

export const agentCommandLimit = 200

// Entries must round-trip as a visible single line in the settings editor.
// Keep all printable whitespace intact for the exact command comparison.
export function canRememberAgentCommand (command: unknown): command is string {
  return typeof command === 'string' && command.trim().length > 0 &&
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(command)
}

export function normalizeAgentCommandAllowlist (entries: unknown): string[] {
  return Array.isArray(entries)
    ? [...new Set(entries.filter(canRememberAgentCommand))].slice(-agentCommandLimit)
    : []
}

export function parseAgentCommandLines (text: string) {
  return normalizeAgentCommandAllowlist(text.split('\n').map(line => line.replace(/\r$/, '')))
}
