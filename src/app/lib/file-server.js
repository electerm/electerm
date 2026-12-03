const express = require('express')
const path = require('path')

module.exports = (app, assetsPath = path.resolve(__dirname, '../assets')) => {
  const router = express.Router()

  // Handle _temp_*.css files - return empty CSS to prevent MIME type errors
  router.use((req, res, next) => {
    if (req.url.startsWith('/css/_temp_') && req.url.endsWith('.css')) {
      res.set('Cache-Control', 'no-store').type('css').send('')
      return
    }
    next()
  })

  router.use(express.static(assetsPath, {
    setHeaders (res, file) {
      // Vite fingerprints chunks and emitted assets. Entry scripts, HTML and
      // stylesheets can have different contents in two builds of one version.
      const relative = path.relative(assetsPath, file).split(path.sep).join('/')
      const hashed = /^(?:chunk|assets)\/[^/]+-[\w-]{8}\.\w+$/.test(relative)
      res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-store')
    }
  }))

  // Older installs cached the root entry URLs for a year. Start the packaged
  // UI under a fresh path, keeping root asset URLs available to existing callers.
  app.use('/ui', router)
  app.use(router)
}
