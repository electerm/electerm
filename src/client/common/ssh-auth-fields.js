import { isEqual, pick } from 'lodash-es'
import getProxy from './get-proxy.js'
import { resolveLaunchFile } from './resolve.js'
import { hasSshIdentity, inferSshAuthType } from './parse-quick-connect.js'

const keyInputs = ['privateKey', 'privateKeyPath', 'passphrase', 'certificate', 'certificatePath']
const credentialInputs = ['password', ...keyInputs, 'agentIdentity']
const credentials = [...credentialInputs, 'identityFiles', 'identitiesOnly', 'discoverSshKeysWithPassword']

// Ant Form submits mounted inputs. Retain edits made on either SSH tab.
export function sshFormValues (form, values, previous) {
  const all = form.getFieldsValue(true)
  const result = { ...values }
  for (const field of [...credentialInputs, 'profile']) {
    if (Object.hasOwn(all, field)) result[field] = all[field]
  }
  return savedSshAuthFields(previous, result)
}

// Replacing a key can retire its paired certificate or inline contents.
// Keep the open editor in step with storage for subsequent saves and copies.
export function syncSavedSshIdentity (form, saved) {
  form.setFieldsValue(pick(saved, keyInputs))
}

export function usesSshProfile (tab) {
  return tab.authType === 'profiles' || (!tab.type && !tab.authType && tab.profile)
}

export function resolveSshAuth (tab, profiles) {
  const options = { ...tab }
  if (!usesSshProfile(tab)) return options
  options.authType = 'profiles'
  for (const field of credentials) delete options[field]
  const profile = profiles.find(p => p.id === tab.profile)
  if (!profile) return options
  if (profile.username) options.username = profile.username
  for (const field of credentials) {
    if (profile[field] !== undefined) options[field] = profile[field]
  }
  return options
}

function discoveryRoute (bookmark) {
  const hops = bookmark.connectionHoppings || []
  const endpoints = [bookmark, ...hops]
  const proxy = getProxy(bookmark, globalThis.window?.store?.config || {})
  return [
    proxy, proxy || hops.length ? '' : (bookmark.proxyCommand || ''), !!hops.length && !!bookmark.hasHopping,
    endpoints.map(item => [item.host, Number(item.port || 22), item.username || '', usesSshProfile(item) ? item.profile : ''])
  ]
}

export function mergeSshIdentity (previous, values, { editIdentityFiles = false } = {}) {
  const result = { ...previous, ...values }
  if (!previous) return result
  // Password rotation preserves the signing method for the same SSH login.
  if (previous.discoverSshKeysWithPassword && (!result.password || result.privateKey || result.privateKeyPath ||
      result.identityFiles || result.agentIdentity || !isEqual(discoveryRoute(previous), discoveryRoute(result)))) {
    result.discoverSshKeysWithPassword = false
  }
  if (editIdentityFiles && Array.isArray(values.identityFiles)) {
    // An explicitly supplied list also replaces the old disk fallback.
    if (result.privateKey && values.privateKey === undefined) result.privateKey = ''
    if (result.privateKeyPath && values.privateKeyPath === undefined &&
        !values.identityFiles.includes(result.privateKeyPath)) result.privateKeyPath = ''
  } else {
    const pathChanged = (result.privateKeyPath || '') !== (previous.privateKeyPath || '')
    const contentChanged = (result.privateKey || '') !== (previous.privateKey || '')
    if (contentChanged && result.privateKey && !pathChanged) result.privateKeyPath = ''
    if (pathChanged && !contentChanged && result.privateKey) result.privateKey = ''
    // Only imported or explicitly supplied lists need to follow a key edit.
    // An ordinary bookmark already names its key and keeps its agent policy.
    if (Array.isArray(previous.identityFiles) && (pathChanged || contentChanged)) {
      result.identityFiles = result.privateKeyPath ? [result.privateKeyPath] : []
      if (result.identitiesOnly === false && !(editIdentityFiles && values.identitiesOnly === false)) {
        result.identitiesOnly = true
      }
    }
  }
  // Certificates can authorize a signer independently of the private key.
  // A replacement must retire the old certificate in both storage forms.
  const retired = (previous.privateKey && previous.privateKey !== result.privateKey) ||
    (previous.privateKeyPath && previous.privateKeyPath !== result.privateKeyPath) ||
    (Array.isArray(previous.identityFiles) && previous.identityFiles.some(file => !result.identityFiles?.includes(file)))
  if (retired && editIdentityFiles && Array.isArray(values.identityFiles) &&
      values.identitiesOnly === undefined && result.identitiesOnly === false) result.identitiesOnly = true
  const certPathChanged = (previous.certificatePath || '') !== (result.certificatePath || '')
  const certChanged = (previous.certificate || '') !== (result.certificate || '')
  if (previous.certificate && !certChanged && (retired || certPathChanged)) result.certificate = ''
  if (previous.certificatePath && !certPathChanged && (retired || (certChanged && result.certificate))) result.certificatePath = ''
  return result
}

// The import preview edits a whole JSON object. Distinguish the fields the
// user changed from the old paths, contents and certificates still displayed.
export function editedSshAuthFields (previous, edited) {
  if (!edited || typeof edited !== 'object' || Array.isArray(edited)) throw new Error('Expected an SSH bookmark object')
  const changes = Object.create(null)
  for (const key of new Set([...Object.keys(previous), ...Object.keys(edited)])) {
    if (!isEqual(previous[key], edited[key])) changes[key] = edited[key]
  }
  return savedSshAuthFields(previous, changes, { editIdentityFiles: true })
}

export function savedSshAuthFields (previous, values, options) {
  const saved = mergeSshIdentity(previous, values, options)
  if (Array.isArray(previous?.connectionHoppings) && Array.isArray(values.connectionHoppings)) {
    const earlier = new Map(previous.connectionHoppings.filter(hop => hop?.id).map(hop => [hop.id, hop]))
    saved.connectionHoppings = values.connectionHoppings.map(hop => {
      const original = earlier.get(hop?.id)
      return original ? editedSshAuthFields(original, hop) : hop
    })
  }
  return saved
}

// Only infer a tab for records with no current editor selection.
function upgradeEndpoint (bookmark) {
  if (!usesSshProfile(bookmark) && (bookmark.authType || bookmark.agentIdentity || hasSshIdentity(bookmark))) {
    const authType = inferSshAuthType(bookmark)
    if (bookmark.authType !== authType) return { ...bookmark, authType }
  }
  return bookmark
}

export function upgradeSshBookmark (bookmark) {
  const upgraded = (!bookmark.type || bookmark.type === 'ssh') ? upgradeEndpoint(bookmark) : bookmark
  if (!Array.isArray(bookmark.connectionHoppings)) return upgraded
  const connectionHoppings = bookmark.connectionHoppings
    .filter(hop => hop && typeof hop === 'object' && !Array.isArray(hop))
    .map(upgradeEndpoint)
  return { ...upgraded, connectionHoppings }
}

export { inferSshAuthType }

function launchSshFile (file, cwd, literal = false) {
  if (typeof file !== 'string') return file
  // Explicit IdentityFile lists preserve quoted whitespace and the "none"
  // sentinel. Only standalone legacy fields accept surrounding whitespace.
  if (literal && file === 'none') return file
  const value = literal ? file : file.trim()
  return /^~(?:$|[/\\])/.test(value) ? value : resolveLaunchFile(value, cwd)
}

function resolveLaunchIdentity (values, cwd) {
  const result = { ...values }
  const files = Array.isArray(values.identityFiles) && values.identityFiles
  if (values.privateKeyPath) {
    result.privateKeyPath = launchSshFile(values.privateKeyPath, cwd, files && files.includes(values.privateKeyPath))
  }
  if (files) result.identityFiles = files.map(file => launchSshFile(file, cwd, true))
  if (values.certificatePath) result.certificatePath = launchSshFile(values.certificatePath, cwd)
  return result
}

export function cliSshAuthFields (values, privateKeyPath, cwd) {
  if (privateKeyPath) {
    // Compare the original -i with identities from URLs and --opts before
    // resolving it. Rewriting it first would retire a matching certificate.
    const replacement = { privateKeyPath, privateKey: '' }
    if (Array.isArray(values.identityFiles)) {
      replacement.identityFiles = [privateKeyPath]
      replacement.identitiesOnly = true
    }
    values = mergeSshIdentity(values, replacement, { editIdentityFiles: true })
  }
  const result = cwd ? resolveLaunchIdentity(values, cwd) : { ...values }
  if (cwd && Array.isArray(values.connectionHoppings)) {
    result.connectionHoppings = values.connectionHoppings.map(hop =>
      hop && typeof hop === 'object' ? resolveLaunchIdentity(hop, cwd) : hop)
  }
  result.authType = inferSshAuthType(result)
  return result
}
