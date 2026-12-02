const fs = require('fs')
const os = require('os')
const path = require('path')
const SSHConfig = require('ssh-config')
const { getDefaultConfigPath, resolveHost } = require('ssh-config-loader')
const { globSync } = require('tinyglobby')

function words (value) {
  return Array.isArray(value) ? value.map(token => token.val) : [value]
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
  const fields = { host: values.hostname || alias, originalhost: alias, user: values.user || localUser, localuser: localUser }
  return Object.entries(criteria).every(([criterion, value]) => {
    const negative = criterion.startsWith('!')
    const key = (negative ? criterion.slice(1) : criterion).toLowerCase()
    // Import is static. In particular, never run a Match exec command.
    if (key === 'all') return !negative
    if (key === 'final') return final !== negative
    if (!Object.hasOwn(fields, key)) return false
    return matches(words(value).flatMap(word => word.split(',')), fields[key]) !== negative
  })
}

function readSshConfigSections ({ configPath, includeDefaultPaths = true }) {
  const userDir = path.dirname(getDefaultConfigPath())
  const aliases = new Set()
  const cache = new Map()
  let finalPass = false
  function load (file, parents = []) {
    if (!file || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return []
    const real = fs.realpathSync(file)
    if (parents.includes(real) || parents.length > 16) throw new Error('Recursive SSH config Include: ' + file)
    if (cache.has(real)) return cache.get(real)
    const lines = SSHConfig.parse(fs.readFileSync(file, 'utf8'))
    function prepare (entries) {
      for (const line of entries) {
        const key = line.param?.toLowerCase()
        if (key === 'host') {
          for (const name of words(line.value)) {
            if (!name.startsWith('!') && !/[*?]/.test(name)) aliases.add(name)
          }
        } else if (key === 'match' && Object.keys(line.criteria).some(key => /^!?final$/i.test(key))) {
          finalPass = true
        } else if (key === 'include') {
          line.includes = words(line.value).flatMap(pattern => {
            const expanded = pattern.replace(/^~(?=[/\\]|$)/, os.homedir())
            const files = globSync(expanded, {
              cwd: userDir, absolute: true, expandDirectories: false, globstar: false, extglob: false, braceExpansion: false
            }).sort()
            return files.flatMap(file => load(file, [...parents, real]))
          })
        }
        if (line.config) prepare(line.config)
      }
    }
    prepare(lines)
    cache.set(real, lines)
    return lines
  }

  const files = new Set([configPath, includeDefaultPaths && getDefaultConfigPath()])
  const entries = [...files].flatMap(file => load(file))
  const localUser = process.env.USER || process.env.USERNAME || ''
  function resolve (alias, user) {
    const values = Object.create(null)
    if (user) values.user = user
    let declared = false
    function visit (lines, final) {
      for (const line of lines) {
        const key = line.param?.toLowerCase()
        if (!key) continue
        if (key === 'host') {
          const patterns = words(line.value)
          if (matches(patterns, final ? values.hostname || alias : alias)) {
            if (patterns.includes(alias)) declared = true
            visit(line.config, final)
          }
        } else if (key === 'match') {
          if (matchesCriteria(line.criteria, values, alias, localUser, final)) visit(line.config, final)
        } else if (key === 'include') {
          visit(line.includes, final)
        } else if (key === 'identityfile' || key === 'certificatefile') {
          const paths = values[key] || (values[key] = [])
          if (!paths.includes(line.value)) paths.push(line.value)
        } else if (values[key] === undefined) {
          values[key] = words(line.value).join(' ')
        }
      }
    }
    visit(entries, false)
    if (finalPass) visit(entries, true)
    return { values, declared }
  }
  return { aliases, resolve, localUser }
}

module.exports = { readSshConfigSections }
