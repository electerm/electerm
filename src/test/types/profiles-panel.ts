import { createElement } from 'react'
import type { SettingsTabProps } from '../../client/components/setting-panel/setting-modal'
import ProfileForm from '../../client/components/profile/profile-form'
import ProfileList from '../../client/components/profile/profile-list'
import ProfileTransport from '../../client/components/profile/profile-transport-mod'
import QuickCommandTransport from '../../client/components/quick-commands/quick-command-transport-mod'

declare const tab: Extract<SettingsTabProps, { settingTab: 'profiles' }>
const { store } = tab
const legacy = { id: 1, name: 'Work', rdp: { port: '3389' } }

createElement(ProfileForm, { store, formData: {} })
createElement(ProfileForm, { store, formData: legacy })
createElement(ProfileForm, { store, formData: store.profiles[0] })
// @ts-expect-error SSH identity file paths must be strings.
createElement(ProfileForm, { store, formData: { identityFiles: [false] } })
// @ts-expect-error Protocol-specific ports cannot be flag values.
createElement(ProfileForm, { store, formData: { ftp: { port: true } } })
createElement(ProfileList, { ...tab.listProps, list: [legacy] })
// @ts-expect-error Rows in the saved profile list must have IDs.
createElement(ProfileList, { ...tab.listProps, list: [{ name: 'Work' }] })

declare const profiles: ProfileTransport
declare const commands: QuickCommandTransport
profiles.name satisfies 'profiles'
commands.beforeUpload({ fileContent: '[]', fileName: 'commands.json' })
profiles.beforeUpload({ path: 'profiles.json', filePath: 'profiles.json' })
// @ts-expect-error A directory-only selection has no readable file.
profiles.beforeUpload({})
