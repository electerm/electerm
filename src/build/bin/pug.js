// build html
/**
 * build common files with react module in it
 */
const fs = require('fs')
const pug = require('pug')
const { resolve, dirname } = require('path')
const pack = require('../../../package.json')
const rendererAssets = require('./renderer-assets')

const entryPug = resolve(
  __dirname,
  '../../../src/client/views/index.pug'
)
const targetFilePath = resolve(
  __dirname,
  '../../../work/app/assets/index.html'
)
const pugContent = fs.readFileSync(entryPug, 'utf-8')
const defaultAIPreset = {
  baseURLAI: 'https://ai.electerm.org/api/ai',
  apiPathAI: '/chat/completions',
  requiresApiKey: true,
  modelAI: 'free',
  authHeaderNameAI: 'Authorization: Bearer',
  id: 'ai.electerm.org',
  nameAI: 'ai.electerm.org',
  siteUrl: 'https://ai.electerm.org?utm=electerm'
}

// const AIDisclamer = 'AI-generated terminal commands can be inaccurate or unsafe, be careful'

const data = {
  version: pack.version,
  siteName: pack.name,
  isDev: false,
  defaultAIPreset
}

const manifest = resolve(dirname(targetFilePath), '.vite/manifest.json')
const htmlContent = pug.render(pugContent, {
  filename: entryPug,
  ...data,
  ...rendererAssets(JSON.parse(fs.readFileSync(manifest, 'utf8'))),
  _global: data
})
fs.writeFileSync(targetFilePath, htmlContent, 'utf8')
