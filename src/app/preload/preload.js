/**
 * preload
 */

const { ipcRenderer, contextBridge, webFrame, webUtils } = require('electron')

ipcRenderer.on('session-port', (event, { requestId }) => {
  window.postMessage({ type: 'electerm-session-port', requestId }, window.location.origin, event.ports)
})

contextBridge.exposeInMainWorld(
  'api', {
    requestCommonChannel: (requestId, token) => {
      const { port1, port2 } = new window.MessageChannel()
      ipcRenderer.postMessage('open-common-channel', token, [port1])
      window.postMessage({ type: 'electerm-common-channel', requestId }, window.location.origin, [port2])
    },
    requestSessionPort: (pid, attachToken, requestId, channel) => {
      return ipcRenderer.invoke('attach-session-port', { pid, attachToken, requestId, channel })
    },
    releaseSession: (pid, attachToken) => ipcRenderer.invoke('release-session', { pid, attachToken }),
    getZoomFactor: () => webFrame.getZoomFactor(),
    setZoomFactor: (nl) => webFrame.setZoomFactor(nl),
    getPathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file)
      } catch (error) {
        console.warn('webUtils.getPathForFile failed:', error)
        return null
      }
    },
    openDialog: (opts) => {
      return ipcRenderer.invoke('show-open-dialog-sync', opts)
    },
    saveDialog: (opts) => {
      return ipcRenderer.invoke('show-save-dialog', opts)
    },
    ipcOnEvent: (event, cb) => {
      ipcRenderer.on(event, cb)
    },
    ipcOffEvent: (event, cb) => {
      ipcRenderer.removeListener(event, cb)
    },
    runGlobalAsync: (name, ...args) => {
      return ipcRenderer.invoke('async', {
        name,
        args
      })
    },
    runSync: (name, ...args) => {
      return ipcRenderer.sendSync('sync-func', {
        name,
        args
      })
    },
    sendMcpResponse: (response) => {
      ipcRenderer.send('mcp-response', response)
    },
    onRemoteDesktop: cb => {
      const handler = (event, data) => cb(data)
      ipcRenderer.on('remote-desktop', handler)
      return () => ipcRenderer.removeListener('remote-desktop', handler)
    },
    onWebviewAuthRequest: (cb) => {
      const handler = (event, data) => cb(data)
      ipcRenderer.on('webview-auth-request', handler)
      return () => ipcRenderer.removeListener('webview-auth-request', handler)
    },
    sendWebviewAuthResponse: (response) => {
      ipcRenderer.send('webview-auth-response', response)
    }
  }
)
