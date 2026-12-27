import { DEFAULT_PORTS } from '../../common/parse-quick-connect.js'

export { isRemoteLanAddress as isLanAddress } from '../../common/parse-quick-connect.js'
export const remotePort = DEFAULT_PORTS['electerm-remote']

export const hostStatus = {
  idle: 'Ready',
  starting: 'Starting…',
  listening: 'Waiting for connection',
  connecting: 'Connecting…',
  connected: 'Sharing desktop',
  error: 'Unable to start'
}
