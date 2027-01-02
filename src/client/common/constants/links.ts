export const sshTunnelHelpLink = 'https://electerm.org/blogs/ssh-tunnels/'
export const proxyHelpLink = 'https://docs.electerm.org/ssh-network/#proxy-url-formats'
export const regexHelpLink = 'https://docs.electerm.org/terminal/#highlight-keywords-with-regular-expressions'
export const connectionHoppingHelpLink = 'https://electerm.org/blogs/connection-hopping/'
export const aiConfigHelpLink = 'https://docs.electerm.org/ai-setup/'
export const installCommandHelpLink = 'https://electerm.org/blogs/electerm-command-in-path/'
export const sshKeyContentOrPathHelpLink = 'https://docs.electerm.org/ssh-auth/#make-key-rotation-work'
export const serialControlHelpLink = 'https://docs.electerm.org/consoles/#use-the-serial-control-panel'
export const electermRemoteHelpLink = 'https://docs.electerm.org/electerm-remote/'
export const notificationHelpLink = 'https://docs.electerm.org/terminal/#keep-output-and-recognize-busy-tabs'

export const agentNotificationHelpLink = 'https://docs.electerm.org/ai-agent/#get-notified-when-the-agent-finishes'
export const workspaceHelpLink = 'https://docs.electerm.org/workspaces/#save-a-workspace-for-a-project'
export const sftpPathFollowHelpLink = 'https://electerm.org/blogs/sftp-path-follow-terminal/'

export const terminalSettingHelpLinks = {
  terminalBell: notificationHelpLink,
  unseenTabOutput: notificationHelpLink,
  disableWrap: 'https://docs.electerm.org/terminal/#disable-wrapping',
  disableKeywordHighlight: regexHelpLink,
  showCmdSuggestions: 'https://docs.electerm.org/terminal/#command-suggestions',
  backspaceMode: 'https://docs.electerm.org/terminal/#backspace-sequence',
  shiftEnterMode: 'https://docs.electerm.org/terminal/#shift-and-enter',
  mouseEventsRequireAlt: 'https://electerm.org/blogs/mouse-events-require-alt/',
  sftpPathFollowSsh: sftpPathFollowHelpLink
} as const
