const dec = (str: string) => {
  if (typeof str !== 'string') {
    return str
  }
  return str.split('').map((s, i) => {
    return String.fromCharCode((s.charCodeAt(0) - i - 1 + 65536) % 65536)
  }).join('')
}

interface PasswordFields {
  passwordEncrypted?: boolean
  password?: string
}

// Decoding mutates the fields and may remove the legacy flag.
export function decObj<T extends object> (obj: T & PasswordFields): Omit<T, keyof PasswordFields> & PasswordFields {
  if (obj.passwordEncrypted && obj.password) {
    obj.password = dec(obj.password)
    delete obj.passwordEncrypted
  }
  return obj
}
