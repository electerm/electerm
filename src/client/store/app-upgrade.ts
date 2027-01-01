/**
 * app upgrade
 */

import { refsStatic } from '../components/common/ref'

export default {
  onCheckUpdate (isManual = false) {
    refsStatic.get('upgrade')?.appUpdateCheck(isManual)
  },

  getProxySetting (): string {
    const {
      proxy,
      enableGlobalProxy
    } = window.store.config
    if (!enableGlobalProxy) {
      return ''
    }
    return typeof proxy !== 'string' ? '' : proxy
  }
}
