import { termLSPrefix } from '../../common/constants'

import type { DataId } from '../../common/bookmark-types'

export default (id: DataId) => {
  return `${termLSPrefix}${id}`
}
