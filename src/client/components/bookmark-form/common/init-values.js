/**
 * Common utilities for config initValues
 */
import { isNewBookmarkId, authTypeMap } from '../../../common/constants.js'
import { getColorFromCategory, getIconFromCategory } from '../../../common/get-category-color.js'
import findBookmarkGroupId from '../../../common/find-bookmark-group-id.js'
import { sshFormValues } from '../../../common/ssh-auth-fields.js'
import { includeDeferredFields } from './edit-fields.js'
import deepCopy from 'json-deep-copy'

/**
 * Creates base init values that are common across all session types
 * @param {Object} props - Props containing formData, bookmarkGroups, currentBookmarkGroupId, store
 * @param {string} sessionType - The session type constant
 * @param {Object} defaults - Session-specific default values
 * @returns {Object} Combined init values
 */
export function createBaseInitValues (props, sessionType, defaults = {}) {
  const { formData = {}, bookmarkGroups = [], currentBookmarkGroupId } = props
  const id = formData.id || ''

  // Determine bookmark group ID
  const initBookmarkGroupId = !isNewBookmarkId(id)
    ? findBookmarkGroupId(bookmarkGroups, id)
    : currentBookmarkGroupId

  // Start with defaults and formData
  const base = {
    ...defaults,
    ...deepCopy(formData),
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
export function getTerminalDefaults (store) {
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
export function getTerminalBackgroundDefaults (defaultSetting) {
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

export function getAuthTypeDefault (props) {
  const r = {}
  if (window.store.defaultProfileId) {
    r.profile = window.store.defaultProfileId
    r.authType = authTypeMap.profiles
  }
  return r
}

export function bookmarkFormValues (config, form, values, formData) {
  const tabs = typeof config.tabs === 'function' ? config.tabs() : config.tabs
  if (tabs?.length > 1) values = includeDeferredFields(tabs, form.getFieldsValue(true), values)
  if (config.key === 'ssh') return sshFormValues(form, values, formData)
  const merged = { ...formData, ...values }
  return config.formValues ? config.formValues(merged) : merged
}
