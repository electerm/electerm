const { test } = require('node:test')
const assert = require('node:assert/strict')
const paging = import('../../client/components/sftp/remote-pages.ts')

const page = (name, cursor = null) => ({ items: [{ name, type: '-' }], cursor })

async function listing (...responses) {
  const { createRemotePages } = await paging
  const calls = []
  const shown = []
  const errors = []
  const retries = []
  const pane = {
    state: { remotePath: '/', remoteCursor: 'start', selectedFiles: new Set(), remoteKeyword: '' },
    sftp: {
      async listPage (path, cursor, bulk) {
        calls.push([path, cursor, bulk])
        const response = responses.shift()
        if (response instanceof Error) throw response
        return response
      }
    },
    setState (update, done) {
      const previous = pane.state
      pane.state = { ...previous, ...update }
      pages.viewChanged(previous)
      done?.()
    },
    showRemotePage (page) { shown.push(page) },
    retryRemote () { retries.push(pane.state.remotePageError) }
  }
  const pages = createRemotePages(pane, error => errors.push(error))
  return { pages, pane, calls, shown, errors, retries }
}

test('select all upgrades the existing scroll read and publishes one complete page', async () => {
  const { pages, pane, calls, shown } = await listing(page('first', 'more'), page('last'))
  const reading = pages.load()
  const select = new Set()
  pages.load({ select })
  pane.setState({ selectedFiles: select })
  assert.equal(pages.selecting(), true)
  await reading
  assert.deepEqual(calls, [['/', 'start', false], ['/', 'more', true]])
  assert.equal(shown.length, 1)
  assert.deepEqual(shown[0].added.map(file => file.name), ['first', 'last'])
  assert.equal(shown[0].task.select, select)
  assert.equal(shown[0].serverOrder, false)
})

test('editing then clearing a filter cancels select all before the next request', async () => {
  const { pages, pane, calls, shown } = await listing(page('first', 'more'))
  const reading = pages.load({ select: pane.state.selectedFiles })
  pane.setState({ remoteKeyword: 'match' })
  pane.setState({ remoteKeyword: '' })
  await reading
  assert.deepEqual(calls, [['/', 'start', true]])
  assert.equal(shown[0].task.select, undefined)
  assert.equal(shown[0].cursor, 'more')
  assert.equal(shown[0].serverOrder, true)
})

test('scroll buffers hidden rows and stops at the first visible page', async () => {
  const { pages, calls, shown } = await listing(page('.hidden', 'next'), page('visible', 'more'))
  await pages.load()
  assert.deepEqual(calls, [['/', 'start', false], ['/', 'next', false]])
  assert.equal(shown.length, 1)
  assert.deepEqual(shown[0].added.map(file => file.name), ['.hidden', 'visible'])
  assert.equal(shown[0].cursor, 'more')
})

test('restoration reads through the missing name only while the same selection owns it', async () => {
  for (const changed of [false, true]) {
    const { pages, pane, shown } = await listing(page('first', 'next'), page('target', 'more'))
    const restore = new Set(['target'])
    const reading = pages.load({ restore, selection: pane.state.selectedFiles })
    if (changed) pane.setState({ selectedFiles: new Set() })
    await reading
    assert.equal(shown[0].cursor, changed ? 'next' : 'more')
    assert.equal(restore.has('target'), changed)
  }
})

test('keyboard wrap reads to EOF without reordering the directory', async () => {
  const { pages, pane, calls, shown } = await listing(page('z', 'next'), page('a'))
  const move = { selection: pane.state.selectedFiles, step: -1 }
  await pages.load({ move })
  assert.deepEqual(calls, [['/', 'start', true], ['/', 'next', true]])
  assert.equal(shown[0].serverOrder, true)
  assert.equal(shown[0].task.move, move)
})

test('a refresh can replace a read before its rows, restart or failure arrive', async () => {
  for (const stale of [page('old'), { restart: true }, new Error('stale')]) {
    const { pages, pane, shown, errors, retries } = await listing(stale, page('new'))
    const first = pages.load({ select: pane.state.selectedFiles })
    const resume = pages.replace({ sameDirectory: true, navigate: false })
    assert.equal(resume.select, true)
    pane.setState({ remoteCursor: 'new' })
    await Promise.all([first, pages.load()])
    assert.equal(shown.length, 1)
    assert.equal(shown[0].added[0].name, 'new')
    assert.deepEqual(errors, [])
    assert.deepEqual(retries, [])
  }
})

test('a retry uses the latest selection action, retaining expand after a filter edit', async () => {
  const failure = new Error('read failed')
  const { pages, pane, errors } = await listing(failure)
  await pages.load({ select: pane.state.selectedFiles, expand: true })
  assert.deepEqual(errors, [failure])
  const retry = pane.state.remotePageError
  assert.equal(retry.select, pane.state.selectedFiles)
  pane.setState({ remoteShowHiddenFile: true })
  const resume = pages.replace({ sameDirectory: true, navigate: false, retry })
  assert.equal(resume.select, false)
  assert.equal(resume.expand, true)
})

test('a reclaimed cursor retries its pending move unless navigation has started', async () => {
  for (const remoteLoading of [true, false]) {
    const { pages, pane, retries } = await listing({ restart: true })
    const move = { selection: pane.state.selectedFiles, step: 1 }
    pane.pendingMove = move
    pane.setState({ remoteLoading })
    await pages.load({ move })
    assert.equal(pane.pendingMove, null)
    assert.equal(pane.state.remoteReading, false)
    assert.equal(pane.state.remotePageError.move, move)
    assert.deepEqual(retries, remoteLoading ? [] : [pane.state.remotePageError])
  }
})
