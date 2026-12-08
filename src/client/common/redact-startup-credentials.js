// JSON replacer for plaintext transfers, including nested bookmark data.
export function redactStartupCredentials (key, value) {
  if (key !== 'runScripts' || !Array.isArray(value)) return value
  return value.map(step => {
    if (step?.password === true) {
      const exported = { ...step }
      delete exported.response
      return exported
    }
    // Earlier drafts stored a password directly on the command row.
    if (typeof step?.password === 'string') {
      const exported = { ...step }
      delete exported.password
      if (step.type === 'expect') delete exported.response
      return exported
    }
    return step
  })
}
