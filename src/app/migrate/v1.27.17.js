/**
 * upgrade database to v1.27.7
 */

const { userConfigId } = require('../common/constants')
const { dbAction } = require('./nedb-instance')
const { updateDBVersion } = require('./version-upgrade')
const log = require('../common/log')
const { buildProxyString } = require('../lib/build-proxy')

async function fixConf () {
  log.info('Start update global proxy config')
  const q = {
    _id: userConfigId
  }
  const conf = await dbAction('data', 'findOne', q)
  if (!conf) {
    return
  }
  if (typeof conf.proxy !== 'string' || !conf.proxy) {
    const proxy = buildProxyString(conf)
    if (proxy) conf.proxy = proxy
  }
  const props = [
    'proxyPort', 'proxyType', 'proxyIp', 'proxyUsername', 'proxyPassword'
  ]
  for (const p of props) {
    delete conf[p]
  }
  await dbAction('data', 'update', q, {
    ...q,
    ...conf
  })
}

async function fixBookmarks () {
  log.info('Start update bookmark proxy config')
  const arr = await dbAction('bookmarks', 'find', {})
  log.info('bookmarks count:', arr.length)
  for (const b of arr) {
    if (typeof b.proxy === 'string') continue
    const proxy = buildProxyString(b.proxy || {})
    await dbAction('bookmarks', 'update', {
      _id: b._id
    }, {
      ...b,
      proxy
    })
  }
}

async function fixAll () {
  await fixConf()
  await fixBookmarks()
}

module.exports = async () => {
  const versionTo = '1.27.17'
  log.info(`Start: upgrading to v${versionTo}`)
  await fixAll()
  await updateDBVersion(versionTo)
  log.info(`Done: upgrading to v${versionTo}`)
}
