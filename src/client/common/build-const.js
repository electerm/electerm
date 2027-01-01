// Map each name to itself while preserving the order used in menus.
export function buildConst (names) {
  return Object.fromEntries(names.map(name => [name, name]))
}
