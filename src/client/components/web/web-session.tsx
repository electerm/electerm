import type { WebviewAuthRequest } from '../../types/platform'
import type { StoreTab } from '../../store/init-state'
import AddressBar from './address-bar'
import WebAuthModal from './web-auth-modal'
import { parseWebBookmarkUrl } from '../../common/web-bookmark-url'
import React, { useState, useRef, useEffect, useCallback } from 'react'

interface Props {
  tab: StoreTab
  reloadTab(tab: StoreTab): void
}

interface ZoomableView extends globalThis.HTMLElement {
  setZoomFactor?(level: number): void
}

// React drops boolean values for this Electron attribute.
type GuestProps = Omit<React.ComponentProps<'webview'>, 'allowpopups'> & { allowpopups: 'true' }

export default function WebSession (props: Props) {
  const {
    tab,
    reloadTab
  } = props
  const [zoom, setZoom] = useState(1.0)
  const [authRequest, setAuthRequest] = useState<WebviewAuthRequest | null>(null)
  const webviewRef = useRef<ZoomableView | null>(null)
  const setView = useCallback((view: ZoomableView | null) => {
    webviewRef.current = view
  }, [])
  const url = typeof tab.url === 'string' ? tab.url : ''
  const addrProps = {
    url,
    title: tab.title,
    description: typeof tab.description === 'string' ? tab.description : undefined,
    zoom,
    onZoom: handleZoom,
    onOpen: () => {
      window.openLink(url)
    },
    onReload: () => {
      reloadTab(
        tab
      )
    }
  }

  function handleZoom (v: number) {
    setZoom(v)
    const el = webviewRef.current
    if (!el) {
      return
    }
    if (el.setZoomFactor) {
      el.setZoomFactor(v)
    } else {
      el.style.zoom = String(v)
    }
  }

  // Handle HTTP Basic Auth requests from webview
  useEffect(() => {
    if (!window.api || !window.api.onWebviewAuthRequest) {
      return
    }
    const removeListener = window.api.onWebviewAuthRequest((data) => {
      setAuthRequest(data)
    })
    return removeListener
  }, [])

  const handleAuthSubmit = useCallback((username: string, password: string) => {
    if (!authRequest) return
    window.api?.sendWebviewAuthResponse?.({
      id: authRequest.id,
      username,
      password
    })
    setAuthRequest(null)
  }, [authRequest])

  const handleAuthCancel = useCallback(() => {
    if (!authRequest) return
    window.api?.sendWebviewAuthResponse?.({
      id: authRequest.id,
      username: '',
      password: ''
    })
    setAuthRequest(null)
  }, [authRequest])

  // TODO: 支持自定义Header和Cookie
  // useEffect(() => {
  //   const webview = document.querySelector('webview')
  //   if (webview) {
  //     // 添加事件监听，输出所有的事件
  //     webview.addEventListener('did-start-loading', (e) => {
  //       console.log('did-start-loading', e)
  //     })
  //   }
  // }, []);

  // 打开webview的开发者工具
  // useEffect(() => {
  //   const webview = document.querySelector('webview')
  //   if (webview) {
  //     webview.addEventListener('dom-ready', () => {
  //       webview.openDevTools()
  //     })
  //   }
  // }, [])

  function renderView () {
    if (!parseWebBookmarkUrl(url)) {
      return (
        <div>
          URL: <b>{url}</b> not valid
        </div>
      )
    }
    if (window.et.isWebApp) {
      const iframeProps = {
        src: url,
        style: {
          width: '100%',
          height: '100%',
          border: 'none'
        }
      }
      return (
        <iframe {...iframeProps} ref={setView} />
      )
    }
    // No `disablewebsecurity` here, ever: the guest page is whatever URL the
    // user opened (a deep link, a pasted address, an MCP call), and turning the
    // same-origin policy off lets it read any other origin the machine can
    // reach -- localhost admin panels, cloud metadata, and `file://` URLs like
    // ~/.ssh/id_rsa. The page itself still loads fine with SOP on, because it
    // is the top-level document here. main/webview-handler.js enforces this a
    // second time so a future edit here cannot bring the attribute back.
    const viewProps: GuestProps = {
      ref: setView,
      src: url,
      style: {
        width: '100%',
        height: '100%',
        background: '#fff'
      },
      allowpopups: 'true',
      useragent: typeof tab.useragent === 'string' && tab.useragent ? tab.useragent : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    }
    return React.createElement<GuestProps>('webview', viewProps)
  }

  return (
    <div className='web-session-wrap'>
      {!tab.hideAddressBar && (
        <AddressBar {...addrProps} />
      )}
      <div className='web-session-content'>
        {renderView()}
      </div>
      <WebAuthModal
        authRequest={authRequest}
        onAuthSubmit={handleAuthSubmit}
        onAuthCancel={handleAuthCancel}
      />
    </div>
  )
}
