import type { StoreConfig } from '../../types/platform'
import ZoomControl from '../common/zoom-control'

export default function ZoomMenu (props: { config: Pick<StoreConfig, 'zoom'> }) {
  const { store } = window
  return (
    <ZoomControl
      value={props.config.zoom ?? 1}
      onChange={(v) => store.zoom(v)}
    />
  )
}
