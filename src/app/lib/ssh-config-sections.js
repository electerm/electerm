const fs = require('fs')
const { promisify } = require('util')
const execFile = promisify(require('child_process').execFile)
const { isIP } = require('net')
const os = require('os')
const path = require('path')
const { getDefaultConfigPath, resolveHost } = require('ssh-config-loader')
const { globSync } = require('tinyglobby')
const { effectiveHostname, expandSshPath, sshPathTokens } = require('./ssh-config-path')

// OpenSSH accepts single and double quotes, including empty quoted arguments.
// A # starts a comment at an argument boundary. Windows path separators are
// literal unless they precede a character that OpenSSH allows to be escaped.
function splitArguments (text) {
  const args = []
  let word
  let quote
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (!quote && (c === ' ' || c === '\t')) {
      if (word !== undefined) args.push(word)
      word = undefined
      continue
    }
    if (c === '#' && word === undefined) break
    word ??= ''
    const next = text[i + 1]
    if (c === '\\' && (next === '\\' || next === '"' || next === "'" || (!quote && next === ' '))) {
      word += next
      i++
    } else if (c === quote) {
      quote = undefined
    } else if (!quote && (c === '"' || c === "'")) {
      quote = c
    } else {
      word += c
    }
  }
  if (quote) throw new Error('Unclosed quote in SSH configuration')
  if (word !== undefined) args.push(word)
  return args
}

function matchCriteria (args) {
  const criteria = []
  for (let i = 0; i < args.length; i++) {
    const argument = args[i]
    const equal = argument.indexOf('=')
    const name = equal < 0 ? argument : argument.slice(0, equal)
    const negative = name.startsWith('!')
    const key = (negative ? name.slice(1) : name).toLowerCase()
    let pattern = equal < 0 ? undefined : argument.slice(equal + 1)
    if (pattern === undefined) pattern = ['all', 'final', 'canonical'].includes(key) ? '' : args[++i]
    if (pattern === undefined) throw new Error('Missing SSH Match argument for ' + key)
    criteria.push({ key, negative, pattern })
  }
  return criteria
}

// Host patterns have only two wildcards: ? consumes one character and * any
// number. A negative match excludes the whole stanza, regardless of its order.
function matches (patterns, value) {
  let positive = false
  for (const pattern of patterns) {
    const negative = pattern.startsWith('!')
    const host = negative ? pattern.slice(1) : pattern
    if (!resolveHost([{ host }], value)) continue
    if (negative) return false
    positive = true
  }
  return positive
}

class UnresolvedSshConfig extends Error {}

// Ask the installed client only about fixed, non-executable config options.
// Never give ssh an imported file: even a config dump can run Match exec.
async function dumpOptions (host, input) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'electerm-ssh-config-'))
  try {
    const file = path.join(dir, 'config')
    await fs.promises.writeFile(file, input + '\n', { mode: 0o600 })
    const result = await execFile('ssh', ['-G', '-F', file, '--', host], {
      encoding: 'utf8', timeout: 3000, windowsHide: true
    })
    return result.stdout
  } catch {
    return undefined
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true })
  }
}

async function canonicalHostname (alias, values, names) {
  const hostname = effectiveHostname(alias, values.hostname)
  const proxied = [values.proxycommand, values.proxyjump].some(v => v && v !== 'none')
  if (isIP(hostname) || (proxied && values.canonicalizehostname.toLowerCase() !== 'always')) return hostname
  const keys = ['canonicalizehostname', 'canonicaldomains', 'canonicalizemaxdots',
    'canonicalizefallbacklocal', 'canonicalizepermittedcnames', 'addressfamily']
  const input = keys.filter(k => values[k]).map(k => k + ' ' + values[k]).join('\n')
  const key = JSON.stringify([hostname, input])
  if (!names.has(key)) names.set(key, (await dumpOptions(hostname, input))?.match(/^hostname (.+)$/m)?.[1])
  const resolved = names.get(key)
  if (!resolved) throw new UnresolvedSshConfig('cannot canonicalize ' + hostname)
  return resolved
}

async function matchesCriteria (criteria, values, alias, localUser, final, sessionType, nativeMatches) {
  const configuredType = values.sessiontype?.toLowerCase()
  const fields = {
    host: effectiveHostname(alias, values.hostname),
    originalhost: alias,
    user: values.user || localUser,
    localuser: localUser,
    tagged: values.tag || '',
    command: '',
    sessiontype: sessionType === 'shell' && ['none', 'subsystem'].includes(configuredType) ? configuredType : sessionType
  }
  let unresolved = false
  async function check ({ key, negative, pattern }) {
    if (key === 'all') return !negative
    if (key === 'final' || key === 'canonical') return final !== negative
    if (key === 'localnetwork' || key === 'version') {
      const condition = key + ' ' + pattern
      if (!nativeMatches.has(condition)) {
        const dump = /^[\w:./,*?!+-]+$/.test(pattern) && await dumpOptions('localhost', 'Match ' + condition + '\n  Port 2022')
        nativeMatches.set(condition, dump ? /^port 2022$/m.test(dump) : undefined)
      }
      const result = nativeMatches.get(condition)
      if (result !== undefined) return result !== negative
    }
    if (!Object.hasOwn(fields, key)) {
      unresolved = true
      return true
    }
    let field = fields[key]
    if (key === 'host' || key === 'originalhost') {
      field = field.toLowerCase()
      pattern = pattern.toLowerCase()
    }
    if ((key === 'tagged' || key === 'command') && !field) return (pattern === '') !== negative
    return matches(pattern.split(','), field) !== negative
  }
  for (const criterion of criteria) {
    if (!await check(criterion)) return false
  }
  return unresolved ? undefined : true
}

function readSshConfigSections ({ configPath, includeDefaultPaths = true }) {
  const userDir = path.dirname(getDefaultConfigPath())
  const aliases = new Set()
  const cache = new Map()
  const localUser = process.env.USER || process.env.USERNAME || os.userInfo().username
  const localTokens = sshPathTokens('', {}, 22, localUser, localUser)

  function includeFiles (pattern, tokens, parents) {
    const expanded = expandSshPath(pattern, tokens)
    if (!expanded) return []
    let search = expanded.replace(/^~(?=[/\\]|$)/, os.homedir())
    // A glob reads a backslash as an escape, so Windows separators become '/'.
    if (process.platform === 'win32') search = search.replace(/\\/g, '/')
    const files = globSync(search, {
      cwd: userDir, absolute: true, expandDirectories: false, globstar: false, extglob: false, braceExpansion: false
    }).sort()
    return files.map(file => load(file, parents))
  }

  function load (file, parents = []) {
    if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return []
    const real = fs.realpathSync(file)
    if (parents.includes(real) || parents.length > 16) throw new Error('Recursive SSH config Include: ' + file)
    if (cache.has(real)) return cache.get(real)
    const lines = []
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const match = /^\s*([^#=\s]+)(?:[ \t]*=[ \t]*|[ \t]+)(.*)$/.exec(raw)
      if (!match) continue
      const key = match[1].toLowerCase()
      const args = splitArguments(match[2])
      const line = { key, args }
      if (key === 'host') {
        for (const name of args) {
          if (name && !name.startsWith('!') && !/[*?]/.test(name)) aliases.add(name)
        }
      } else if (key === 'match') {
        line.criteria = matchCriteria(args)
      } else if (key === 'include') {
        line.parents = [...parents, real]
        line.includes = args.map(pattern => {
          // Host-dependent paths can only be read while resolving an alias.
          return /%[Chjknpr]/.test(pattern.replace(/%%/g, ''))
            ? pattern
            : includeFiles(pattern, localTokens, line.parents)
        })
      }
      lines.push(line)
    }
    cache.set(real, lines)
    return lines
  }

  const files = new Set([configPath, includeDefaultPaths && getDefaultConfigPath()])
  const documents = [...files].filter(Boolean).map(file => load(file))
  const nativeMatches = new Map()
  const names = new Map()
  async function resolve (alias, user, port, sessionType) {
    const values = Object.create(null)
    if (user) values.user = user
    let declared = false
    let finalPass = false
    async function visit (lines, final, depth = 0) {
      if (depth > 16) throw new Error('Recursive SSH config Include for ' + alias)
      let active = true
      for (const { key, args, criteria, includes, parents } of lines) {
        if (key === 'host') {
          active = matches(args, final ? effectiveHostname(alias, values.hostname) : alias)
          if (active && args.includes(alias)) declared = true
        } else if (key === 'match') {
          if (criteria.some(c => c.key === 'final' && !c.negative)) finalPass = true
          active = await matchesCriteria(criteria, values, alias, localUser, final, sessionType, nativeMatches)
        } else if (active === undefined) {
          const affectsEndpoint = /^(?:hostname|user|port|identitiesonly|identityagent|proxyjump|proxycommand|hostkeyalias|tag|sessiontype|canonical\w+|addressfamily)$/.test(key)
          if (['include', 'identityfile', 'certificatefile'].includes(key) || (affectsEndpoint && values[key] === undefined)) {
            throw new UnresolvedSshConfig('cannot evaluate SSH Match for ' + key + ' on ' + alias)
          }
        } else if (!active) {
          continue
        } else if (key === 'include') {
          for (const include of includes) {
            const tokens = typeof include === 'string' &&
              sshPathTokens(alias, values, port || values.port || 22, values.user || localUser, localUser)
            const docs = tokens ? includeFiles(include, tokens, parents) : include
            for (const doc of docs) await visit(doc, final, depth + 1)
          }
        } else if (['localforward', 'remoteforward', 'dynamicforward'].includes(key)) {
          const forwards = values[key] || (values[key] = [])
          const spec = args.join(' ')
          if (!forwards.includes(spec)) forwards.push(spec)
        } else if (key === 'identityfile' || key === 'certificatefile') {
          const paths = values[key] || (values[key] = [])
          if (args.length && !paths.includes(args[0])) paths.push(args[0])
        } else if ((key === 'proxycommand' && values.proxyjump !== undefined) ||
          (key === 'proxyjump' && values.proxycommand !== undefined)) {
          // The first of these mutually exclusive route settings wins, even 'none'.
          continue
        } else if (values[key] === undefined) {
          const value = args.join(' ')
          values[key] = (key === 'proxyjump' || key === 'proxycommand') && /^none$/i.test(value) ? 'none' : value
        }
      }
    }
    for (const doc of documents) await visit(doc, false)
    if (['yes', 'always', 'true'].includes(values.canonicalizehostname?.toLowerCase())) {
      values.hostname = await canonicalHostname(alias, values, names)
      finalPass = true
    }
    if (finalPass) {
      for (const doc of documents) await visit(doc, true)
    }
    return { values, declared }
  }
  return { aliases, resolve, localUser }
}

module.exports = { readSshConfigSections, UnresolvedSshConfig }
