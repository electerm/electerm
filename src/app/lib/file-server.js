const express = require('express')
const path = require('path')

module.exports = (app, assetsPath = path.resolve(__dirname, '../assets')) => {
  // Handle _temp_*.css files - return empty CSS to prevent MIME type errors
  app.use((req, res, next) => {
    if (req.url.startsWith('/css/_temp_') && req.url.endsWith('.css')) {
      res.set('Cache-Control', 'no-store').type('css').send('')
      return
    }
    next()
  })

  app.use(express.static(assetsPath, {
    setHeaders (res, file) {
      // Vite fingerprints chunks and emitted assets. Entry scripts, HTML and
      // stylesheets can have different contents in two builds of one version.
      const relative = path.relative(assetsPath, file).split(path.sep).join('/')
      const hashed = /^(?:chunk|assets)\/[^/]+-[\w-]{8}\.\w+$/.test(relative)
      res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-store')
    }
  }))
}
