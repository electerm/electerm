/**
 * file permission render
 */

import { Button, Space } from 'antd'
import type { mode2permission } from '../../common/mode2permission'

type Permission = ReturnType<typeof mode2permission>[number]
type Bit = keyof Permission['permission']
export type TogglePermission = (name: Permission['name'], bit: Bit) => void

const e = window.translate

export default (perm: Permission, onClick: TogglePermission) => {
  const {
    name,
    permission
  } = perm
  return (
    <div key={name + 'pr'} className='pd1b'>
      <span className='iblock mg1r'>{e(name)}</span>
      <Space.Compact className='iblock'>
        {
          (Object.keys(permission) as Bit[]).map(n => {
            const type = permission[n]
              ? 'primary'
              : 'dashed'
            return (
              <Button
                key={n + 'permi'}
                type={type}
                onClick={() => onClick(name, n)}
              >
                {e(n)}
              </Button>
            )
          })
        }
      </Space.Compact>
    </div>
  )
}
