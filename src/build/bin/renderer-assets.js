// Pug owns index.html, so follow Vite's static imports here. Dynamic imports
// load their own styles through Vite when the corresponding panel opens.
module.exports = function rendererAssets (manifest) {
  const visited = new Set()
  const styles = new Set()
  const preloadChunks = []

  function visit (key) {
    if (visited.has(key)) return
    visited.add(key)
    const chunk = manifest[key]
    if (!chunk) throw new Error(`Missing renderer chunk in Vite manifest: ${key}`)
    preloadChunks.push(chunk.file)
    for (const dependency of chunk.imports || []) visit(dependency)
    for (const file of chunk.css || []) styles.add(file)
  }

  visit('src/client/entry/basic.js')
  visit('src/client/entry/electerm.jsx')
  return { preloadChunks, styles: [...styles] }
}
