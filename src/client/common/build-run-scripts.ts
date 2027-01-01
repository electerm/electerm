interface LegacyScript {
  loginScriptDelay?: number | string | null
  loginScript?: string | null
}

export const buildRunScripts = function <T extends LegacyScript> (inst: T) {
  return [{
    delay: inst.loginScriptDelay || 0,
    script: inst.loginScript
  }]
}
