const { isDeepStrictEqual } = require('node:util')
const { dbAction } = require('./db')
const defaultSetting = require('../common/config-default')
const getPort = require('./get-port')
const { userConfigId } = require('../common/constants')
const generate = require('../common/uid')
const globalState = require('./glob-state')

// `pasteWhenContextMenu` (boolean) was replaced by `rightClickBehavior`
// ('context' | 'paste' | 'passthrough'). Configs saved by an older version
// still carry the boolean, so translate it once here — where the stored
// config first meets the defaults — and drop the dead key so the next save
// does not write it back.
function migrateRightClickBehavior (userConfig) {
  if (userConfig.rightClickBehavior === undefined) {
    userConfig.rightClickBehavior = userConfig.pasteWhenContextMenu
      ? 'paste'
      : defaultSetting.rightClickBehavior
  }
  delete userConfig.pasteWhenContextMenu
}

function migrateLeftSideBarIcons (userConfig) {
  const { leftSideBarIcons: icons, leftSideBarIconsVersion: version } = userConfig
  if (version >= defaultSetting.leftSideBarIconsVersion) return

  // The next preferences save records the version even if Remote is then hidden.
  userConfig.leftSideBarIconsVersion = defaultSetting.leftSideBarIconsVersion
  // Only the original default layout replaces Themes. Keep custom layouts in order.
  const wasDefault = version === undefined && isDeepStrictEqual(icons, [
    'bookmarks', 'quickConnect', 'terminalThemes', 'setting', 'settingSync', 'widgets'
  ])
  if (!Array.isArray(icons) || !icons.length || wasDefault) {
    delete userConfig.leftSideBarIcons
  } else if (!icons.includes('remoteHost')) {
    userConfig.leftSideBarIcons = [...icons, 'remoteHost']
  }
}

// Apply upgrades to the base of partial preference saves as well as reads.
async function getDbConfig () {
  const userConfig = await dbAction('data', 'findOne', {
    _id: userConfigId
  }) || {}
  delete userConfig.allowMultiInstance
  migrateRightClickBehavior(userConfig)
  migrateLeftSideBarIcons(userConfig)
  return userConfig
}

exports.getDbConfig = getDbConfig

exports.getConfig = async (inited, startup) => {
  // The first window already read and migrated these settings. Strip private
  // fields from a copy so the launch snapshot stays valid for window restore.
  const userConfig = startup ? { ...startup } : await getDbConfig()
  const credentials = { salt: userConfig.salt, hashedPassword: userConfig.hashedPassword }
  delete userConfig._id
  delete userConfig.host
  delete userConfig.terminalTypes
  delete userConfig.tokenElecterm
  delete userConfig.hashedPassword
  delete userConfig.salt
  const port = inited
    ? globalState.get('config').port
    : await getPort()
  const config = {
    ...defaultSetting,
    ...userConfig,
    port,
    tokenElecterm: inited ? globalState.get('config').tokenElecterm : generate()
  }
  return {
    userConfig,
    credentials,
    config
  }
}
