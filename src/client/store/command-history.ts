import { action as manateAction, type writeEmitter } from '@electerm/manate'
import uid from '../common/uid'

const action: typeof writeEmitter.action = manateAction

export default {
  addCmdHistory: action(function (cmd: string, _legacySource?: string) {
    if (!cmd || !cmd.trim()) {
      return
    }
    const { terminalCommandHistory } = window.store
    const existing = terminalCommandHistory.find(item => item.cmd === cmd)
    if (existing) {
      existing.count = existing.count + 1
      existing.lastUseTime = new Date().toISOString()
    } else {
      terminalCommandHistory.push({
        id: uid(),
        cmd,
        count: 1,
        lastUseTime: new Date().toISOString()
      })
    }
    if (terminalCommandHistory.length > 200) {
      // Delete the oldest 20 items when history exceeds 200
      terminalCommandHistory.sort((a, b) => new Date(a.lastUseTime).getTime() - new Date(b.lastUseTime).getTime())
      terminalCommandHistory.splice(0, 20)
    }
  }),

  deleteCmdHistory (cmd: string) {
    const { terminalCommandHistory } = window.store
    const idx = terminalCommandHistory.findIndex(item => item.cmd === cmd)
    if (idx !== -1) {
      terminalCommandHistory.splice(idx, 1)
    }
  },

  clearAllCmdHistory () {
    window.store.terminalCommandHistory = []
  },

  runCmdFromHistory (cmd: string) {
    if (window.store.runQuickCommand(cmd) === false) return
    window.store.addCmdHistory(cmd)
  }
}
