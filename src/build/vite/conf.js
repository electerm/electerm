import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cwd, version } from './common.js'
import { resolve } from 'path'
import def from './def.js'

function buildInput () {
  return {
    electerm: resolve(cwd, '../../../src/client/entry/electerm.tsx'),
    basic: resolve(cwd, '../../../src/client/entry/basic.ts'),
    worker: resolve(cwd, '../../../src/client/entry/worker.ts')
  }
}

// Custom plugin to replace window.et.isWebApp with false
function replaceWebAppPlugin () {
  return {
    name: 'replace-webapp',
    renderChunk (code, chunk) {
      // Replace window.et.isWebApp with false in the bundled code
      const newCode = code.replace(/window\.et\.isWebApp/g, 'false')
      if (newCode !== code) {
        return {
          code: newCode,
          map: null
        }
      }
      return null
    }
  }
}

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react({ include: /\.(mdx|js|jsx|ts|tsx|mjs)$/ }),
    replaceWebAppPlugin()
  ],
  resolve: {
    alias: {
      'ironrdp-wasm': resolve(cwd, '../../../node_modules/ironrdp-wasm/pkg/rdp_client.js'),
      // @xterm/addon-ligatures bundles lru-cache@11, which calls
      // channel()/tracingChannel() from node:diagnostics_channel at import time.
      // In the renderer (browser) context Vite stubs Node builtins and the call
      // throws. lru-cache only uses it for optional metrics, so a no-op stub is
      // safe. Covers both bare `diagnostics_channel` and the `node:` prefix.
      'node:diagnostics_channel': resolve(cwd, './diagnostics-channel-stub.js'),
      diagnostics_channel: resolve(cwd, './diagnostics-channel-stub.js')
    }
  },
  optimizeDeps: {
    exclude: ['ironrdp-wasm']
  },
  define: def,
  publicDir: false,
  legacy: {
    inconsistentCjsInterop: true
  },
  root: resolve(cwd, '../../..'),
  build: {
    target: 'esnext',
    cssCodeSplit: true,
    manifest: '.vite/manifest.json',
    emptyOutDir: false,
    outDir: resolve(cwd, '../../../work/app/assets'),
    rollupOptions: {
      input: buildInput(),
      output: {
        format: 'esm',
        codeSplitting: {
          minSize: 150000,
          groups: [
            {
              // basic.js installs window.pre before UI dependencies execute.
              // Its table names must not drag in the shared React chunk.
              name: 'db-names',
              test: /client[\\/]common[\\/]db-names\.[jt]s$/,
              minSize: 0,
              priority: 21
            },
            {
              name: 'react-core',
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 20
            },
            {
              name: 'antd-icons',
              tags: ['$initial'],
              minSize: 0,
              test: /node_modules[\\/]@ant-design[\\/]icons[\\/]/,
              priority: 19
            },
            {
              name: 'vendor-utils',
              test: /node_modules[\\/](lodash-es|@electerm[\\/]manate|classnames|json-deep-copy|fast-deep-equal|filesize|dayjs|nanoid|uid|is-plain-object|copy-to-clipboard)[\\/]/,
              priority: 18
            },
            {
              // Coalesce dependencies shared with lazy panels without pulling
              // their private JS or styles into the initial request graph.
              name: 'shared',
              tags: ['$initial'],
              minShareCount: 2,
              minSize: 0
            }
          ]
        },
        entryFileNames: `js/[name]-${version}.js`,
        chunkFileNames: `chunk/[name]-${version}-[hash].js`,
        dir: resolve(cwd, '../../../work/app/assets'),
        assetFileNames: chunkInfo => {
          const { name } = chunkInfo
          if (/\.(png|jpe?g|gif|svg|webp|ico|bmp)$/i.test(name)) {
            return `images/${name}`
          } else {
            return 'assets/[name]-[hash][extname]'
          }
        }
      }
    }
  }
})
