/**
 * test connection
 */

import fetch from './fetch-from-server'

export default (body: object) => {
  return fetch<boolean>({
    body,
    action: 'test-terminal'
  })
}
