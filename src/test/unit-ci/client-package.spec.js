const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const checkClientPackage = require('../../build/bin/check-client-package')
const stageClientPackage = require('../../build/bin/stage-client-package')

function tempRoot (t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'electerm-react-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

test('electerm-react client modules build within the published source tree', async () => {
  await checkClientPackage(path.resolve(__dirname, '../../client'))
})

test('electerm-react keeps the original public JS paths and exports', async t => {
  const staged = path.join(tempRoot(t), 'client')
  await stageClientPackage(path.resolve(__dirname, '../../client'), staged)
  assert.equal(fs.readdirSync(staged, { recursive: true }).some(f => /\.(?:mts|tsx?)$/.test(f)), false)
  const colors = await import(pathToFileURL(path.join(staged, 'common/ui-theme-color.mjs')))
  assert.equal(colors.darker('#121214', 0.3), '#0d0d0e')
  const parser = await import(pathToFileURL(path.join(staged, 'common/parse-widget-log.js')))
  assert.equal(parser.default, parser.parseWidgetLog)
  assert.deepEqual(parser.default(''), { logs: [], events: [] })
  const { tabsInDisplayOrder } = await import(pathToFileURL(path.join(staged, 'common/tab-order.js')))
  const tabs = [{ id: 'a' }, { id: 'b', isPinned: true }]
  assert.deepEqual(tabsInDisplayOrder(tabs, false), [tabs[1], tabs[0]])
})

test('staging keeps JSX and lazy imports while rewriting explicit TS extensions', async t => {
  const root = tempRoot(t)
  const source = path.join(root, 'source')
  const staged = path.join(root, 'client')
  fs.mkdirSync(source)
  fs.writeFileSync(path.join(source, 'entry.ts'), "export const panel = () => import('./panel.tsx')")
  fs.writeFileSync(path.join(source, 'panel.tsx'), "import { text } from './text.ts'; export default () => <div>{text}</div>")
  fs.writeFileSync(path.join(source, 'text.ts'), "export const text: string = 'ok'")
  fs.writeFileSync(path.join(source, 'types.d.ts'), 'declare const value: unknown')
  await stageClientPackage(source, staged)
  assert.deepEqual(fs.readdirSync(staged).sort(), ['entry.js', 'panel.jsx', 'text.js'])
  assert.match(fs.readFileSync(path.join(staged, 'entry.js'), 'utf8'), /import\(['"]\.\/panel\.jsx['"]\)/)
  assert.match(fs.readFileSync(path.join(staged, 'panel.jsx'), 'utf8'), /<div>\{text\}<\/div>/)
  assert.match(fs.readFileSync(path.join(source, 'text.ts'), 'utf8'), /text: string/)
})

test('staging rewrites JS imports of TypeScript without changing asset names or eager loading JSX', async t => {
  const root = tempRoot(t)
  const source = path.join(root, 'source')
  const staged = path.join(root, 'client')
  fs.mkdirSync(source)
  const entry = `export { text } from './text.ts'
export { suffix } from './suffix.mts'
export const filename = './text.ts'
export const lazy = () => import('./view.tsx')`
  fs.writeFileSync(path.join(source, 'entry.js'), entry)
  fs.writeFileSync(path.join(source, 'suffix.mts'), "export const suffix: string = '!'")
  fs.writeFileSync(path.join(source, 'text.ts'), "export const text: string = 'ok'")
  fs.writeFileSync(path.join(source, 'view.tsx'), 'export default () => <span />')
  fs.writeFileSync(path.join(source, 'panel.jsx'), "import { text } from './text.ts'; export default () => <p>{text}</p>")
  await stageClientPackage(source, staged)
  const module = await import(pathToFileURL(path.join(staged, 'entry.js')))
  assert.equal(module.text, 'ok')
  assert.equal(module.suffix, '!')
  assert.equal(module.filename, './text.ts')
  assert.match(fs.readFileSync(path.join(staged, 'entry.js'), 'utf8'), /import\(['"]\.\/view\.jsx['"]\)/)
  assert.match(fs.readFileSync(path.join(staged, 'panel.jsx'), 'utf8'), /from ['"]\.\/text\.js['"]/)
  assert.equal(fs.readFileSync(path.join(source, 'entry.js'), 'utf8'), entry)
})

test('staging still rejects an unresolved import and a JS/TS output collision', async t => {
  const root = tempRoot(t)
  const source = path.join(root, 'source')
  fs.mkdirSync(source)
  fs.writeFileSync(path.join(source, 'entry.js'), "export { text } from './missing.ts'")
  await assert.rejects(stageClientPackage(source, path.join(root, 'client')), /missing\.js/)
  fs.writeFileSync(path.join(source, 'entry.ts'), 'export const text = 1')
  await assert.rejects(stageClientPackage(source, path.join(root, 'collision')), { code: 'EEXIST' })
})

test('electerm-react rejects imports from sibling server sources even when present', async t => {
  const root = tempRoot(t)
  const client = path.join(root, 'client')
  fs.mkdirSync(client)
  fs.mkdirSync(path.join(root, 'app'))
  fs.writeFileSync(path.join(root, 'app', 'helper.js'), 'export default 1')
  fs.writeFileSync(path.join(client, 'entry.tsx'), "export { default } from '../app/helper.js'")
  await assert.rejects(checkClientPackage(client), /imports outside the published client directory/)
})
