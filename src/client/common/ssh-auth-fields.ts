import { isEqual, pick } from 'lodash-es'
import getProxy from './get-proxy.ts'
import { resolveLaunchFile } from './resolve.ts'
import { hasSshIdentity, inferSshAuthType } from './parse-quick-connect.ts'
import type { Endpoint, Profile, UncheckedEndpoint } from '../models/profile'
import type { Without } from '../models/overlay'

const keyInputs = ['privateKey', 'privateKeyPath', 'passphrase', 'certificate', 'certificatePath'] as const
const credentialInputs = ['password', ...keyInputs, 'agentIdentity'] as const
const credentials = [...credentialInputs, 'identityFiles', 'identitiesOnly', 'discoverSshKeysWithPassword']

type Previous = Endpoint | null | undefined
type KeyFields = Pick<Endpoint, typeof keyInputs[number]>
type ImportedFields = Record<string, unknown>

// A dictionary can match Endpoint's optional properties without checking
// any of them. Project every known field before preserving a typed hop.
type HopFields<T> = T extends readonly (infer Hop)[] ? readonly HopFields<Hop>[]
  : T extends undefined ? undefined
    : T extends Endpoint ? {
        [K in keyof Endpoint as string extends K ? never : K]: K extends keyof T
          ? K extends 'connectionHoppings' ? HopFields<T[K]> : T[K]
          : never
      } : UncheckedEndpoint

type UpgradedHops<T> = T extends readonly unknown[]
  ? HopFields<T> extends readonly Endpoint[] ? readonly Endpoint[] : readonly UncheckedEndpoint[]
  : T

interface IdentityOptions {
  editIdentityFiles?: boolean
}

// Ant Form submits mounted inputs. Retain edits made on either SSH tab.
export function sshFormValues (form: { getFieldsValue(all: true): Endpoint }, values: Endpoint, previous?: Previous) {
  const all = form.getFieldsValue(true)
  const result: Endpoint = { ...values }
  for (const field of [...credentialInputs, 'profile']) {
    if (Object.hasOwn(all, field)) result[field] = all[field]
  }
  return savedSshAuthFields(previous, result)
}

// Replacing a key can retire its paired certificate or inline contents.
// Keep the open editor in step with storage for subsequent saves and copies.
export function syncSavedSshIdentity (form: { setFieldsValue(values: KeyFields): void }, saved: Endpoint) {
  form.setFieldsValue(pick(saved, keyInputs))
}

export function usesSshProfile (tab: Endpoint) {
  return tab.authType === 'profiles' || (!tab.type && !tab.authType && tab.profile)
}

export function resolveSshAuth (tab: Endpoint, profiles: readonly Profile[]): Endpoint {
  const options: Endpoint = { ...tab }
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

function discoveryRoute (bookmark: Endpoint) {
  const hops = bookmark.connectionHoppings || []
  const endpoints = [bookmark, ...hops]
  const proxy = getProxy(bookmark, globalThis.window?.store?.config || {})
  return [
    proxy, proxy || hops.length ? '' : (bookmark.proxyCommand || ''), !!hops.length && !!bookmark.hasHopping,
    endpoints.map(item => [item.host, Number(item.port || 22), item.username || '', usesSshProfile(item) ? item.profile : ''])
  ]
}

export function mergeSshIdentity (previous: Previous, values: Endpoint, { editIdentityFiles = false }: IdentityOptions = {}) {
  const result: Endpoint = { ...previous, ...values }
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
    (Array.isArray(previous.identityFiles) && previous.identityFiles.some((file: string) => !result.identityFiles?.includes(file)))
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
export function editedSshAuthFields (previous: UncheckedEndpoint, edited: unknown): UncheckedEndpoint {
  if (!edited || typeof edited !== 'object' || Array.isArray(edited)) throw new Error('Expected an SSH bookmark object')
  const changes: ImportedFields = Object.create(null)
  for (const key of new Set([...Object.keys(previous), ...Object.keys(edited)])) {
    if (!isEqual(previous[key], (edited as ImportedFields)[key])) changes[key] = (edited as ImportedFields)[key]
  }
  // The same merge rules apply to repeated edits of the raw JSON preview.
  // Applying the editor's rules does not validate the preview as an Endpoint.
  return savedSshAuthFields(previous as Endpoint, changes, { editIdentityFiles: true })
}

export function savedSshAuthFields (previous: Previous, values: Endpoint, options?: IdentityOptions): Endpoint {
  const saved = mergeSshIdentity(previous, values, options)
  if (Array.isArray(previous?.connectionHoppings) && Array.isArray(values.connectionHoppings)) {
    const earlier = new Map(previous.connectionHoppings
      .filter((hop: Endpoint) => hop?.id)
      .map((hop: Endpoint) => [hop.id, hop]))
    saved.connectionHoppings = values.connectionHoppings.map((hop: Endpoint) => {
      const original = earlier.get(hop?.id)
      // Here the editor receives two typed endpoints, never an arbitrary JSON edit.
      return original ? editedSshAuthFields(original, hop) as Endpoint : hop
    })
  }
  return saved
}

// Only infer a tab for records with no current editor selection.
function upgradeEndpoint<T extends ImportedFields> (bookmark: T) {
  if (!usesSshProfile(bookmark) && (bookmark.authType || bookmark.agentIdentity || hasSshIdentity(bookmark))) {
    const authType = inferSshAuthType(bookmark)
    if (bookmark.authType !== authType) return { ...bookmark, authType }
  }
  return bookmark
}

// Import parsing checks IDs only. A dictionary can still supply arbitrary
// non-array hops or an authentication mode untouched by the SSH upgrade.
export type Supplied<T, K> = T extends unknown ? K extends keyof T ? T[K] : never : never

export type UpgradedSshBookmark<T extends ImportedFields> = Without<T, 'authType' | 'connectionHoppings'> & {
  authType?: string | Supplied<T, 'authType'>
  connectionHoppings?: UpgradedHops<Supplied<T, 'connectionHoppings'>>
}

export function upgradeSshBookmark<T extends ImportedFields> (bookmark: T) {
  const upgraded: ImportedFields = (!bookmark.type || bookmark.type === 'ssh') ? upgradeEndpoint(bookmark) : bookmark
  if (!Array.isArray(bookmark.connectionHoppings)) return upgraded as UpgradedSshBookmark<T>
  const connectionHoppings: readonly UncheckedEndpoint[] = bookmark.connectionHoppings
    .filter((hop: unknown) => hop && typeof hop === 'object' && !Array.isArray(hop))
    .map(upgradeEndpoint)
  return { ...upgraded, connectionHoppings } as UpgradedSshBookmark<T>
}

export { inferSshAuthType }

// CLI JSON and deep links may carry their own SSH login and jump hosts.
// Check each hop before merging identities or handing it to a terminal.
const launchTextFields = ['host', 'username', 'user', 'authType', ...credentialInputs] as const
type LaunchIdentity = Pick<Endpoint, typeof launchTextFields[number] | 'port' | 'profile' | 'identityFiles'>

export function checkLaunchIdentity (input: unknown): asserts input is LaunchIdentity {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid SSH connection')
  const tab = input as Record<string, unknown>
  for (const field of launchTextFields) {
    if (tab[field] !== undefined && typeof tab[field] !== 'string') throw new Error('Invalid SSH option: ' + field)
  }
  for (const value of [tab.port, tab.profile]) {
    if (value !== undefined && typeof value !== 'string' && typeof value !== 'number') throw new Error('Invalid SSH port or profile')
  }
  const files = tab.identityFiles
  if (files !== undefined && (!Array.isArray(files) || files.some(file => typeof file !== 'string'))) {
    throw new Error('Invalid SSH identity files')
  }
  const hops = tab.connectionHoppings
  if (hops === undefined) return
  if (!Array.isArray(hops)) throw new Error('Invalid SSH jump hosts')
  for (const hop of hops) checkLaunchIdentity(hop)
}

function launchSshFile (file: string, cwd: string, literal = false) {
  if (typeof file !== 'string') return file
  // Explicit IdentityFile lists preserve quoted whitespace and the "none"
  // sentinel. Only standalone legacy fields accept surrounding whitespace.
  if (literal && file === 'none') return file
  const value = literal ? file : file.trim()
  return /^~(?:$|[/\\])/.test(value) ? value : resolveLaunchFile(value, cwd)
}

function resolveLaunchIdentity (values: Endpoint, cwd: string) {
  const result: Endpoint = { ...values }
  const files = Array.isArray(values.identityFiles) && values.identityFiles
  if (values.privateKeyPath) {
    result.privateKeyPath = launchSshFile(values.privateKeyPath, cwd, files && files.includes(values.privateKeyPath))
  }
  if (files) result.identityFiles = files.map((file: string) => launchSshFile(file, cwd, true))
  if (values.certificatePath) result.certificatePath = launchSshFile(values.certificatePath, cwd)
  return result
}

export function cliSshAuthFields (values: Endpoint, privateKeyPath?: string, cwd?: string) {
  if (privateKeyPath) {
    // Compare the original -i with identities from URLs and --opts before
    // resolving it. Rewriting it first would retire a matching certificate.
    const replacement: Endpoint = { privateKeyPath, privateKey: '' }
    if (Array.isArray(values.identityFiles)) {
      replacement.identityFiles = [privateKeyPath]
      replacement.identitiesOnly = true
    }
    values = mergeSshIdentity(values, replacement, { editIdentityFiles: true })
  }
  const result: Endpoint = cwd ? resolveLaunchIdentity(values, cwd) : { ...values }
  if (cwd && Array.isArray(values.connectionHoppings)) {
    result.connectionHoppings = values.connectionHoppings.map((hop: Endpoint) =>
      hop && typeof hop === 'object' ? resolveLaunchIdentity(hop, cwd) : hop)
  }
  result.authType = inferSshAuthType(result)
  return result as Endpoint & { authType: ReturnType<typeof inferSshAuthType> }
}
