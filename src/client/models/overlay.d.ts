// Object spread replaces required keys. When an optional key is missing,
// the original value survives. A dictionary has no guaranteed overrides.
export type Overlay<Base, Extra> = Extra extends object
  ? string extends keyof Extra ? Record<string, unknown> : Omit<Base, keyof Extra> & {
    [K in keyof Extra]: K extends keyof Base
      ? {} extends Pick<Extra, K> ? Extra[K] | Base[K] : Extra[K]
      : Extra[K]
  }
  : never
