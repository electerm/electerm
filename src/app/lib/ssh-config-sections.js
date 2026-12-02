const fs = require('fs')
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

function matchesCriteria (criteria, values, alias, localUser, final) {
  const fields = {
    host: effectiveHostname(alias, values.hostname),
    originalhost: alias,
    user: values.user || localUser,
    localuser: localUser,
    tagged: values.tag || ''
  }
  return criteria.every(({ key, negative, pattern }) => {
    if (key === 'all') return !negative
    if (key === 'final' || key === 'canonical') return final !== negative
    // Do not execute user commands while importing a configuration.
    if (!Object.hasOwn(fields, key)) return false
    let field = fields[key]
    if (key === 'host' || key === 'originalhost') {
      field = field.toLowerCase()
      pattern = pattern.toLowerCase()
    }
    if (key === 'tagged' && !field) return (pattern === '') !== negative
    return matches(pattern.split(','), field) !== negative
  })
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
    const files = globSync(expanded.replace(/^~(?=[/\\]|$)/, os.homedir()), {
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
  function resolve (alias, user, port) {
    const values = Object.create(null)
    if (user) values.user = user
    let declared = false
    let finalPass = false
    function visit (lines, final, depth = 0) {
      if (depth > 16) throw new Error('Recursive SSH config Include for ' + alias)
      let active = true
      for (const { key, args, criteria, includes, parents } of lines) {
        if (key === 'host') {
          active = matches(args, final ? effectiveHostname(alias, values.hostname) : alias)
          if (active && args.includes(alias)) declared = true
        } else if (key === 'match') {
          if (criteria.some(c => c.key === 'final' && !c.negative)) finalPass = true
          active = matchesCriteria(criteria, values, alias, localUser, final)
        } else if (!active) {
          continue
        } else if (key === 'include') {
          for (const include of includes) {
            const tokens = typeof include === 'string' &&
              sshPathTokens(alias, values, port || values.port || 22, values.user || localUser, localUser)
            const docs = tokens ? includeFiles(include, tokens, parents) : include
            for (const doc of docs) visit(doc, final, depth + 1)
          }
        } else if (key === 'identityfile' || key === 'certificatefile') {
          const paths = values[key] || (values[key] = [])
          if (args.length && !paths.includes(args[0])) paths.push(args[0])
        } else if (values[key] === undefined) {
          values[key] = args.join(' ')
        }
      }
    }
    for (const doc of documents) visit(doc, false)
    if (finalPass) {
      for (const doc of documents) visit(doc, true)
    }
    return { values, declared }
  }
  return { aliases, resolve, localUser }
}

module.exports = { readSshConfigSections }
