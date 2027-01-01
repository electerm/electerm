/**
 * test connection
 */

import type { Endpoint } from '../models/profile'
import fetch from './fetch-from-server'

export default (body: Endpoint) => {
  return fetch({
    body,
    action: 'test-terminal'
  })
}
