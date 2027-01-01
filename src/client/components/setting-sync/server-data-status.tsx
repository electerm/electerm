import { syncTypes, type SyncType } from '../../common/constants'
import { useLayoutEffect, useState } from 'react'
import { LoadingOutlined, ReloadOutlined, DiffOutlined } from '@ant-design/icons'
import dayjs from 'dayjs'
import SyncDataCompare from './sync-data-compare'

const e = window.translate

interface ServerStatus {
  lastSyncTime?: number | string
  electermVersion?: string
  deviceName?: string
}

export default function ServerDataStatus (props: { type: SyncType, status?: ServerStatus, canCompare: boolean }) {
  const { store } = window
  const { type, status, canCompare } = props
  const [loading, setLoading] = useState(false)
  const [showCompare, setShowCompare] = useState(false)
  const token = store.getSyncToken(type)
  const gistId = store.getSyncGistId(type)
  const proxy = store.getSyncProxy(type)
  const password = store.getSyncPassword(type)
  // A saved account or folder change invalidates the comparison even if
  // the provider and the selected tables stayed the same.
  useLayoutEffect(() => {
    setShowCompare(false)
  }, [type, token, gistId, proxy, password])

  const canSync = token && (gistId || type === 'custom' || type === 'cloud' || type === syncTypes.webdav)

  async function handleReload () {
    setShowCompare(false)
    setLoading(true)
    await store.previewServerData(type)
      .catch(store.onError)
    setLoading(false)
  }

  function handleCompare () {
    setShowCompare(!showCompare)
  }

  function renderReloadButton () {
    if (loading) {
      return (
        <LoadingOutlined className='mg1l' />
      )
    }
    return (
      <span>
        <ReloadOutlined
          className='pointer mg1r hover-black'
          onClick={handleReload}
        />
        {canCompare && (
          <span
            className='pointer mg2l hover-black'
            onClick={handleCompare}
          >
            <DiffOutlined className='mg1r' />
            {e('compare') || 'compare'}
          </span>
        )}
      </span>
    )
  }

  function renderNoCredentials () {
    return (
      <p>
        <span>{e('syncServerDataStatus')}: -</span>
      </p>
    )
  }

  function renderNoData () {
    return (
      <p>
        <span>{e('syncServerDataStatus')}: -</span>
        {renderReloadButton()}
      </p>
    )
  }

  function renderStatus (status: ServerStatus) {
    const {
      lastSyncTime,
      electermVersion,
      deviceName = 'unknown'
    } = status

    return (
      <div>
        <p>
          <span className='mg1r'>{e('syncServerDataStatus')}:</span>
          <b className='mg1r'>{dayjs(lastSyncTime).format('YYYY-MM-DD HH:mm:ss')}</b>
          <span className='mg1r'>{e('from')}:</span>
          <b className='mg1r'>{deviceName}</b>
          <b className='mg1r'>(v{electermVersion})</b>
          {renderReloadButton()}
        </p>
      </div>
    )
  }

  if (!canSync) {
    return renderNoCredentials()
  }

  return (
    <>
      {status ? renderStatus(status) : renderNoData()}
      {canCompare && showCompare && <SyncDataCompare syncType={type} />}
    </>
  )
}
