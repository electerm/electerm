// Keep the existing English wording until the locale pack supplies each
// new term. Use standalone labels where the words would need inflection.
function language () {
  return (window.store?.config?.language || window.initLanguage || 'en_us').split('_')[0]
}

export function passwordLabel (kind) {
  const lang = window.getLang()
  const type = window.translate(kind)
  if (!lang?.[kind]) return `${type} password`
  if (language() === 'en') return `${type} ${lang.password}`
  if (['zh', 'ja'].includes(language())) return type + lang.password
  return `${window.translate('password')} (${type})`
}

export function hostActionLabel (action, activity) {
  const term = window.getLang()?.[activity]
  if (!term) return window.capitalizeFirstLetter(action) + ' ' + activity
  const verb = window.translate(action)
  if (language() === 'en') return `${verb} ${term}`
  if (language() === 'zh') return verb + term
  return `${window.translate(activity)} · ${verb}`
}

export function characterRange (min, max) {
  const unit = window.getLang()?.characters || 'characters'
  return `${min}–${max} ${unit}`
}

export function hostStatusLabel (step) {
  const e = window.translate
  switch (step) {
    case 'idle': return e('ready')
    case 'starting': return e('starting') + '…'
    case 'connecting': return e('connecting') + '…'
    case 'listening': return e('Waiting for connection')
    case 'connected': return e('Sharing desktop')
    case 'error': return e('Unable to start')
  }
}
