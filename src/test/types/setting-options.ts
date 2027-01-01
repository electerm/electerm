import defaults from '../../client/common/default-setting.ts'
import settingList from '../../client/common/setting-list.ts'
import {
  backgroundOptions, cursorStyles, isSettingAvailable, syncDirectionOptions,
  syncIntervalOptions, uiThemes
} from '../../client/common/setting-options.ts'

const config = { ...defaults }
config.onStartSessions = ['bookmark', 42]
config.onStartSessions = 'workspace'
config.execWindowsArgs.push('-NoLogo')
config.execMacArgs.push('-l')
config.execLinuxArgs.push('--login')
config.leftSideBarIcons.push('history')
config.cursorStyle = cursorStyles[1].id
// @ts-expect-error A numeric ID can only be used in a bookmark list.
config.onStartSessions = 42
// @ts-expect-error Shell arguments are strings.
config.execLinuxArgs.push(false)

const e = window.translate
const backgrounds = backgroundOptions(e, true)
backgrounds[2].desc = 'Preview'
syncIntervalOptions(e)[0].value.toFixed()
syncDirectionOptions(e)[0].value satisfies 'upload' | 'download'
// @ts-expect-error A translator must return labels as strings.
backgroundOptions(() => false)

declare const name: string
isSettingAvailable(name) satisfies boolean
settingList()[0].id satisfies 'setting-terminal'
// @ts-expect-error The common settings page is not a list item.
'setting-common' satisfies ReturnType<typeof settingList>[number]['id']

const themes = uiThemes({
  getSidebarList (key) {
    key satisfies 'terminalThemes'
    return [
      { id: 7, name: 'Custom', uiThemeConfig: { main: '#123' }, tags: ['dark'] },
      { id: 'terminal', tags: [] }
    ]
  }
})
themes[0].name.toUpperCase()
themes[0].uiThemeConfig.main.toUpperCase()
themes[0].tags[0].toUpperCase()
// @ts-expect-error A filtered theme retains its original fields only.
themes[0].unknownField.toUpperCase()
