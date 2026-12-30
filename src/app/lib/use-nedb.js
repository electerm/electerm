// Official Linux ARM64 packages used NeDB through 7.x. Keep their data
// format independent of the bundled Node version and the kernel page size.
// Match the package marker, since third-party ARM64 builds can use SQLite.
const installSrc = require('./install-src')

module.exports = parseInt(process.versions.node, 10) < 22 ||
  /^linux-(?:arm64|aarch64)(?:-legacy)?\./.test(installSrc)
