// Remapping keeps declared properties alongside a string index signature.
export type Without<T, Keys extends PropertyKey> = {
  [K in keyof T as K extends Keys ? never : K]: T[K]
}

// Object spread replaces required keys. When an optional key is missing,
// the original value survives. A dictionary has no guaranteed overrides.
type ApplyChanges<Base, Extra> = Extra extends object
  ? string extends keyof Extra ? Record<string, unknown> : Without<Base, keyof Extra> & {
    [K in keyof Extra]: K extends keyof Base
      ? {} extends Pick<Extra, K> ? Extra[K] | Base[K] : Extra[K]
      : Extra[K]
  }
  : never

// Check for existing keys on each base variant independently.
export type Overlay<Base, Extra> = Base extends unknown ? ApplyChanges<Base, Extra> : never
