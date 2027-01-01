interface LegacyTunnel {
  sshTunnel?: string | null
  sshTunnelRemotePort?: number | string | null
  sshTunnelLocalPort?: number | string | null
  sshTunnelRemoteHost?: string | null
}

export const buildSshTunnels = function <T extends LegacyTunnel> (inst: T) {
  return [{
    sshTunnel: inst.sshTunnel,
    sshTunnelRemotePort: inst.sshTunnelRemotePort,
    sshTunnelLocalPort: inst.sshTunnelLocalPort,
    sshTunnelRemoteHost: inst.sshTunnelRemoteHost
  }]
}
