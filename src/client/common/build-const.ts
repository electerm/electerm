// Distribute over the alternatives of a tuple slot. Only a single literal
// guarantees a key, since e.g. 'ssh' | 'ftp' supplies just one of them.
type SingleName<T, All = T> = T extends string
  ? {} extends Record<T, unknown> ? never : [All] extends [T] ? T : never
  : never

type Slots<Names> = Extract<keyof Names, `${number}`>
type KnownNames<Names> = {
  [I in Slots<Names>]: SingleName<Names[I]>
}[Slots<Names>]

type NameMap<Names extends readonly string[]> = {
  [K in KnownNames<Names>]: K
} & {
  [K in Names[number]]?: K
}

// Map each name to itself while preserving the order used in menus.
export function buildConst<const Names extends readonly string[]> (names: Names) {
  return Object.fromEntries(names.map(name => [name, name])) as NameMap<Names>
}
