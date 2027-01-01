interface ProxySettings {
  proxy?: unknown
  enableGlobalProxy?: boolean
}

export default function getProxy<T extends object, Config extends object> (tab: T & ProxySettings, conf: Config & ProxySettings) {
  if (tab.proxy && typeof tab.proxy === 'string') {
    return tab.proxy
  } else if (conf.enableGlobalProxy && conf.proxy && typeof conf.proxy === 'string') {
    return conf.proxy
  }
  return ''
}
