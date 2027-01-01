/**
 * Common utilities for config initValues
 */
import { isNewBookmarkId } from '../../../common/constants/bookmark.ts'
import { authTypeMap, type ConnectionType } from '../../../common/constants/connection.ts'
import type {
  BookmarkConfig,
  BookmarkDefaults,
  BookmarkFormValues,
  BookmarkInitProps,
  TerminalBackgroundDefaults
} from '../../../types/bookmark-form'
import { getColorFromCategory, getIconFromCategory } from '../../../common/get-category-color.ts'
import findBookmarkGroupId from '../../../common/find-bookmark-group-id.ts'
import { sshFormValues } from '../../../common/ssh-auth-fields.ts'
import { includeDeferredFields } from './edit-fields.ts'
import deepCopy from 'json-deep-copy'

export function createBaseInitValues<T extends ConnectionType> (
  props: BookmarkInitProps,
  sessionType: T,
  defaults: BookmarkDefaults = {}
): BookmarkFormValues & { type: T } {
  const { formData = {}, bookmarkGroups = [], currentBookmarkGroupId } = props
  const id = formData.id || ''

  // Determine bookmark group ID
  const initBookmarkGroupId = !isNewBookmarkId(id)
    ? findBookmarkGroupId(bookmarkGroups, id)
    : currentBookmarkGroupId

  // Start with defaults and formData
  const saved: BookmarkFormValues = deepCopy(formData)
  const base = {
    ...defaults,
    ...saved,
    type: sessionType,
    category: initBookmarkGroupId
  }

  // Only set default color if no color exists (for new bookmarks)
  if (!base.color) {
    base.color = getColorFromCategory(bookmarkGroups, base.category)
  }
  // same for the icon: a bookmark filed under a group starts with the group's
  // icon, and can still be changed or removed on its own
  if (!base.icon) {
    base.icon = getIconFromCategory(bookmarkGroups, base.category)
  }

  return base
}

/**
 * Common terminal-related defaults
 */
export function getTerminalDefaults (store: BookmarkInitProps['store']) {
  return {
    term: store?.config?.terminalType,
    displayRaw: false,
    encode: 'utf-8'
  }
}

/**
 * Common SSH-related defaults
 */
export function getSshDefaults () {
  return {
    enableSsh: true,
    runScripts: [{
      delay: 500,
      script: ''
    }]
  }
}

/**
 * Common terminal background defaults
 */
export function getTerminalBackgroundDefaults (defaultSetting: TerminalBackgroundDefaults) {
  return {
    terminalBackground: {
      terminalBackgroundImagePath: defaultSetting.terminalBackgroundImagePath,
      terminalBackgroundCoverMode: defaultSetting.terminalBackgroundCoverMode,
      terminalBackgroundFilterOpacity: defaultSetting.terminalBackgroundFilterOpacity,
      terminalBackgroundFilterBlur: defaultSetting.terminalBackgroundFilterBlur,
      terminalBackgroundFilterBrightness: defaultSetting.terminalBackgroundFilterBrightness,
      terminalBackgroundFilterGrayscale: defaultSetting.terminalBackgroundFilterGrayscale,
      terminalBackgroundFilterContrast: defaultSetting.terminalBackgroundFilterContrast,
      terminalBackgroundText: defaultSetting.terminalBackgroundText,
      terminalBackgroundTextSize: defaultSetting.terminalBackgroundTextSize,
      terminalBackgroundTextColor: defaultSetting.terminalBackgroundTextColor,
      terminalBackgroundTextFontFamily: defaultSetting.terminalBackgroundTextFontFamily
    }
  }
}

export function getAuthTypeDefault () {
  const r: Pick<BookmarkFormValues, 'profile' | 'authType'> = {}
  if (window.store.defaultProfileId) {
    r.profile = window.store.defaultProfileId
    r.authType = authTypeMap.profiles
  }
  return r
}

export function bookmarkFormValues (
  config: BookmarkConfig,
  form: { getFieldsValue(all: true): BookmarkFormValues },
  values: BookmarkFormValues,
  formData?: BookmarkFormValues
): BookmarkFormValues {
  const tabs = typeof config.tabs === 'function' ? config.tabs() : config.tabs
  if (tabs && tabs.length > 1) values = includeDeferredFields(tabs, form.getFieldsValue(true), values)
  if (config.key === 'ssh') return sshFormValues(form, values, formData)
  const merged = { ...formData, ...values }
  return config.formValues ? config.formValues(merged) : merged
}
