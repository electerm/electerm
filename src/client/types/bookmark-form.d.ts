import type { FormItemProps, InputProps } from 'antd'
import type { TextAreaProps } from 'antd/es/input/TextArea'
import type { ComponentProps, ReactNode } from 'react'
import type { DataId } from '../common/bookmark-types'
import type { ConnectionType } from '../common/constants/connection'
import type { Watcher } from '../common/custom-watcher'
import type defaultSettings from '../common/default-setting'
import type { formItemLayout } from '../common/form-layout'
import type formatSshTunnel from '../common/format-ssh-tunnel'
import type SwitchLabel from '../components/common/switch'
import type { Profile } from '../models/profile'
import type { Bookmark, StoredBookmarkGroup } from '../store/init-state'

type TextName = 'host' | 'title' | 'username' | 'user' | 'loginPrompt' | 'passwordPrompt' | 'type' |
  'setEnv' | 'startDirectoryLocal' | 'startDirectory' | 'fontFamily' | 'proxyCommand' | 'domain' |
  'hostSubject' | 'url' | 'useragent' | 'closeSequence'
type TextAreaName = 'interactiveValues' | 'description' | 'ca'
type NumberName = 'fontSize' | 'keepaliveInterval' | 'qualityLevel' | 'compressionLevel' | 'closeSequenceDelay'
type SwitchName = 'displayRaw' | 'x11' | 'usePasswordManager' | 'enableTerminalImage' | 'enableSsh' |
  'enableSftp' | 'disableRemoteMonitoring' | 'ignoreKeyboardInteractive' | 'isMFA' | 'secure' |
  'ignorePasvIp' | 'disableEpsv' | 'nla' | 'nativeRdp' | 'lock' | 'rtscts' | 'initialDtr' | 'initialRts' |
  'xon' | 'xoff' | 'xany' | 'tls' | 'viewOnly' | 'scaleViewport' | 'clipViewport' | 'hideAddressBar' | 'swapCtrlCmd'
type SelectName = 'encode' | 'txLineEnding' | 'rxLineEnding' | 'parity' | 'videoQuality'

type Defaults = typeof defaultSettings
export type TerminalBackgroundDefaults = Pick<Defaults, Extract<keyof Defaults, `terminalBackground${string}`>>
type Tunnel = Parameters<typeof formatSshTunnel>[0] & { id?: DataId, name?: string }
type Script =
  | { type?: 'command', delay?: number | string | null, script?: string | null }
  | { type: 'expect', prompt?: string, response?: string }

// A form can edit a sparse imported row, including options owned by other protocols.
export interface BookmarkFormValues extends Partial<Bookmark>,
  Partial<Record<TextName | TextAreaName | SelectName, string>>,
  Partial<Record<NumberName | 'dataBits' | 'stopBits', number>>,
  Partial<Record<SwitchName | 'useSshAgent' | 'agentForward' | 'shared', boolean>>,
  Partial<Record<'kex' | 'hmac' | 'serverHostKey' | 'cipher' | 'compress', string[]>> {
  category?: DataId
  color?: string
  icon?: string
  sshAgent?: string
  envLang?: string
  path?: string
  baudRate?: number | string
  remoteRoom?: string
  remoteFingerprint?: string
  terminalBackground?: Partial<TerminalBackgroundDefaults>
  runScripts?: Script[]
  sshTunnels?: Tunnel[]
  watchers?: Partial<Watcher>[]
}

// Defaults in source must use known names, even though stored rows allow extensions.
export type BookmarkDefaults = {
  [K in keyof BookmarkFormValues as string extends K ? never : K]: BookmarkFormValues[K]
}

export interface BookmarkInitProps {
  formData?: BookmarkFormValues
  bookmarkGroups?: readonly (StoredBookmarkGroup | string)[]
  currentBookmarkGroupId?: DataId
  store?: { config?: { terminalType?: string } }
}

type FieldLabel = string | (() => ReactNode)
type Options<T> = { label: ReactNode, value: T }[]
type ProfileFilter = (profile: Profile) => boolean
interface NumberRange {
  min?: number
  max?: number
  step?: number
}

type InputField =
  | { type: 'input', name: TextName, props?: InputProps, normalize?: (value?: string) => string | undefined }
  | { type: 'textarea', name: TextAreaName, props?: TextAreaProps }
  | { type: 'colorTitle', name: 'title' }
  | { type: 'password', name: 'password' }
  | { type: 'number', name: NumberName | 'port', props?: NumberRange & { placeholder?: number | string } } & NumberRange
  | { type: 'switch', name: SwitchName, valuePropName: 'checked', props?: ComponentProps<typeof SwitchLabel> }
  | { type: 'select', name: SelectName, options: Options<string> }
  | { type: 'select', name: 'dataBits' | 'stopBits', options: Options<number> }
  | {
      type: 'autocomplete'
      name: 'envLang' | 'term' | 'baudRate'
      options: Options<string>
      normalize?: (value?: string) => string | number | undefined
      props?: { allowClear?: boolean, placeholder?: string }
    }

type CustomField =
  | { type: 'categorySelect', name: 'category' }
  | { type: 'proxy', name: 'proxy' }
  | { type: 'terminalBackground', name: 'terminalBackground' }
  | { type: 'execSettings', name?: never }
  | { type: 'runScripts', name: 'runScripts' }
  | { type: 'triggers', name: 'triggers' }
  | { type: 'quickCommands', name: '__quick__' }
  | { type: 'watchers', name: '__watchers__' }
  | { type: 'sshTunnels', name: '__tunnels__' }
  | { type: 'connectionHopping', name: '__hopping__' }
  | { type: 'sshAlgorithms', name: '__sshAlgorithms__' }
  | { type: 'sshHostSelector', name: 'host' }
  | { type: 'sshAgent', name: 'useSshAgent' }
  | { type: 'sshAuthTypeSelector', name: 'authType' }
  | { type: 'sshAuthSelector', name: '__auth__', formItemName: 'password', profileFilter?: ProfileFilter }
  | { type: 'profileItem', name: '__profile__', profileFilter: ProfileFilter }
  | { type: 'wiki', name: string, link: string }
  | { type: 'hostCheck', name: '__hostCheck__' }
  | { type: 'serialPathSelector', name: 'path' }
  | { type: 'vvFile', name: '__vv__' }

export type BookmarkField = {
  rules?: FormItemProps['rules']
  hidden?: boolean
  extra?: ReactNode
  showWhen?: (values: BookmarkFormValues) => boolean
} & ((InputField & { label: FieldLabel }) | (CustomField & { label?: FieldLabel }))

export interface BookmarkTab {
  key: 'main' | 'auth' | 'settings' | 'quickCommands' | 'triggers' | 'watchers' | 'tunnel' | 'connectionHopping'
  label: string
  fields: BookmarkField[]
}

type Tabs = BookmarkTab[] | ((options?: { hasProxy?: boolean }) => BookmarkTab[])

export type BookmarkConfig<T extends ConnectionType = ConnectionType> = {
  key: T
  type: T
  label?: string
  desktopOnly?: boolean
  testConnection?: boolean
  layout: typeof formItemLayout
  initValues: (props: BookmarkInitProps) => BookmarkFormValues & { type: T }
  formValues?: (values: BookmarkFormValues) => BookmarkFormValues
} & ({ tabs: Tabs, fields?: never } | { fields: BookmarkField[], tabs?: never })

export type BookmarkConfigs = { [T in ConnectionType]: BookmarkConfig<T> }
