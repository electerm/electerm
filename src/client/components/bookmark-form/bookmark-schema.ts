import type { ConnectionType } from '../../common/constants/connection'

type PromptSchemas = {
  [K in Exclude<ConnectionType, 'electerm-remote'>]: { type: K } & Record<string, string>
} & Record<'sshTunnelsItem' | 'connectionHoppingsItem', Record<string, string>>

const bookmarkSchema = {
  ssh: {
    type: 'ssh',
    host: 'string (required) - hostname or IP address',
    port: 'number (default: 22) - SSH port',
    username: 'string (required) - SSH username',
    password: 'string - password for authentication',
    privateKey: 'string - private key content (PEM/OpenSSH format) for key-based auth, takes priority over privateKeyPath',
    privateKeyPath: 'string - path of the private key file to read, ignored when privateKey content is set',
    passphrase: 'string - passphrase for private key/certificate',
    certificate: 'string - certificate content, takes priority over certificatePath',
    certificatePath: 'string - path of the certificate file to read, ignored when certificate content is set',
    authType: 'string - credential editor tab (password|privateKey|profiles), when have profile, should be profiles',
    profile: 'string - profile id to reuse saved auth',
    title: 'string - bookmark title',
    description: 'string - bookmark description',
    startDirectory: 'string - remote starting directory',
    startDirectoryLocal: 'string - local starting directory',
    enableSsh: 'boolean - enable ssh, default is true',
    enableSftp: 'boolean - enable sftp, default is true',
    disableRemoteMonitoring: 'boolean - Disable remote metrics and custom watchers for this SSH bookmark(some old device do no support), default is false',
    sshTunnels: 'array - ssh tunnel definitions (see sshTunnels items)',
    connectionHoppings: 'array - connection hopping definitions',
    agentIdentity: 'string - optional OpenSSH public key or SHA256 fingerprint for agent authentication',
    useSshAgent: 'boolean - use SSH agent, default is true',
    sshAgent: 'string - ssh agent path',
    agentForward: 'boolean - enable SSH agent forwarding (like ssh -A, needed to hop through a jump/bastion host), requires SSH agent, default is false',
    kex: 'array - key exchange algorithms in preference order',
    hmac: 'array - MAC algorithms in preference order',
    serverHostKey: 'array - server host key algorithms',
    cipher: 'array - cipher list',
    compress: 'array - compression algorithms (zlib@openssh.com, zlib, none)',
    runScripts: 'array - run scripts after connected ({delay,script})',
    quickCommands: 'array - quick commands ({name,command})',
    watchers: 'array - custom monitor watchers polled while the session is open ({id,name,command,interval,enabled}), interval in seconds, shown in the monitor bar and the info panel',
    triggers: 'array - declarative auto triggers ({id,name,enabled,match:{type:text|regex,value,caseSensitive},action:{type:send|notify,value},sendEnter,mode:repeat|once|cooldown,cooldownMs})',
    proxy: 'string - proxy address (socks5://...)',
    proxyCommand: 'string - ssh proxy command, supports %h (host) %p (port) %r (username) placeholders, e.g. `netbird ssh proxy %h %p` or `cloudflared access ssh --hostname %h`',
    x11: 'boolean - enable x11 forwarding, default is false',
    term: 'string - terminal type, default is xterm-256color, required',
    displayRaw: 'boolean - display raw output, default is false',
    encode: 'string - charset, default is utf8',
    envLang: 'string - SSH LANG, empty string uses the remote locale, default is en_US.UTF-8',
    setEnv: 'string - environment variables, format: `KEY1=VALUE1 KEY2=VALUE2`',
    color: 'string - tag color, like #000000',
    icon: 'string - icon of the bookmark: `icon:<name>` for a built-in icon (e.g. `icon:ubuntu`), or an absolute path of a local image file; takes precedence over the colour',
    interactiveValues: 'strings separated by newline'
  },
  sshTunnelsItem: {
    sshTunnel: 'string - forwardRemoteToLocal|forwardLocalToRemote|dynamicForward|remoteDynamicForward',
    sshTunnelLocalHost: 'string',
    sshTunnelLocalPort: 'number',
    sshTunnelRemoteHost: 'string',
    sshTunnelRemotePort: 'number',
    name: 'string - optional tunnel name'
  },
  connectionHoppingsItem: {
    host: 'string',
    port: 'number',
    username: 'string',
    password: 'string',
    privateKey: 'string',
    privateKeyPath: 'string - path of the private key file, ignored when privateKey is set',
    passphrase: 'string - passphrase',
    certificate: 'string',
    certificatePath: 'string - path of the certificate file, ignored when certificate is set',
    authType: 'string',
    profile: 'string - profile id'
  },
  telnet: {
    type: 'telnet',
    host: 'string (required) - hostname or IP address',
    port: 'number (default: 23) - Telnet port',
    username: 'string - username',
    password: 'string - password',
    title: 'string - bookmark title',
    description: 'string - bookmark description',
    loginPrompt: 'string - login prompt regex',
    passwordPrompt: 'string - password prompt regex',
    txLineEnding: 'string - TX line ending on Enter: "\\r" (CR, default), "\\n" (LF), "\\r\\n" (CR+LF)',
    rxLineEnding: 'string - RX line ending conversion: "none" (default), "lf_to_crlf" (for LF-only devices), "cr_to_crlf" (for CR-only devices)',
    runScripts: 'array - run scripts after connected ({delay,script})',
    triggers: 'array - declarative auto triggers, same shape as ssh.triggers',
    startDirectory: 'string - remote starting directory',
    startDirectoryLocal: 'string - local starting directory',
    profile: 'string - profile id',
    proxy: 'string - proxy address (socks5://...)'
  },
  serial: {
    type: 'serial',
    path: 'string (required) - serial port path, e.g., /dev/ttyUSB0 or COM1',
    encode: 'string - serial text encoding for sending and receiving, default is utf-8',
    baudRate: 'number (default: 9600) - baud rate',
    dataBits: 'number (default: 8) - data bits',
    stopBits: 'number (default: 1) - stop bits',
    parity: 'string - "none", "even", "odd", "mark", "space"',
    title: 'string - bookmark title',
    rtscts: 'boolean - enable RTS/CTS flow control, default is false',
    initialDtr: 'boolean - assert DTR after opening the port, default is true',
    initialRts: 'boolean - assert RTS after opening the port, default is true',
    xon: 'boolean - enable XON flow control, default is false',
    xoff: 'boolean - enable XOFF flow control, default is false',
    xany: 'boolean - enable XANY flow control, default is false',
    txLineEnding: 'string - TX line ending on Enter: "\\r" (CR, default), "\\n" (LF), "\\r\\n" (CR+LF)',
    rxLineEnding: 'string - RX line ending conversion: "none" (default), "lf_to_crlf" (for LF-only devices), "cr_to_crlf" (for CR-only devices)',
    closeSequence: 'string - key sequence sent to the serial port when the user clicks "exit gracefully" in the terminal controls, supports \\n \\t \\r \\\\ and \\xHH hex bytes, default "\\x01ky" (Ctrl+A, k, y - GNU screen kill-window confirm)',
    closeSequenceDelay: 'number - ms to wait after sending closeSequence before closing the port, default 500',
    runScripts: 'array - run scripts after connected ({delay,script})',
    triggers: 'array - declarative auto triggers, same shape as ssh.triggers',
    description: 'string - bookmark description'
  },
  vnc: {
    type: 'vnc',
    host: 'string (required) - hostname or IP address',
    port: 'number (default: 5900) - VNC port',
    username: 'string - VNC username',
    password: 'string - VNC password',
    viewOnly: 'boolean - view only mode, default is false',
    clipViewport: 'boolean - clip viewport to window, default is false',
    scaleViewport: 'boolean - scale viewport to window, default is true',
    qualityLevel: 'number (0-9) - VNC quality level, lower is faster, default is 3',
    compressionLevel: 'number (0-9) - VNC compression level, lower is faster, default is 1',
    shared: 'boolean - shared session, default is true',
    proxy: 'string - proxy address (socks5://...)',
    title: 'string - bookmark title',
    description: 'string - bookmark description',
    profile: 'string - profile id'
  },
  rdp: {
    type: 'rdp',
    host: 'string (required) - hostname or IP address',
    port: 'number (default: 3389) - RDP port',
    username: 'string - username',
    password: 'string - password',
    title: 'string - bookmark title',
    description: 'string - bookmark description',
    profile: 'string - profile id',
    proxy: 'string - proxy address (socks5://...)',
    domain: 'string - login domain',
    nativeRdp: 'boolean - Windows only: open with the local RDP client (mstsc.exe) instead of the built-in one, default is false'
  },
  ftp: {
    type: 'ftp',
    host: 'string (required) - hostname or IP address',
    port: 'number (default: 21) - FTP port',
    user: 'string - username',
    secure: 'boolean - use secure FTP (FTPS), default is false',
    ignorePasvIp: 'boolean - use the control connection IP for PASV on direct IPv4 connections, default is false',
    disableEpsv: 'boolean - skip EPSV on direct IPv4 connections, default is false',
    password: 'string - password',
    encode: 'string - charset for file names, default is utf-8',
    title: 'string - bookmark title',
    profile: 'string - profile id',
    description: 'string - bookmark description'
  },
  web: {
    type: 'web',
    url: 'string (required) - website URL',
    title: 'string - bookmark title',
    description: 'string - bookmark description',
    useragent: 'string - custom user agent'
  },
  local: {
    type: 'local',
    title: 'string - bookmark title',
    description: 'string - bookmark description',
    startDirectoryLocal: 'string - local starting directory',
    runScripts: 'array - run scripts after connected ({delay,script})',
    triggers: 'array - declarative auto triggers, same shape as ssh.triggers',
    execWindows: 'string - Windows exec path (overrides global setting)',
    execMac: 'string - Mac exec path (overrides global setting)',
    execLinux: 'string - Linux exec path (overrides global setting)',
    execWindowsArgs: 'array - Windows exec arguments',
    execMacArgs: 'array - Mac exec arguments',
    execLinuxArgs: 'array - Linux exec arguments'
  },
  spice: {
    type: 'spice',
    host: 'string (required) - hostname or IP address',
    port: 'number (default: 5900) - Spice port',
    password: 'string - Spice password',
    title: 'string - bookmark title',
    viewOnly: 'boolean - view only mode, default is false',
    scaleViewport: 'boolean - scale viewport to window, default is true',
    description: 'string - bookmark description',
    profile: 'string - profile id',
    proxy: 'string - proxy address (socks5://...)'
  }
} satisfies PromptSchemas

export function buildPrompt (description: string) {
  const lang = window.store.activeAIConfig?.languageAI || window.store.getLangName()
  const schemaDescription = Object.entries(bookmarkSchema)
    .map(([type, fields]) => {
      const fieldList = Object.entries(fields)
        .map(([key, desc]) => `    ${key}: ${desc}`)
        .join('\n')
      return `  ${type}:\n${fieldList}`
    })
    .join('\n\n')

  return `You are a bookmark configuration generator. Based on the user's natural language description, generate bookmark configurations in JSON format.

Available bookmark types and their fields:
${schemaDescription}

Important rules:
1. Analyze the user's description to determine the most appropriate connection type
2. For SSH connections, use type "ssh" and default port 22 unless specified
3. For Telnet connections, use type "telnet" and default port 23 unless specified
4. For VNC connections, use type "vnc" and default port 5900 unless specified
5. For RDP connections, use type "rdp" and default port 3389 unless specified
6. For FTP connections, use type "ftp" and default port 21 unless specified
7. For Serial connections, use type "serial"
8. For Web/Browser connections, use type "web" with a URL field
9. For Local terminal, use type "local"
10. Only include fields that are relevant to the connection type
11. Always include a meaningful title if not specified
12. Respond ONLY with valid JSON, no markdown formatting or explanations
13. Reply in ${lang} language

User description: ${description}

Generate the bookmark JSON:`
}

export default bookmarkSchema
