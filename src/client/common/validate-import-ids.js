// A single unbindable ID rolls back the entire SQLite insert. Check both
// fields used by db.insert before publishing the batch to the store.
export function validateImportIds (rows, name) {
  if (!Array.isArray(rows)) throw new Error(`Expected an array of ${name}`)
  for (let i = 0; i < rows.length; i++) {
    for (const key of ['id', '_id']) {
      const id = rows[i]?.[key]
      // Missing IDs can be generated on import. Older exports can use numbers.
      if (id != null && typeof id !== 'string' && !Number.isFinite(id)) {
        throw new Error(`Invalid ${name}[${i}].${key}: expected a string or number`)
      }
    }
  }
}
