export const sshTunnelHelpLink = 'https://github.com/electerm/electerm/wiki/How-to-use-ssh-tunnel'
export const proxyHelpLink = 'https://github.com/electerm/electerm/wiki/proxy-format'
export const regexHelpLink = 'https://github.com/electerm/electerm/wiki/Terminal-keywords-highlight-regular-expression-exmaples'
export const connectionHoppingWikiLink = 'https://github.com/electerm/electerm/wiki/Connection-Hopping-Behavior-Change-in-electerm-since-v1.50.65'
export const aiConfigWikiLink = 'https://github.com/electerm/electerm/wiki/AI-model-config-guide'
export const installCommandHelpLink = 'https://github.com/electerm/electerm/wiki/Install-electerm-command'
export const sshKeyContentOrPathHelpLink = 'https://github.com/electerm/electerm/wiki/SSH-Key-Content-vs-Key-Path'
export const serialControlWikiLink = 'https://github.com/electerm/electerm/wiki/Serial-port-control-panel'
export const electermRemoteWikiLink = 'https://github.com/electerm/electerm/wiki/Electerm-Remote'
export const notificationWikiLink = 'https://github.com/electerm/electerm/wiki/Terminal-bell-and-notifications'

export const terminalSettingWikiLinks = {
  terminalBell: notificationWikiLink,
  unseenTabOutput: notificationWikiLink,
  disableWrap: 'https://github.com/electerm/electerm/wiki/Disable-terminal-wrapping',
  disableKeywordHighlight: regexHelpLink,
  showCmdSuggestions: 'https://github.com/electerm/electerm/wiki/Terminal-command-suggestions',
  backspaceMode: 'https://github.com/electerm/electerm/wiki/Terminal-Backspace-sequence',
  shiftEnterMode: 'https://github.com/electerm/electerm/wiki/Terminal-Shift-Enter-sequence',
  mouseEventsRequireAlt:
    'https://github.com/electerm/electerm/wiki/Mouse-events-require-alt',
  sftpPathFollowSsh:
    'https://github.com/electerm/electerm/wiki/Warning-about-sftp-follow-ssh-path-function'
} as const
