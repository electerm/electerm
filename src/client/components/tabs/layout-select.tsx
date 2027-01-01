/**
 * Layout select content component
 */

import {
  SingleIcon,
  TwoColumnsIcon,
  ThreeColumnsIcon,
  TwoRowsIcon,
  ThreeRowsIcon,
  Grid2x2Icon,
  TwoRowsRightIcon,
  TwoColumnsBottomIcon
} from '../icons/split-icons'
import { splitMap, splitMapDesc, type SplitLayout } from '../../common/constants/layout'

const e = window.translate

const iconMaps = {
  single: SingleIcon,
  twoColumns: TwoColumnsIcon,
  threeColumns: ThreeColumnsIcon,
  twoRows: TwoRowsIcon,
  threeRows: ThreeRowsIcon,
  grid2x2: Grid2x2Icon,
  twoRowsRight: TwoRowsRightIcon,
  twoColumnsBottom: TwoColumnsBottomIcon
}

export function getLayoutIcon (layout: keyof typeof iconMaps) {
  return iconMaps[layout]
}

export default function LayoutSelect (props: { layout: string }) {
  const { layout } = props

  function handleChangeLayout (key: SplitLayout) {
    window.store.setLayout(key)
  }

  return (
    <div className='layout-menu-content'>
      {Object.values(splitMap).map((t) => {
        const v = splitMapDesc[t]
        const Icon = getLayoutIcon(v)
        const isActive = layout === t
        return (
          <div
            key={t}
            className={`layout-menu-item ${isActive ? 'active' : ''}`}
            onClick={() => handleChangeLayout(t)}
          >
            <Icon /> {e(v)}
          </div>
        )
      })}
    </div>
  )
}
