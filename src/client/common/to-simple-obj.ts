import { cloneDeep } from 'lodash-es'

export default <T> (obj: T): T => {
  return cloneDeep(obj)
}
