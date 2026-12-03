import messages from './settings-messages.json'

export function settingsText (key) {
  const language = window.store?.config.language || window.initLanguage || 'en_us'
  return window.getLang?.(language)?.[key] || messages[language]?.[key] || messages.en_us[key]
}
