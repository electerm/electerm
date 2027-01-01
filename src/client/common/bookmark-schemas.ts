/**
 * Bookmark schemas (ES module version for client)
 * Mirrors src/app/common/bookmark-zod-schemas.js with additional types
 */
import { z, type ZodShape } from './zod.ts'

// const runScriptSchema = z.object({
//   delay: z.number().optional().describe('Delay in ms before executing this command'),
//   script: z.string().describe('Command to execute')
// })

const quickCommandSchema = z.object({
  name: z.string().describe('Quick command name'),
  command: z.string().describe('Command')
})

const sshTunnelSchema = z.object({
  sshTunnel: z.enum(['forwardRemoteToLocal', 'forwardLocalToRemote', 'dynamicForward', 'remoteDynamicForward']).describe('Tunnel type'),
  sshTunnelLocalHost: z.string().optional().describe('Local host'),
  sshTunnelLocalPort: z.number().optional().describe('Local port'),
  sshTunnelRemoteHost: z.string().optional().describe('Remote host'),
  sshTunnelRemotePort: z.number().optional().describe('Remote port'),
  name: z.string().optional().describe('Tunnel name')
})

const sshAgentFields = {
  useSshAgent: z.boolean().optional().describe('Use SSH agent, default is true'),
  agentIdentity: z.string().optional().describe('Agent public key or SHA256 fingerprint'),
  identityFiles: z.array(z.string()).optional().describe('OpenSSH IdentityFile paths in preference order'),
  identitiesOnly: z.boolean().optional().describe('Limit the agent to identityFiles, default true when a list is supplied'),
  sshAgent: z.string().optional().describe('SSH agent path')
}

const connectionHoppingSchema = z.object({
  ...sshAgentFields,
  host: z.string().describe('Host address'),
  port: z.number().optional().describe('Port number'),
  username: z.string().optional().describe('Username'),
  password: z.string().optional().describe('Password'),
  privateKey: z.string().optional().describe('Private key content'),
  privateKeyPath: z.string().optional().describe('Path of the private key file, ignored when privateKey content is set'),
  passphrase: z.string().optional().describe('Passphrase'),
  certificate: z.string().optional().describe('Certificate content'),
  certificatePath: z.string().optional().describe('Path of the certificate file, ignored when certificate content is set'),
  authType: z.string().optional().describe('Auth type'),
  profile: z.string().optional().describe('Profile id')
})

const commonNetworkBookmarkProps = {
  title: z.string().describe('Bookmark title'),
  host: z.string().describe('Host address'),
  port: z.number().optional().describe('Port number'),
  username: z.string().optional().describe('Username'),
  password: z.string().optional().describe('Password'),
  description: z.string().optional().describe('Bookmark description'),
  startDirectory: z.string().optional().describe('Remote starting directory'),
  startDirectoryLocal: z.string().optional().describe('Local starting directory'),
  profile: z.string().optional().describe('Profile id'),
  proxy: z.string().optional().describe('Proxy address (socks5://...)')
}

export const sshBookmarkSchema = {
  ...commonNetworkBookmarkProps,
  host: z.string().describe('SSH host address'),
  port: z.number().optional().describe('SSH port (default 22)'),
  username: z.string().optional().describe('SSH username'),
  password: z.string().optional().describe('SSH password'),
  authType: z.enum(['password', 'privateKey', 'profiles']).optional().describe('SSH credential editor tab or profile selection'),
  privateKey: z.string().optional().describe('Private key content, used instead of privateKeyPath when both are set'),
  privateKeyPath: z.string().optional().describe('Path of the private key file to read, ignored when privateKey content is set'),
  passphrase: z.string().optional().describe('Passphrase for private key/certificate'),
  certificate: z.string().optional().describe('Certificate content, used instead of certificatePath when both are set'),
  certificatePath: z.string().optional().describe('Path of the certificate file to read, ignored when certificate content is set'),
  enableSsh: z.boolean().optional().describe('Enable ssh, default is true'),
  enableSftp: z.boolean().optional().describe('Enable sftp, default is true'),
  disableRemoteMonitoring: z.boolean().optional().describe('Disable remote metrics and custom watchers for this SSH bookmark(some old device do no support)'),
  ...sshAgentFields,
  agentForward: z.boolean().optional().describe('Enable SSH agent forwarding (like ssh -A), requires SSH agent, default is false'),
  kex: z.array(z.string()).optional().describe('Key exchange algorithms in preference order'),
  hmac: z.array(z.string()).optional().describe('MAC algorithms in preference order'),
  serverHostKey: z.array(z.string()).optional().describe('Server host key algorithms'),
  cipher: z.array(z.string()).optional().describe('Cipher list'),
  compress: z.array(z.string()).optional().describe('Compression algorithms'),
  quickCommands: z.array(quickCommandSchema).optional().describe('Quick commands'),
  x11: z.boolean().optional().describe('Enable x11 forwarding, default is false'),
  term: z.string().optional().describe('Terminal type, default is xterm-256color'),
  displayRaw: z.boolean().optional().describe('Display raw output, default is false'),
  encode: z.string().optional().describe('Charset, default is utf8'),
  envLang: z.string().optional().describe('SSH LANG, empty string uses the remote locale, default is en_US.UTF-8'),
  color: z.string().optional().describe('Tag color, like #000000'),
  icon: z.string().optional().describe('Icon of the bookmark: `icon:<name>` for a built-in icon (see electerm-icons, e.g. `icon:ubuntu`), or an absolute path of a local image file. Takes precedence over the colour'),
  sshTunnels: z.array(sshTunnelSchema).optional().describe('SSH tunnel definitions'),
  connectionHoppings: z.array(connectionHoppingSchema).optional().describe('Connection hopping definitions')
}

export const telnetBookmarkSchema = {
  ...commonNetworkBookmarkProps,
  host: z.string().describe('Telnet host address'),
  port: z.number().optional().describe('Telnet port (default 23)'),
  username: z.string().optional().describe('Telnet username'),
  password: z.string().optional().describe('Telnet password'),
  loginPrompt: z.string().optional().describe('Login prompt regex'),
  passwordPrompt: z.string().optional().describe('Password prompt regex'),
  txLineEnding: z.enum(['\r', '\n', '\r\n']).optional().describe('TX line ending appended on Enter: "\\r" (CR, default), "\\n" (LF), "\\r\\n" (CR+LF). Useful for telnet-to-serial-port servers'),
  rxLineEnding: z.enum(['none', 'lf_to_crlf', 'cr_to_crlf']).optional().describe('RX line ending conversion: "none" (pass-through, default), "lf_to_crlf" (LF→CRLF for LF-only devices), "cr_to_crlf" (CR→CRLF for CR-only devices, which otherwise overwrite the current line)')
}

export const serialBookmarkSchema = {
  title: z.string().describe('Bookmark title'),
  path: z.string().describe('Serial device path, e.g., /dev/ttyUSB0 or COM1'),
  encode: z.string().optional().describe('Serial text encoding for sending and receiving, default is utf-8'),
  baudRate: z.number().optional().describe('Baud rate (default 9600)'),
  dataBits: z.number().optional().describe('Data bits (default 8)'),
  stopBits: z.number().optional().describe('Stop bits (default 1)'),
  parity: z.enum(['none', 'even', 'odd', 'mark', 'space']).optional().describe('Parity (default none)'),
  rtscts: z.boolean().optional().describe('RTS/CTS flow control'),
  initialDtr: z.boolean().optional().describe('Assert DTR after opening the serial port (default true)'),
  initialRts: z.boolean().optional().describe('Assert RTS after opening the serial port (default true, driver may control RTS with RTS/CTS flow control)'),
  xon: z.boolean().optional().describe('XON flow control'),
  xoff: z.boolean().optional().describe('XOFF flow control'),
  xany: z.boolean().optional().describe('XANY flow control'),
  txLineEnding: z.enum(['\r', '\n', '\r\n']).optional().describe('TX line ending appended on Enter: "\\r" (CR, default), "\\n" (LF), "\\r\\n" (CR+LF)'),
  rxLineEnding: z.enum(['none', 'lf_to_crlf', 'cr_to_crlf']).optional().describe('RX line ending conversion: "none" (pass-through, default), "lf_to_crlf" (LF→CRLF for LF-only devices), "cr_to_crlf" (CR→CRLF for CR-only devices)'),
  closeSequence: z.string().optional().describe('Key sequence sent to the serial port when the user clicks "exit gracefully" in the terminal controls (e.g. to cleanly exit GNU screen before disconnecting a Bluetooth serial console). Supports \\n \\t \\r \\\\ and \\xHH hex bytes, default "\\x01ky" (Ctrl+A, k, y - GNU screen kill-window confirm)'),
  closeSequenceDelay: z.number().optional().describe('Milliseconds to wait after sending closeSequence before actually closing the port, default 500'),
  description: z.string().optional().describe('Bookmark description')
}

export const vncBookmarkSchema = {
  ...commonNetworkBookmarkProps,
  host: z.string().describe('VNC host address'),
  port: z.number().optional().describe('VNC port (default 5900)'),
  viewOnly: z.boolean().optional().describe('View only mode, default is false'),
  clipViewport: z.boolean().optional().describe('Clip viewport to window'),
  scaleViewport: z.boolean().optional().describe('Scale viewport to window, default is true'),
  qualityLevel: z.number().optional().describe('VNC quality level 0-9, lower is faster, default 3'),
  compressionLevel: z.number().optional().describe('VNC compression level 0-9, lower is faster, default 1'),
  shared: z.boolean().optional().describe('Shared session, default is true')
}

export const rdpBookmarkSchema = {
  ...commonNetworkBookmarkProps,
  host: z.string().describe('RDP host address'),
  port: z.number().optional().describe('RDP port (default 3389)'),
  domain: z.string().optional().describe('Login domain'),
  nativeRdp: z.boolean().optional().describe('Windows only: open the bookmark with the local RDP client (mstsc.exe) instead of the built-in one, default is false')
}

export const ftpBookmarkSchema = {
  title: z.string().describe('Bookmark title'),
  host: z.string().describe('FTP host address'),
  port: z.number().optional().describe('FTP port (default 21)'),
  user: z.string().optional().describe('FTP username'),
  password: z.string().optional().describe('FTP password'),
  secure: z.boolean().optional().describe('Use secure FTP (FTPS), default is false'),
  ignorePasvIp: z.boolean().optional().describe('Use the control connection IP for PASV on direct IPv4 connections, default is false'),
  disableEpsv: z.boolean().optional().describe('Skip EPSV on direct IPv4 connections, default is false'),
  encode: z.string().optional().describe('Charset for file names, default is utf-8'),
  profile: z.string().optional().describe('Profile id'),
  description: z.string().optional().describe('Bookmark description')
}

export const webBookmarkSchema = {
  url: z.string().describe('Website URL'),
  title: z.string().optional().describe('Bookmark title'),
  description: z.string().optional().describe('Bookmark description'),
  useragent: z.string().optional().describe('Custom user agent')
}

export const localBookmarkSchema = {
  title: z.string().describe('Bookmark title'),
  description: z.string().optional().describe('Bookmark description'),
  startDirectoryLocal: z.string().optional().describe('Local starting directory')
}

export const spiceBookmarkSchema = {
  ...commonNetworkBookmarkProps,
  host: z.string().describe('Spice host address'),
  port: z.number().optional().describe('Spice port (default 5900)'),
  tls: z.boolean().optional().describe('Connect over TLS, default false'),
  ca: z.string().optional().describe('CA certificate in PEM format, used to verify the TLS peer'),
  hostSubject: z.string().optional().describe('Expected TLS certificate subject, like CN=pve1,O=Example'),
  viewOnly: z.boolean().optional().describe('View only mode'),
  scaleViewport: z.boolean().optional().describe('Scale viewport to window, default is true')
}

export const bookmarkSchemas = {
  ssh: sshBookmarkSchema,
  telnet: telnetBookmarkSchema,
  serial: serialBookmarkSchema,
  vnc: vncBookmarkSchema,
  rdp: rdpBookmarkSchema,
  ftp: ftpBookmarkSchema,
  web: webBookmarkSchema,
  local: localBookmarkSchema,
  spice: spiceBookmarkSchema
} satisfies Record<string, ZodShape>
