const path = require('path')
const fs = require('fs')
const tar = require('./tar-stream')
const axios = require('axios')
const { pipeline } = require('stream/promises')

const DEFAULT_NPM_REGISTRY = 'https://registry.npmjs.org'
const DEFAULT_NPM_TIMEOUT_MS = 30000

// Read on every call rather than at module load, so a test can point the
// registry at a local server after this module has been required.
const npmRegistry = () =>
  (process.env.NPM_REGISTRY || DEFAULT_NPM_REGISTRY).replace(/\/$/, '')

// Without a timeout a stalled registry leaves every caller of downloadPackage
// (customRequire) waiting forever. NPM_TIMEOUT_MS lets tests shorten it.
const npmTimeoutMs = () => {
  const ms = Number(process.env.NPM_TIMEOUT_MS)
  return Number.isFinite(ms) && ms > 0 ? ms : DEFAULT_NPM_TIMEOUT_MS
}

async function fetchManifest (packageName) {
  const encoded = packageName.replace('/', '%2f')
  try {
    const { data } = await axios.get(`${npmRegistry()}/${encoded}/latest`, {
      timeout: npmTimeoutMs()
    })
    return data
  } catch (err) {
    throw new Error(`Failed to fetch ${packageName} manifest: ${err.message}`, { cause: err })
  }
}

async function extractTarball (tarballUrl, destDir) {
  const { data: stream } = await axios.get(tarballUrl, {
    responseType: 'stream',
    timeout: npmTimeoutMs()
  })
  fs.mkdirSync(destDir, { recursive: true })
  try {
    await pipeline(
      stream,
      require('zlib').createGunzip(),
      tar.x({ cwd: destDir, strip: 1 })
    )
  } catch (err) {
    // downloadPackage treats an existing package directory as installed, so a
    // half-extracted one would keep customRequire broken until it is removed
    // by hand.
    fs.rmSync(destDir, { recursive: true, force: true })
    throw new Error(`Failed to download ${tarballUrl}: ${err.message}`, { cause: err })
  }
}

async function installPackage (packageName, targetFolder, visited = new Set()) {
  const cacheKey = `${packageName}@${npmRegistry()}`
  if (visited.has(cacheKey)) {
    return
  }
  visited.add(cacheKey)

  const packageDir = path.join(targetFolder, 'node_modules', packageName)
  if (fs.existsSync(packageDir)) {
    return
  }

  const manifest = await fetchManifest(packageName)
  const tarballUrl = manifest.dist && manifest.dist.tarball
  if (!tarballUrl) {
    throw new Error(`No tarball URL found for ${packageName}`)
  }

  await extractTarball(tarballUrl, packageDir)

  const deps = {
    ...manifest.dependencies,
    ...manifest.optionalDependencies
  }

  for (const [depName] of Object.entries(deps || {})) {
    await installPackage(depName, targetFolder, visited)
  }
}

exports.downloadPackage = async (packageName, targetFolder) => {
  const npmPath = path.join(targetFolder, 'node_modules', packageName)
  if (fs.existsSync(npmPath)) {
    return npmPath
  }

  await installPackage(packageName, targetFolder)

  return npmPath
}
