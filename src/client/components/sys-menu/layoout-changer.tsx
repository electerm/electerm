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
import { splitMap, splitMapDesc, type SplitLayout } from '../../common/constants/layout.ts'

const e = window.translate
const layoutIcons = {
  single: SingleIcon,
  twoColumns: TwoColumnsIcon,
  threeColumns: ThreeColumnsIcon,
  twoRows: TwoRowsIcon,
  threeRows: ThreeRowsIcon,
  grid2x2: Grid2x2Icon,
  twoRowsRight: TwoRowsRightIcon,
  twoColumnsBottom: TwoColumnsBottomIcon
}
const layouts = Object.values(splitMap)

export default function LayoutChanger (props: { onClose: () => void }) {
  const handleChangeLayout = (key: SplitLayout) => {
    window.store.setLayout(key)
    props.onClose?.()
  }

  const items = layouts.map(key => {
    const name = splitMapDesc[key]
    const Icon = layoutIcons[name]
    return (
      <button
        type='button'
        key={key}
        className='sub-context-menu-item'
        onClick={() => handleChangeLayout(key)}
      >
        <Icon /> {e(name)}
      </button>
    )
  })

  return (
    <div className='sub-context-menu'>
      {items}
    </div>
  )
}
