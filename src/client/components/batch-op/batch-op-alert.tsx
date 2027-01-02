import { Alert } from 'antd'
import ExternalLink from '../common/external-link'

const batchOpHelpLink = 'https://docs.electerm.org/automation/#run-a-repeatable-batch-operation'

export default function BatchOpAlert () {
  const description = (
    <>
      <p>Actions: <code>connect, command, sftp_upload, sftp_download</code></p>
      <div><ExternalLink to={batchOpHelpLink}>{batchOpHelpLink}</ExternalLink></div>
    </>
  )

  return (
    <Alert
      description={description}
      type='info'
      showIcon
      className='mg1b'
    />
  )
}
