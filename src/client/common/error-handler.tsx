/**
 * common error handler
 */

import { notification } from '../components/common/notification'

export default (e: unknown) => {
  const err = e && typeof e === 'object' ? e : {}
  const message = 'message' in err && typeof err.message === 'string' ? err.message : 'error'
  const stack = 'stack' in err && typeof err.stack === 'string' ? err.stack : undefined
  console.error(e)
  const description = (
    <div
      className='common-err-desc'
      title={stack}
    >
      {stack}
    </div>
  )
  notification.error({
    message,
    description,
    duration: 55
  })
}
