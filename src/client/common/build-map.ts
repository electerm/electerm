/**
 * build id -> item Map from array
 * O(n), unlike reduce + object spread which is O(n²)
 */

interface BuildMap {
  <T extends { id: unknown }> (arr?: readonly T[], key?: 'id'): Map<T['id'], T>
  // Before hydration a serialized row has no id and maps to undefined.
  <T extends { id: unknown }> (arr: readonly (T | string)[], key?: 'id'): Map<T['id'] | undefined, T | string>
  <T, K extends keyof T> (arr: readonly T[] | undefined, key: K): Map<T[K], T>
}

const buildMap: BuildMap = <T, K extends keyof T> (arr: readonly T[] = [], key: K = 'id' as K) => {
  const map = new Map<T[K], T>()
  for (const item of arr) {
    map.set(item[key], item)
  }
  return map
}

export default buildMap
