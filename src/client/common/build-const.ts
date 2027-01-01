// Map each name to itself while preserving the order used in menus.
export function buildConst<Name extends string> (names: readonly Name[]) {
  return Object.fromEntries(names.map(name => [name, name])) as { [K in Name]: K }
}
