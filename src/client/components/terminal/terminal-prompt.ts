import { promptText, stripAnsi } from './automation/strip-ansi.ts'

interface PromptState {
  _lastOutputLine: string
  _outputLineTruncated: boolean
  _authPromptAbove: boolean
}

// A 1024-character Expect prompt can also contain terminal styling.
const MAX_RAW_PROMPT_CHARS = 4096

// A trigger can reply before the closing bytes of a styling sequence arrive.
// Both prompt detection and the input gate must see the same visible text.
export function visiblePromptText (raw: string) {
  return stripAnsi(promptText(raw).text).trim()
}

// The input field can be below the challenge. Clearing its text alone
// must leave the challenge active until submission or fresh output.
export function clearPromptLine (state: PromptState) {
  state._lastOutputLine = ''
  state._outputLineTruncated = false
}

const passwordPromptPatterns = [
  // The keyword must start a token (or the line), not be the last word of a
  // path: `PS C:\src\password>` and `me@host:~/password>` are prompts.
  /(?:^|[\s[(<])password\s*[:\]>]\s*$/i,
  /\[sudo\]\s*password\s+for\s+\S+\s*:\s*$/i,
  /enter\s+passphrase/i,
  /enter\s+password/i,
  /密码[：:]\s*$/,
  /パスワード[：:]\s*$/,
  /mot de passe\s*[:\]]\s*$/i,
  /passwort[:\]]\s*$/i,
  /contraseña[:\]]\s*$/i
]

// Authentication prompts that are not a plain "Password:" line - an OTP,
// a passcode, a one-time code, a login name. They must not wait behind the
// startup-directory input hold: a login challenge has a short lifetime, and
// an unsent response times out. Deliberately separate from the password
// patterns above, which also drive the password dropdown UI. Same token
// boundary rule: a path that ends in `login>` is a shell prompt.
const authPromptPattern =
  /(?:^|[\s[(<])(?:passcode|one[- ]time\s+(?:password|code)|verification\s+code|authenticator\s+code|security\s+code|enter\s+code|otp|mfa|2fa|two[- ]factor|token|pin|login|username|senha|пароль|wachtwoord)\s*[:\]>]\s*$/i

export function isAuthPrompt (state: PromptState) {
  return state._authPromptAbove || !!authPromptKind(visiblePromptText(state._lastOutputLine))
}

function authPromptKind (line: string) {
  // A PowerShell prompt can legitimately end in a directory named `login`
  // or `password`; it is never an authentication challenge.
  if (!line || /^PS\s+[A-Za-z]:[\\/]/.test(line)) {
    return ''
  }
  if (passwordPromptPatterns.some(p => p.test(line))) return 'password'
  return authPromptPattern.test(line) ? 'challenge' : ''
}

export function readAuthPrompt (state: PromptState, str: string) {
  const lines = str.split(/\r?\n|\r/)
  lines[0] = state._lastOutputLine + lines[0]
  // The pty can split even the word "Password" between two messages.
  // Keep a bounded tail of the unfinished line, including its whitespace.
  const tail = lines[lines.length - 1]
  state._outputLineTruncated = tail.length > MAX_RAW_PROMPT_CHARS || (lines.length === 1 && state._outputLineTruncated)
  state._lastOutputLine = tail.slice(-MAX_RAW_PROMPT_CHARS)
  for (let i = lines.length - 1; i >= 0; i--) {
    // Cursor visibility and erase controls are meaningful to Expect but
    // don't make an otherwise blank input field a new prompt.
    const line = visiblePromptText(lines[i])
    if (line) {
      // Some login programs put the input field on the following line.
      // Preserve the challenge across blank chunks without changing the
      // raw cursor line used by Expect.
      const kind = authPromptKind(line)
      state._authPromptAbove = i < lines.length - 1 && !!kind
      return kind ? { raw: lines[i], password: kind === 'password' } : null
    }
  }
  return null
}

export function matchesExpectLine (raw: string, prompt: string, receivedChars: number) {
  const { text: line, incomplete } = promptText(raw)
  if (/\p{Cc}/u.test(line.replaceAll('\t', ''))) return false
  // Count only text received while this step was listening, even if a
  // styling sequence straddled that boundary.
  const old = raw.slice(0, Math.max(0, raw.length - receivedChars))
  const oldText = promptText(old).text
  if (!line.slice(oldText.length).includes(prompt)) return false
  // Wait for the final byte before deciding whether a control is harmless.
  return incomplete ? null : true
}
