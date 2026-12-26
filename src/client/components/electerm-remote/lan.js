export const remotePort = 7443

export function isLanAddress (host) {
  return typeof host === 'string' &&
    /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.)/.test(host) &&
    host.split('.').length === 4 &&
    host.split('.').every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255)
}
