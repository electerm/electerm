import { syncDataMaps } from '../../common/constants'
import DataSelectItem from './data-select-item'
import { getAIConfigsLabel } from '../../common/ai-feature'

const e = window.translate
const groups = Object.keys(syncDataMaps) as (keyof typeof syncDataMaps)[]

export default function DataSelect (props: { dataSyncSelected: readonly string[] }) {
  const {
    dataSyncSelected
  } = props
  return (
    <div className='pd2y pd1x'>
      {
        groups
          .map(d => {
            const checked = dataSyncSelected.includes(d)
            const title = d === 'aiConfigs' ? getAIConfigsLabel() : e(d)
            const boxProps = {
              checked,
              onChange: () => window.store.toggleDataSyncSelected(d),
              title,
              value: d
            }
            return (
              <DataSelectItem
                key={d}
                {...boxProps}
              />
            )
          })
      }
    </div>
  )
}
