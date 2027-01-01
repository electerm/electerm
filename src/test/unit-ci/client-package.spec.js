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
  assert.equal(fs.readdirSync(staged, { recursive: true }).some(f => /\.tsx?$/.test(f)), false)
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

test('staging rejects a JS import that still needs a TypeScript loader', async t => {
  const root = tempRoot(t)
  const source = path.join(root, 'source')
  fs.mkdirSync(source)
  fs.writeFileSync(path.join(source, 'entry.js'), "export { text } from './text.ts'")
  fs.writeFileSync(path.join(source, 'text.ts'), "export const text: string = 'ok'")
  await assert.rejects(stageClientPackage(source, path.join(root, 'client')), /text\.ts/)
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
