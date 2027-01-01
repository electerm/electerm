/**
 * central state store powered by @electerm/manate
 */

import { StateStore } from './store'
import { manage } from '@electerm/manate'

const store = manage(new StateStore())

export default store
