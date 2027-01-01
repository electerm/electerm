/**
 * Render proper form according to session config
 */
import type { BookmarkEditorProps, FormReady } from '../../types/bookmark-form'
import type { ConnectionType } from '../../common/constants/connection'
import sessionConfig from './config/session-config'
import { connectionMap } from '../../common/constants'
import FormRenderer from './form-renderer'

export default function renderForm (type: ConnectionType, props: BookmarkEditorProps, onForm: FormReady) {
  const conf = sessionConfig[type] || sessionConfig[connectionMap.ssh]
  // Each protocol owns a separate form store, including unvisited fields.
  return <FormRenderer key={conf.key} config={conf} props={props} onForm={onForm} />
}
