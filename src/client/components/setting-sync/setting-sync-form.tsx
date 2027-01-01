/**
 * setting sync panel，
 */

/**
 * bookmark form
 */
import { webdavOrigin } from '../../common/webdav-origin'
import { useEffect, useRef, type ComponentProps } from 'react'
import { ArrowDownOutlined, ArrowUpOutlined, SaveOutlined, ClearOutlined } from '@ant-design/icons'
import { Button, Input, Form, Alert } from 'antd'
import { notification } from '../common/notification'
import SwitchLabel from '../common/switch'
import Link from '../common/external-link'
import dayjs from 'dayjs'
import eq from 'fast-deep-equal'
import { syncTokenCreateUrls, syncTypes, type SyncType } from '../../common/constants'
import type { SyncSettings } from '../../types/platform'
import HelpIcon from '../common/help-icon'
import ServerDataStatus from './server-data-status'
import Password from '../common/password'
import { isError } from 'lodash-es'

const FormItem = Form.Item
const e = window.translate

interface SyncFormData {
  token?: string
  gistId?: string
  url?: string
  apiUrl?: string
  lastSyncTime?: number
  syncPassword?: string
  proxy?: string
  serverUrl?: string
  username?: string
  password?: string
  skipVerify?: boolean
}

interface Props {
  syncType: SyncType
  formData: SyncFormData
  serverStatus?: ComponentProps<typeof ServerDataStatus>['status']
}

function trim (str?: string) {
  return str ? str.trim() : ''
}

export default function SyncForm (props: Props) {
  const [form] = Form.useForm<SyncFormData>()
  // Watched at the top level on purpose: createWebdavItems() only runs for the
  // webdav sync type, so a hook inside it would change hook order when the
  // user switches syncType in the panel.
  const serverUrl = Form.useWatch('serverUrl', form)
  // WebDAV sync is scheme agnostic — http:// is fine, and on http there is no
  // TLS handshake for the skip-verify switch to affect, so drop it there.
  const isHttp = typeof serverUrl === 'string' &&
    serverUrl.trim().toLowerCase().startsWith('http://')
  const prevRef = useRef<SyncFormData | null>(null)
  const credentialOrigin = useRef(webdavOrigin(props.formData.serverUrl))

  useEffect(() => {
    if (prevRef.current && !eq(prevRef.current, props.formData)) {
      credentialOrigin.current = webdavOrigin(props.formData.serverUrl)
      form.resetFields()
    }
    prevRef.current = props.formData
  }, [props.formData])

  const { syncType } = props
  function disabled () {
    if (syncType === syncTypes.cloud) {
      return !props.formData.token
    }
    if (syncType === syncTypes.webdav) {
      const { serverUrl, username, password } = props.formData
      return !serverUrl || !username || !password
    }
    const {
      token,
      gistId
    } = props.formData
    return !token || !gistId
  }

  function onValuesChange (changed: SyncFormData) {
    if (!Object.hasOwn(changed, 'serverUrl')) return
    const origin = webdavOrigin(changed.serverUrl)
    if (origin !== credentialOrigin.current) {
      form.setFieldsValue({ username: '', password: '', skipVerify: false })
      credentialOrigin.current = origin
    }
  }

  async function save (res: SyncFormData) {
    const { syncType } = props
    const up: SyncSettings = {}
    up[`${syncType}AccessToken`] = res.token
    if (res.gistId) {
      up[`${syncType}GistId`] = res.gistId
    } else if (syncType === syncTypes.cloud) {
      up.cloudGistId = 'cloud'
    }
    up[`${syncType}SyncPassword`] = res.syncPassword || ''
    if (res.apiUrl) {
      up[`${syncType}ApiUrl`] = res.apiUrl
    } else if (syncType === syncTypes.cloud) {
      up.cloudApiUrl = 'https://sync.electerm.org/api/sync'
    }
    up[`${syncType}Proxy`] = res.proxy || ''

    // Handle WebDAV specific fields
    if (syncType === syncTypes.webdav) {
      up.webdavServerUrl = res.serverUrl || ''
      up.webdavUsername = res.username || ''
      up.webdavPassword = res.password || ''
      up.webdavSkipVerify = res.skipVerify || false
    }

    try {
      await window.store.updateSyncSetting(up, credentialOrigin.current)
    } catch (err) {
      return notification.error({ message: isError(err) ? err.message : String(err) })
    }
    const test = await window.store.testSyncToken(syncType, res.gistId)
    if (isError(test)) {
      return notification.error({
        message: test.message || 'Request failed',
        description: test.stack || 'Request failed'
      })
    }
    // if (!res.gistId && syncType !== syncTypes.custom && syncType !== syncTypes.cloud) {
    //   window.store.createGist(syncType)
    // }
  }

  function upload () {
    window
      .store
      .uploadSetting(props.syncType)
      .catch(window.store.onError)
  }

  function download () {
    window
      .store
      .downloadSetting(props.syncType)
      .catch(window.store.onError)
  }

  // onChangeAutoSync = checked => {
  //   this.window.store.updateSyncSetting({
  //     autoSync: checked
  //   })
  // }

  function getTokenCreateGuideUrl () {
    return syncTokenCreateUrls[props.syncType]
  }

  function renderGistUrl () {
    if (!props.formData.url) {
      return null
    }
    return (
      <Link to={props.formData.url}>Check gist</Link>
    )
  }

  const {
    lastSyncTime = ''
  } = props.formData

  const isCustom = syncType === syncTypes.custom
  const timeFormatted = lastSyncTime
    ? dayjs(lastSyncTime).format('YYYY-MM-DD HH:mm:ss')
    : '-'
  const customNameMapper = {
    token: 'JWT Secret',
    gist: 'User ID'
  }
  const otherNameMapper = {
    token: 'access token',
    gistId: 'gist id'
  }
  function createLabel (name: string) {
    return (
      <span>
        {isCustom && (name === 'token' || name === 'gist') ? customNameMapper[name] : name}
        <HelpIcon link={getTokenCreateGuideUrl()} />
      </span>
    )
  }
  function createPlaceHolder (name: keyof typeof otherNameMapper) {
    if (syncType === syncTypes.custom) {
      return name === 'token' ? customNameMapper.token : undefined
    }
    return syncType + ' ' + otherNameMapper[name]
  }
  function createId (name: keyof SyncFormData) {
    return 'sync-input-' + name + '-' + syncType
  }
  function renderWarning () {
    if (syncType === syncTypes.gitee) {
      return (
        <Alert
          title={
            <span>
              Gitee data sync is not recommended. For more information, please refer to the
              <Link to='https://github.com/electerm/electerm/wiki/gitee-data-sync-warning' className='mg1l'>
                wiki
              </Link>
              .
            </span>
          }
          type='warning'
          showIcon
          className='mg1b'
        />
      )
    }
    return null
  }
  function createUrlItem () {
    if (syncType === syncTypes.cloud) {
      return (
        <p>
          <Link to='https://sync.electerm.org'>
            https://sync.electerm.org[Beta]
          </Link>
        </p>
      )
    }
    if (syncType === syncTypes.webdav) {
      return createWebdavItems()
    }
    if (syncType !== syncTypes.custom) {
      return null
    }
    return (
      <FormItem
        label={createLabel('API Url')}
        name='apiUrl'
        normalize={trim}
        rules={[{
          max: 200, message: '200 chars max'
        }]}
      >
        <Input
          placeholder='API Url'
          id='sync-input-url-custom'
        />
      </FormItem>
    )
  }
  function createWebdavItems () {
    return (
      <div>
        <FormItem
          label={createLabel('URL')}
          name='serverUrl'
          normalize={trim}
          rules={[{
            max: 500, message: '500 chars max'
          }, {
            required: true, message: 'Server URL is required'
          }]}
        >
          <Input
            placeholder='http://192.168.1.10:8080/dav or https://your-webdav-server.com/remote.php/dav/files/username'
            id='sync-input-webdav-server-url'
          />
        </FormItem>
        <FormItem
          label={createLabel(e('username'))}
          name='username'
          normalize={trim}
          rules={[{
            max: 200, message: '200 chars max'
          }, {
            required: true, message: 'Username is required'
          }]}
        >
          <Input
            placeholder='WebDAV username'
            id='sync-input-webdav-username'
          />
        </FormItem>
        {
          // no TLS on an http:// server, so there is nothing to skip
          !isHttp
            ? (
              <FormItem
                label={createLabel('Skip SSL verify')}
                name='skipVerify'
                valuePropName='checked'
              >
                <SwitchLabel />
              </FormItem>
              )
            : null
        }
        <FormItem
          label={createLabel(e('password'))}
          name='password'
          normalize={trim}
          rules={[{
            max: 200, message: '200 chars max'
          }, {
            required: true, message: 'Password is required'
          }]}
        >
          <Password
            placeholder='WebDAV password'
            id='sync-input-webdav-password'
          />
        </FormItem>
      </div>
    )
  }
  const tokenLabel = createLabel('token')
  const gistLabel = createLabel('gist')
  const syncPasswordName = e('encrypt') + ' ' + e('password')
  const syncPasswordLabel = createLabel(syncPasswordName)
  function createIdItem () {
    if (syncType === syncTypes.cloud || syncType === syncTypes.webdav) {
      return null
    }
    return (
      <FormItem
        label={gistLabel}
        name='gistId'
        required
        normalize={trim}
        rules={[{
          max: 100, message: '100 chars max'
        }]}
      >
        <Input
          placeholder={createPlaceHolder('gistId')}
          id={createId('gistId')}
        />
      </FormItem>
    )
  }
  function createPasswordItem () {
    return (
      <FormItem
        label={syncPasswordLabel}
        hasFeedback
        name='syncPassword'
        normalize={trim}
        rules={[{
          max: 100, message: '100 chars max'
        }]}
      >
        <Password
          placeholder={syncType + ' ' + syncPasswordName}
          id={createId('syncPassword')}
        />
      </FormItem>
    )
  }
  function createProxyItem () {
    return (
      <FormItem
        label='Proxy'
        name='proxy'
        normalize={trim}
        rules={[{
          max: 200, message: '200 chars max'
        }]}
      >
        <Input
          placeholder='socks5://127.0.0.1:1080'
          id={createId('proxy')}
        />
      </FormItem>
    )
  }
  const { names, syncConfig } = window.store.getDataSyncNames()
  const nothingSelected = !names.length && !syncConfig
  const sprops = {
    type: syncType,
    canCompare: names.length > 0,
    status: props.serverStatus
  }
  function createTokenItem () {
    if (syncType === syncTypes.webdav) {
      return null
    }
    return (
      <FormItem
        label={tokenLabel}
        hasFeedback
        name='token'
        normalize={trim}
        rules={[{
          max: 1100, message: '1100 chars max'
        }, {
          required: true, message: createPlaceHolder('token') + ' required'
        }]}
      >
        <Password
          placeholder={createPlaceHolder('token')}
          id={createId('token')}
        />
      </FormItem>
    )
  }
  return (
    <Form<SyncFormData>
      onFinish={save}
      onValuesChange={onValuesChange}
      form={form}
      className='form-wrap pd1x'
      name={'setting-sync-form' + syncType}
      layout='vertical'
      initialValues={props.formData}
    >
      {renderWarning()}
      {createUrlItem()}
      {createTokenItem()}
      {
        createIdItem()
      }
      {
        createPasswordItem()
      }
      {
        createProxyItem()
      }
      <FormItem>
        <p>
          <Button
            type='dashed'
            className='mg1r mg1b sync-btn-save'
            htmlType='submit'
            icon={<SaveOutlined />}
          >{e('save')}
          </Button>
          {/* <Button
            type='dashed'
            onClick={this.sync}
            disabled={this.disabled()}
            className='mg1r'
            loading={isSyncingSetting}
            icon='swap'
          >{e('sync')}</Button> */}
          <Button
            type='dashed'
            onClick={upload}
            disabled={nothingSelected || disabled()}
            className='mg1r mg1b sync-btn-up'
            icon={<ArrowUpOutlined />}
          >{e('uploadSettings')}
          </Button>
          <Button
            type='dashed'
            onClick={download}
            disabled={nothingSelected || disabled()}
            className='mg1r mg1b sync-btn-down'
            icon={<ArrowDownOutlined />}
          >{e('downloadSettings')}
          </Button>
          <Button
            type='dashed'
            onClick={window.store.handleClearSyncSetting}
            disabled={disabled()}
            className='mg1r mg1b sync-btn-clear'
            icon={<ClearOutlined />}
          >{e('clear')}
          </Button>
        </p>
        <ServerDataStatus key={[syncType, ...names].join(',')} {...sprops} />
        <p>
          {e('lastSyncTime')}: {timeFormatted}
        </p>
        <p>
          {renderGistUrl()}
        </p>
      </FormItem>
    </Form>
  )
}
