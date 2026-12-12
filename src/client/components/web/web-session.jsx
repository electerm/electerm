import AddressBar from './address-bar'
import WebAuthModal from './web-auth-modal'
import { parseWebBookmarkUrl } from '../../common/web-bookmark-url'
import React, { useState, useRef, useEffect, useCallback } from 'react'

export default function WebSession (props) {
  const {
    tab,
    reloadTab
  } = props
  const [zoom, setZoom] = useState(1.0)
  const [authRequest, setAuthRequest] = useState(null)
  const webviewRef = useRef(null)

  const { url = '' } = tab
  const addrProps = {
    url,
    title: tab.title,
    description: tab.description,
    zoom,
    onZoom: handleZoom,
    onOpen: () => {
      window.openLink(tab.url)
    },
    onReload: () => {
      reloadTab(
        tab
      )
    }
  }

  function handleZoom (v) {
    setZoom(v)
    const el = webviewRef.current
    if (!el) {
      return
    }
    if (el.setZoomFactor) {
      el.setZoomFactor(v)
    } else {
      el.style.zoom = v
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

  const handleAuthSubmit = useCallback((username, password) => {
    if (!authRequest) return
    window.api.sendWebviewAuthResponse({
      id: authRequest.id,
      username,
      password
    })
    setAuthRequest(null)
  }, [authRequest])

  const handleAuthCancel = useCallback(() => {
    if (!authRequest) return
    window.api.sendWebviewAuthResponse({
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
    if (!parseWebBookmarkUrl(tab.url)) {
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
        <iframe {...iframeProps} ref={webviewRef} />
      )
    }
    // No `disablewebsecurity` here, ever: the guest page is whatever URL the
    // user opened (a deep link, a pasted address, an MCP call), and turning the
    // same-origin policy off lets it read any other origin the machine can
    // reach -- localhost admin panels, cloud metadata, and `file://` URLs like
    // ~/.ssh/id_rsa. The page itself still loads fine with SOP on, because it
    // is the top-level document here. main/webview-handler.js enforces this a
    // second time so a future edit here cannot bring the attribute back.
    const viewProps = {
      src: url,
      style: {
        width: '100%',
        height: '100%',
        background: '#fff'
      },
      allowpopups: 'true',
      useragent: tab.useragent || 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    }
    return (
      <webview {...viewProps} ref={webviewRef} />
    )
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
