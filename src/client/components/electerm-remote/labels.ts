import type { RemoteStep } from '../../types/remote-desktop'

// Use standalone labels where the words would need inflection.
function language () {
  return (window.store?.config?.language || window.initLanguage || 'en_us').split('_')[0]
}

export function videoQualityLabel () {
  return language() === 'en' ? 'Video quality' : window.translate('resolutions')
}

export function passwordLabel (kind: 'temporary' | 'static') {
  const lang = window.getLang()
  const type = window.translate(kind)
  if (language() === 'en') return `${type} ${lang.password}`
  if (['zh', 'ja'].includes(language())) return type + lang.password
  return `${window.translate('password')} (${type})`
}

export function hostActionLabel (action: 'start' | 'stop', activity: 'sharing' | 'listening') {
  const term = window.getLang()[activity]
  const verb = window.translate(action)
  if (language() === 'en') return `${verb} ${term}`
  if (language() === 'zh') return verb + term
  return `${window.translate(activity)} · ${verb}`
}

export function characterRange (min: number, max: number) {
  return `${min}–${max} ${window.getLang().characters}`
}

export function hostStatusLabel (step: RemoteStep) {
  const e = window.translate
  switch (step) {
    case 'idle': return e('ready')
    case 'starting': return e('starting') + '…'
    case 'connecting': return e('connecting') + '…'
    case 'listening': return e('waitingForConnection')
    case 'connected': return e('sharingDesktop')
    case 'error': return e('unableToStart')
  }
}
