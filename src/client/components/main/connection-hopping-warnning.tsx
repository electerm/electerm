import { useEffect } from 'react'
import type { ClientStore } from '../../types/platform'
import ConnectionHoppingWarningText from '../common/connection-hopping-warning-text'
import { notification } from '../common/notification'
import * as ls from '../../common/safe-local-storage'
import {
  connectionHoppingWarnKey
} from '../../common/constants'

type Props = Pick<ClientStore, 'hasOldConnectionHoppingBookmark' | 'configLoaded'>

export default function ConnectionHoppingWarning (props: Props) {
  const {
    hasOldConnectionHoppingBookmark,
    configLoaded
  } = props
  function closeWarn () {
    notification.destroy(connectionHoppingWarnKey)
  }
  function showWarning () {
    if (
      !hasOldConnectionHoppingBookmark ||
      !configLoaded ||
      ls.getItem(connectionHoppingWarnKey) === 'yes'
    ) {
      return
    }
    notification.info({
      duration: 0,
      key: connectionHoppingWarnKey,
      description: (
        <ConnectionHoppingWarningText
          closeWarn={closeWarn}
        />
      )
    })
  }
  useEffect(() => {
    showWarning()
  }, [configLoaded, hasOldConnectionHoppingBookmark])
  return null
}
