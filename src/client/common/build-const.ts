type NameMap<Names extends readonly string[]> = { [K in Names[number]]: K }

// A runtime list can be a subset of its declared element type.
type PresentNames<Names extends readonly string[]> = string extends Names[number]
  ? Partial<NameMap<Names>>
  : number extends Names['length'] ? Partial<NameMap<Names>> : NameMap<Names>

// Map each name to itself while preserving the order used in menus.
export function buildConst<const Names extends readonly string[]> (names: Names) {
  return Object.fromEntries(names.map(name => [name, name])) as PresentNames<Names>
}
