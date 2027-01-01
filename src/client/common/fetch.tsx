// the final fetch wrapper
import { isString, isFunction } from 'lodash-es'
import { notification } from '../components/common/notification'

interface FetchOptions extends globalThis.RequestInit {
  timeout?: number
  handleResponse?(response: Response): unknown
  handleErr?(error: unknown): unknown
}

interface ErrorResponse {
  message?: string
  statusText?: string
  text?(): Promise<string>
  json?(): Promise<unknown>
}

function jsonHeader () {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  }
  const token = window.store?.config.tokenElecterm
  if (token !== undefined) headers.token = token
  return headers
}

function parseResponse (response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type') || ''
  const isJsonResult = contentType.toLowerCase().includes('application/json')
  return isJsonResult ? response.json() : response.text()
}

export async function handleErr (res: ErrorResponse) {
  console.debug(res)
  let text: unknown = res.message || res.statusText
  if (!isString(text)) {
    try {
      text = isFunction(res.text)
        ? await res.text()
        : isFunction(res.json) ? await res.json() : ''
    } catch (e) {
      console.error('fetch response parse fails', e)
    }
  }
  console.debug(text, 'fetch err info')
  notification.error({
    message: 'error',
    description: (
      <div className='common-err'>
        {isString(text) ? text : ''}
      </div>
    ),
    duration: 55
  })
}

export default class Fetch {
  static get (url: globalThis.RequestInfo | URL, data?: unknown, options?: FetchOptions) {
    return Fetch.connect(url, 'get', null, options)
  }

  static post (url: globalThis.RequestInfo | URL, data?: unknown, options?: FetchOptions) {
    return Fetch.connect(url, 'post', data, options)
  }

  static connect (url: globalThis.RequestInfo | URL, method: string, data?: unknown, options: FetchOptions = {}) {
    const body = {
      method,
      body: data
        ? JSON.stringify(data)
        : undefined,
      headers: jsonHeader(),
      timeout: 180000,
      ...options
    }
    return window.fetch(url, body)
      .then(res => {
        if (res.status > 304) {
          throw res
        }
        return res
      })
      .then(options.handleResponse || parseResponse, options.handleErr || handleErr)
  }
}
