const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { registerHooks } = require('node:module')
const { pathToFileURL } = require('node:url')

const ROOT = path.resolve(__dirname, '../../..')

async function loadAddBtnMenu () {
  const { transformWithOxc } = await import('vite')
  const addBtnMenuPath = path.join(ROOT, 'src/client/components/tabs/add-btn-menu.jsx')
  const bookmarkSelectPath = path.join(ROOT, 'src/client/components/sidebar/bookmark-select.jsx')

  const [addBtnMenuRes, bookmarkSelectRes] = await Promise.all([
    transformWithOxc(fs.readFileSync(addBtnMenuPath, 'utf8'), addBtnMenuPath, { lang: 'jsx' }),
    transformWithOxc(fs.readFileSync(bookmarkSelectPath, 'utf8'), bookmarkSelectPath, { lang: 'jsx' })
  ])

  const treeListStub = `
    export default function TreeList (props) {
      globalThis.__capturedTreeProps = props
      return null
    }
  `
  const stubs = new Map([
    ['antd', 'export const Tabs = () => null'],
    ['@ant-design/icons', 'export const CodeFilled = () => null; export const RightSquareFilled = () => null; export const RobotOutlined = () => null'],
    ['../sidebar/history', 'export default () => null'],
    ['../common/drag-handle', 'export default () => null'],
    ['./quick-connect', 'export default () => null'],
    ['../../common/ai-feature', 'export const isAIDisabled = () => true'],
    ['../../common/uid', 'export default () => "panel-1"'],
    ['../../common/widget-tab-events', 'export const registerWidgetPanel = () => () => {}'],
    ['manate/react', 'export const auto = fn => fn'],
    ['../tree-list/tree-list', treeListStub]
  ])

  const addBtnMenuUrl = pathToFileURL(addBtnMenuPath).href
  const bookmarkSelectUrl = pathToFileURL(bookmarkSelectPath).href

  const hook = registerHooks({
    resolve (specifier, context, nextResolve) {
      const parent = context.parentURL
      if (parent && (parent.startsWith(addBtnMenuUrl) || parent.startsWith(bookmarkSelectUrl))) {
        if (specifier === '../sidebar/bookmark-select') {
          return { url: bookmarkSelectUrl, shortCircuit: true }
        }
        if (stubs.has(specifier)) {
          return {
            url: 'data:text/javascript,' + encodeURIComponent(stubs.get(specifier)),
            shortCircuit: true
          }
        }
      }
      return nextResolve(specifier, context)
    },
    load (url, context, nextLoad) {
      if (url.startsWith(addBtnMenuUrl)) {
        return { format: 'module', source: addBtnMenuRes.code, shortCircuit: true }
      }
      if (url.startsWith(bookmarkSelectUrl)) {
        return { format: 'module', source: bookmarkSelectRes.code, shortCircuit: true }
      }
      return nextLoad(url, context)
    }
  })

  try {
    const mod = await import(addBtnMenuUrl + '?t=' + Date.now())
    return mod.default
  } finally {
    hook.deregister()
  }
}

async function runBookmarkOpenTest (t, { doubleClick }) {
  const opened = []
  let closedCount = 0
  const store = {
    onNewSsh: () => {},
    onNewSshAI: () => {},
    hasNodePty: true,
    pinned: true,
    isMobile: false,
    isTouchDevice: false,
    config: { doubleClickToOpenBookmark: doubleClick },
    bookmarks: [{ id: 'b1', title: 'Test Bookmark' }],
    bookmarksMap: new Map(),
    expandedKeys: [],
    leftSidePanelWidth: 300,
    listStyle: 'list',
    initLoadingData: false,
    bookmarkGroupTree: {},
    getBookmarkGroupsTotal: () => [],
    setOpenedSideBar: () => {},
    openBookmarks: (ids, panel) => opened.push({ ids, panel })
  }

  global.window = {
    store,
    translate: k => k,
    innerHeight: 800
  }
  t.after(() => {
    delete global.window
    delete globalThis.__capturedTreeProps
  })

  const AddBtnMenu = await loadAddBtnMenu()
  const React = await import('react')
  const { renderToStaticMarkup } = await import('react-dom/server')

  renderToStaticMarkup(
    React.createElement(AddBtnMenu, {
      menuRef: { current: null },
      menuPosition: 'right',
      menuTop: 40,
      menuLeft: 100,
      onMenuScroll: () => {},
      onClose: () => { closedCount++ },
      onTabAdd: () => {},
      batch: 0
    })
  )

  const treeProps = globalThis.__capturedTreeProps
  assert.ok(treeProps, 'BookmarksList should render TreeList')
  const activate = doubleClick ? treeProps.onDoubleClickItem : treeProps.onClickItem
  activate({ id: 'b1' })

  assert.equal(opened.length, 1)
  assert.deepEqual(opened[0].ids, ['b1'])
  assert.equal(opened[0].panel?.type, 'addTabMenu')
  assert.equal(closedCount, 1, 'onClose should be called when opening a bookmark')
}

test('AddBtnMenu closes on single-click bookmark open', t => runBookmarkOpenTest(t, { doubleClick: false }))

test('AddBtnMenu closes on double-click bookmark open', t => runBookmarkOpenTest(t, { doubleClick: true }))
