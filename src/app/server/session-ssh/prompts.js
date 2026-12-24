const generate = require('../../common/uid')
const { isEmpty, pick } = require('../../lib/lodash')

const defaultKeywords = [
  'verification code', 'otp', 'one-time', 'two-factor', '2fa', 'totp',
  'authenticator', 'duo', 'yubikey', 'security code', 'mfa', 'passcode'
]

// "One-time password" names a code. A combined field such as
// "Password + one time password" still contains an account password.
const oneTimePassword = /\bone[\s-]*time[\s-]+password\b/gi
const completedPassword = /\bpassword\s+(?:(?:was|is|has been)\s+)?(?:accepted|verified|validated|correct|successful)\b/gi

function isPasswordField ({ prompt, echo }) {
  if (echo) return false
  const question = (prompt || '').replace(oneTimePassword, 'OTP').replace(completedPassword, '')
  return /password/i.test(question)
}

function isLikely2FAPrompts (prompts, keyword2FA) {
  const configured = Array.isArray(keyword2FA) ? keyword2FA : String(keyword2FA || '').split(/[,\n]/)
  const keywords = configured.map(s => String(s).trim().toLowerCase()).filter(Boolean)
  const matches = keywords.length ? keywords : defaultKeywords
  return (prompts || []).some(({ prompt }) => {
    const label = (prompt || '').toLowerCase()
    return !!label.match(oneTimePassword) || matches.some(word => label.includes(word))
  })
}

function promptHints ({ name, instructions }) {
  return [name].concat(instructions || []).map(prompt => ({ prompt }))
}

// Custom keywords can identify additional challenges. Keep the built-in
// checks when deciding whether an answer is a reusable password.
function hasSecondFactor (questions, keyword2FA) {
  return isLikely2FAPrompts(questions) ||
    (!!keyword2FA && isLikely2FAPrompts(questions, keyword2FA)) ||
    questions.some(({ prompt }) => /\bcode\b(?!\.\w)/i.test(prompt))
}

function passwordPrompt (options, keyword2FA, isMFA = false) {
  const { prompts } = options
  if (prompts?.length !== 1 || prompts[0].echo) return false
  // An MFA bookmark supplies a one-time passcode instead of an account
  // password. Preserve its explicit autofill without enabling saving.
  const label = prompts[0].prompt?.trim()
  if (label) return isPasswordField(prompts[0]) || (isMFA && !!label.match(oneTimePassword))
  // Gateways sometimes put the OTP question entirely in the instructions.
  const hints = promptHints(options)
  if (isMFA && hints.some(h => h.prompt?.match(oneTimePassword))) return true
  const current = hints.flatMap(currentQuestions)
  return !hasSecondFactor(current.some(isPasswordField) ? current : hints, keyword2FA)
}

const combine = /\b(?:append|concatenate|combine|together|(?:one|same|single) (?:field|string|answer|input|line|box|response|value))\b|\+/i
const separator = /\b(?:spaces?|whitespace|delimiters?|separators?|dashes?|hyphens?|commas?)\b/i
const sameSubmission = /\b(?:before|without)\b.*\b(?:enter|return|submit|submitting|submission|confirming)\b/i
const authBanner = /\b(?:password authentication|(?:two[ -]factor|multi[ -]factor|2fa|mfa)(?: authentication| login| sign[ -]?in| verification)?)(?: required)?(?: for .+)?[: ]*$/i
const laterStep = /\b(?:separately|later|(?:requested|asked|prompted) next|(?:next|separate) (?:step|prompt|screen|round))\b/i
const futurePrompt = /\b(?:will|you['’]ll) (?:then )?(?:be )?(?:ask|prompt|request|follow|send|sent|receive|deliver|text|email)(?:ed)?\b/i

function currentInstruction (text, askedPassword) {
  if (!text) return false
  // A product or account name can surround the authentication banner.
  if (authBanner.test(text) && !combine.test(text) && !/\b(?:enter|type|provide|input|code|otp)\b/i.test(text)) return false
  // A prohibition on separators still asks for both factors in one answer.
  if (separator.test(text)) return true
  if (/\b(?:not|never|don['’]t)\s+(?:append|concatenate|combine|include|add)\b/i.test(text)) return false
  if (combine.test(text) || sameSubmission.test(text) || /\b(?:not|never|don['’]t)\b/i.test(text)) return true
  if (laterStep.test(text)) return false
  // "Next, enter your OTP" is the current request after a status
  // message, but a later step after "Enter your password".
  if (askedPassword && /^(?:next|then)\s+(?:enter|type|provide|input)\b/i.test(text)) return false
  // A future-tense description can refer to the current password box.
  return !futurePrompt.test(text) || isPasswordField({ prompt: text })
}

// Check each instruction separately. A notice about a later step must
// not hide instructions to enter a password and code together now.
function currentQuestions ({ prompt }) {
  const parts = (prompt || '').replace(/\b(next|then),/gi, '$1').split(/[,!?;\n]|\.(?=\s|$)/)
  const questions = []
  let askedPassword = false
  for (const part of parts) {
    const text = part.trim()
    if (!currentInstruction(text, askedPassword)) continue
    const question = { prompt: text }
    if (isPasswordField(question)) askedPassword = true
    questions.push(question)
  }
  return questions
}

// A gateway may label the input "Password:" and describe the required
// one-time suffix only in the title or instructions.
function combinedPasswordPrompt (options, keyword2FA) {
  const fields = options.prompts || []
  if (!fields.some(p => !p.echo)) return false
  const hints = promptHints(options).flatMap(currentQuestions)
  // A generic "Response:" field can describe the entire challenge in
  // its hints. Keep code-only fields independent of the previous round.
  const questions = fields.some(isPasswordField) ? [...fields, ...hints] : hints
  if (!questions.some(q => isPasswordField(q) || /\b(?:append|concatenate)\b/i.test(q.prompt))) return false
  return hasSecondFactor(questions, keyword2FA)
}

function labelBarePrompts (options) {
  const { prompts, name, instructions } = options
  if (!prompts?.some(p => !p.prompt)) return options
  const hint = (Array.isArray(instructions) ? instructions.join(' ') : String(instructions || '')).trim() || name || ''
  return {
    ...options,
    instructions: Array.isArray(instructions) ? instructions : [],
    prompts: prompts.map(p => p.prompt ? p : { ...p, prompt: hint })
  }
}

function credentialPrompt (name, prompt, echo = false) {
  return { name, instructions: [''], prompts: [{ prompt, echo }] }
}

async function askAccountPassword (session, target, username, bookmarkEndpoint, owner, acceptedDiscoveredKey) {
  const prompt = credentialPrompt(`password for ${username}@${target.host}`, 'password')
  const { bookmarkPasswordRequest, isMFA, interactiveValues } = session.initOptions
  const id = generate()
  if (bookmarkEndpoint && username && bookmarkPasswordRequest && !isMFA && !interactiveValues) {
    prompt.bookmarkPasswordRequest = bookmarkPasswordRequest
    prompt.bookmarkUsername = username
    if (acceptedDiscoveredKey) prompt.discoverSshKeysWithPassword = true
  }
  const [password] = await session.prompts.ask(prompt, null, owner, id)
  return { password, promptId: prompt.bookmarkPasswordRequest && id }
}

class InteractivePrompts {
  constructor (session) {
    this.session = session
    this.pending = new Map()
    this.closedConnections = new WeakSet()
    // Both retry loops stop for the rest of the session if a user cancels or
    // a connection dies with an unanswered prompt. Losing a connection with
    // no pending prompt of its own leaves credential and algorithm retries available.
    this.aborted = false
  }

  async ask (options, savedPassword, owner, id = generate()) {
    if (owner && this.closedConnections.has(owner)) throw new Error('SSH connection closed before the prompt')
    const { initOptions, ws } = this.session
    if (options.mode !== 'confirm') {
      if (initOptions.interactiveValues) return initOptions.interactiveValues.split('\n')
      if (savedPassword && passwordPrompt(options, initOptions.keyword2FA, initOptions.isMFA)) {
        return [savedPassword]
      }
    }
    if (!ws) throw new Error('SSH authentication requires an interactive prompt')

    const { tabId } = initOptions
    ws.s({
      id,
      action: 'session-interactive',
      ...pick(initOptions, ['interactiveValues', 'tabId']),
      options: labelBarePrompts(options)
    })
    return new Promise((resolve, reject) => {
      const pending = {
        owner,
        abort: (reason) => {
          this.pending.delete(id)
          pending.dispose?.()
          ws.s({ action: 'session-interactive-close', id, tabId })
          reject(reason)
        }
      }
      this.pending.set(id, pending)
      pending.dispose = ws.once(({ results }) => {
        this.pending.delete(id)
        if (isEmpty(results)) {
          this.aborted = true
          reject(new Error('User cancel'))
        } else {
          resolve(results)
        }
      }, id)
    })
  }

  // A handshake owns its host-key and MFA prompts. A retry's password prompt
  // must survive the previous client's delayed close (#4646).
  abort (owner, reason) {
    if (owner) this.closedConnections.add(owner)
    for (const prompt of this.pending.values()) {
      if (!owner || prompt.owner === owner) {
        this.aborted = true
        prompt.abort(reason || new Error('SSH session closed'))
      }
    }
  }
}

module.exports = {
  InteractivePrompts,
  askAccountPassword,
  credentialPrompt,
  isLikely2FAPrompts,
  isPasswordField,
  passwordPrompt,
  combinedPasswordPrompt
}
