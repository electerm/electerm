/**
 * Common field definitions shared across multiple configs
 * Reduces duplication and ensures consistency
 */
import {
  terminalTypes,
  commonTxLineEndings,
  commonRxLineEndings
} from '../../../common/constants'
import defaultSettings from '../../../common/default-setting'
import encodes from '../common/encodes'
import { isEmpty } from 'lodash-es'
import { hasCredentialProvider } from '../../../common/credential-provider.jsx'

const e = window.translate

const commonLangOptions = [
  'zh_CN.GBK',
  'C',
  'POSIX',
  'C.UTF-8',
  'en_US.UTF-8',
  'en_US',
  'en_GB.UTF-8',
  'fr_FR.UTF-8',
  'de_DE.UTF-8',
  'es_ES.UTF-8',
  'it_IT.UTF-8',
  'pt_BR.UTF-8',
  'pt_PT.UTF-8',
  'zh_CN.UTF-8',
  'zh_CN.GB2312',
  'zh_TW.UTF-8',
  'zh_HK.UTF-8',
  'zh_SG.UTF-8',
  'ja_JP.UTF-8',
  'ja_JP.eucJP',
  'ko_KR.UTF-8',
  'ru_RU.UTF-8',
  'ar_SA.UTF-8'
].map(l => ({ label: l, value: l }))

// Common individual fields
export const commonFields = {
  // Basic connection fields
  host: {
    type: 'input',
    name: 'host',
    label: () => e('host'),
    rules: [{ required: true, message: e('host') + ' required' }]
  },

  colorTitle: {
    type: 'colorTitle',
    name: 'title',
    label: () => e('title')
  },

  title: {
    type: 'input',
    name: 'title',
    label: () => e('title')
  },

  username: {
    type: 'input',
    name: 'username',
    label: () => e('username')
  },

  password: {
    type: 'password',
    name: 'password',
    label: () => e('password')
  },

  loginPrompt: {
    type: 'input',
    name: 'loginPrompt',
    label: () => e('loginPrompt'),
    props: { placeholder: '/login[: ]*$/i' }
  },

  passwordPrompt: {
    type: 'input',
    name: 'passwordPrompt',
    label: () => e('passwordPrompt'),
    props: { placeholder: '/password[: ]*$/i' }
  },

  port: {
    type: 'number',
    name: 'port',
    label: () => e('port'),
    rules: [{ required: true, message: 'port required' }]
  },

  description: {
    type: 'textarea',
    name: 'description',
    label: () => e('description')
  },

  category: {
    type: 'categorySelect',
    name: 'category',
    label: () => e('category')
  },

  type: {
    type: 'input',
    name: 'type',
    label: 'type',
    hidden: true
  },

  // SSH/Terminal specific fields
  setEnv: {
    type: 'input',
    name: 'setEnv',
    label: 'SetEnv',
    props: { placeholder: 'SEC=xxx BEC=xxxx' }
  },

  startDirectoryLocal: {
    type: 'input',
    name: 'startDirectoryLocal',
    label: `${e('startDirectory')}:${e('local')}`
  },

  startDirectory: {
    type: 'input',
    name: 'startDirectory',
    label: `${e('startDirectory')}:${e('remote')}`
  },

  interactiveValues: {
    type: 'textarea',
    name: 'interactiveValues',
    label: () => e('interactiveValues')
  },

  encode: {
    type: 'select',
    name: 'encode',
    label: () => e('encode'),
    options: encodes.map(k => ({ label: k.toUpperCase(), value: k }))
  },

  // Terminal UI settings
  envLang: {
    type: 'autocomplete',
    name: 'envLang',
    label: 'ENV:LANG',
    rules: [{ max: 130, message: '130 chars max' }],
    options: commonLangOptions,
    normalize: value => value ?? '',
    props: { allowClear: true, placeholder: `${e('default')} (${e('remote')})` }
  },

  terminalType: {
    type: 'autocomplete',
    name: 'term',
    label: () => e('terminalType'),
    rules: [{ required: true, message: 'terminal type required' }],
    options: terminalTypes.map(t => ({ label: t, value: t }))
  },

  displayRaw: {
    type: 'switch',
    name: 'displayRaw',
    label: () => e('displayRaw'),
    valuePropName: 'checked'
  },

  fontFamily: {
    type: 'input',
    name: 'fontFamily',
    label: () => e('fontFamily'),
    rules: [{ max: 130, message: '130 chars max' }],
    props: { placeholder: defaultSettings.fontFamily }
  },

  fontSize: {
    type: 'number',
    name: 'fontSize',
    label: () => e('fontSize'),
    props: {
      min: 9,
      max: 65535,
      step: 1,
      placeholder: defaultSettings.fontSize
    }
  },

  keepaliveInterval: {
    type: 'number',
    name: 'keepaliveInterval',
    label: () => e('keepaliveIntervalDesc'),
    props: {
      min: 0,
      max: 20000000,
      step: 1000
    }
  },

  terminalBackground: {
    type: 'terminalBackground',
    name: 'terminalBackground',
    label: () => e('terminalBackgroundImage')
  },

  proxy: {
    type: 'proxy',
    name: '__proxy__',
    label: () => e('proxy')
  },

  proxyCommand: {
    type: 'input',
    name: 'proxyCommand',
    label: 'ProxyCommand',
    get extra () {
      return `%h (${e('host')}), %p (${e('port')}), %r (${e('username')}). ${e('A configured proxy URL takes precedence.')}`
    },
    props: {
      placeholder: 'netbird ssh proxy %h %p',
      maxLength: 1024
    }
  },

  x11: {
    type: 'switch',
    name: 'x11',
    valuePropName: 'checked',
    label: 'x11'
  },
  // this bookmark asks a password manager widget for its password; shown only
  // with one installed, off unless the user asks for it
  usePasswordManager: {
    type: 'switch',
    name: 'usePasswordManager',
    label: () => e('usePasswordManager'),
    valuePropName: 'checked',
    get hidden () {
      return !hasCredentialProvider()
    }
  },

  // Dynamic sections
  quickCommands: {
    type: 'quickCommands',
    name: '__quick__',
    label: ''
  },

  sshTunnels: {
    type: 'sshTunnels',
    name: '__tunnels__',
    label: ''
  },

  connectionHopping: {
    type: 'connectionHopping',
    name: '__hopping__',
    label: ''
  },

  runScripts: {
    type: 'runScripts',
    name: 'runScripts',
    label: ''
  },

  triggers: {
    type: 'triggers',
    name: 'triggers',
    label: ''
  },

  // per-bookmark monitor commands, polled while the session is open
  watchers: {
    type: 'watchers',
    name: '__watchers__',
    label: ''
  },

  enableTerminalImage: {
    type: 'switch',
    name: 'enableTerminalImage',
    label: () => e('enableTerminalImage'),
    valuePropName: 'checked'
  }
}

// Common field groups for settings tabs
export function getTerminalSettings (...additionalProxyFields) {
  return [
    commonFields.terminalType,
    commonFields.proxy,
    ...additionalProxyFields,
    commonFields.displayRaw,
    commonFields.fontFamily,
    commonFields.fontSize,
    commonFields.keepaliveInterval
  ]
}

// Line-ending conversion, for the transports that have no pty line discipline
// in front of them (serial, telnet). Kept in one place so both forms offer the
// same values - the labels are plain English on purpose, TX/RX plus CR/LF are
// the terms every terminal calls them by and there is no locale key for them.
export const lineEndingFields = [
  {
    type: 'select',
    name: 'txLineEnding',
    label: 'TX line ending',
    options: commonTxLineEndings.map(d => ({ value: d.value, label: d.label }))
  },
  {
    type: 'select',
    name: 'rxLineEnding',
    label: 'RX line ending',
    options: commonRxLineEndings.map(d => ({ value: d.value, label: d.label }))
  }
]

export const sshSettings = [
  {
    type: 'switch',
    name: 'enableSsh',
    label: 'SSH',
    valuePropName: 'checked'
  },
  {
    type: 'switch',
    name: 'enableSftp',
    label: 'SFTP',
    valuePropName: 'checked'
  },
  {
    type: 'switch',
    name: 'disableRemoteMonitoring',
    label: () => e('disable') + ' ' + e('monitorBar'),
    valuePropName: 'checked'
  },
  {
    type: 'switch',
    name: 'ignoreKeyboardInteractive',
    label: () => e('ignoreKeyboardInteractive'),
    valuePropName: 'checked'
  },
  commonFields.interactiveValues,
  commonFields.enableTerminalImage,
  ...getTerminalSettings(commonFields.proxyCommand),
  { type: 'sshAlgorithms', name: '__sshAlgorithms__' },
  commonFields.x11,
  commonFields.terminalBackground
]

// Common auth fields
export const basicAuthFields = [
  commonFields.host,
  commonFields.username,
  commonFields.password,
  commonFields.port,
  commonFields.category,
  commonFields.title,
  commonFields.description,
  commonFields.type
]

// SSH auth tab, split into settings-style sections: the connection basics
// first, then authentication, then per-session terminal behaviour.
export const sshAuthGroups = () => [
  {
    fields: [
      commonFields.category,
      commonFields.colorTitle,
      { ...commonFields.host, type: 'sshHostSelector' },
      commonFields.port,
      commonFields.username,
      commonFields.description
    ]
  },
  {
    title: e('auth'),
    fields: [
      { type: 'sshAuthTypeSelector', name: 'authType', label: '' },
      { type: 'sshAuthSelector', name: '__auth__', label: '', formItemName: 'password' },
      { type: 'sshAgent', name: 'useSshAgent' },
      { type: 'switch', name: 'isMFA', label: () => e('MFA/OTP'), valuePropName: 'checked' },
      commonFields.usePasswordManager
    ]
  },
  {
    title: e('terminal'),
    fields: [
      commonFields.runScripts,
      commonFields.setEnv,
      commonFields.startDirectoryLocal,
      commonFields.startDirectory,
      commonFields.envLang,
      commonFields.encode,
      commonFields.type
    ]
  }
]

// Telnet auth tab - same section split, with the prompt-based auth fields
// grouped under authentication (no privateKey auth for telnet).
export const telnetAuthGroups = () => [
  {
    fields: [
      commonFields.category,
      commonFields.colorTitle,
      commonFields.host,
      commonFields.port,
      commonFields.username,
      commonFields.password,
      commonFields.usePasswordManager,
      commonFields.description
    ]
  },
  {
    title: e('auth'),
    fields: [
      commonFields.loginPrompt,
      commonFields.passwordPrompt,
      { type: 'profileItem', name: '__profile__', label: '', profileFilter: d => !isEmpty(d.telnet) }
    ]
  },
  {
    title: e('terminal'),
    fields: [
      commonFields.runScripts,
      commonFields.setEnv,
      commonFields.startDirectoryLocal,
      commonFields.startDirectory,
      commonFields.interactiveValues,
      commonFields.encode,
      commonFields.type
    ]
  }
]

// Common tab configurations - functions to ensure translation happens at render time
export const quickCommandsTab = () => ({
  key: 'quickCommands',
  label: e('quickCommands'),
  fields: [commonFields.quickCommands]
})

export const triggersTab = () => ({
  key: 'triggers',
  label: e('triggers'),
  fields: [commonFields.triggers]
})

export const watchersTab = () => ({
  key: 'watchers',
  label: 'Watchers',
  fields: [commonFields.watchers]
})

export const sshTunnelTab = () => ({
  key: 'tunnel',
  label: e('sshTunnel'),
  fields: [commonFields.sshTunnels]
})

export const connectionHoppingTab = () => ({
  key: 'connectionHopping',
  label: e('connectionHopping'),
  fields: [commonFields.connectionHopping]
})
