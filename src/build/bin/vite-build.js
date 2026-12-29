#!/usr/bin/env node
const { execSync } = require('node:child_process')
const { resolve } = require('node:path')

execSync('npm run build', { cwd: resolve(__dirname, '../vite'), stdio: 'inherit' })
