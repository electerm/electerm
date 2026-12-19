const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

describe('terminal OSC color query helpers', () => {
  test('builds OSC color responses from theme hex colors', async () => {
    const { buildOscColorResponse } = await import('../../../src/client/components/terminal/terminal-color-query.mjs')

    assert.strictEqual(
      buildOscColorResponse(11, '#20111b'),
      '\x1b]11;rgb:20/11/1b\x1b\\'
    )
  })

  test('falls back when a transparent theme color cannot describe the visible background', async () => {
    const { buildOscColorResponse } = await import('../../../src/client/components/terminal/terminal-color-query.mjs')

    assert.strictEqual(
      buildOscColorResponse(11, 'rgba(0, 0, 0, 0)', '#121214'),
      '\x1b]11;rgb:12/12/14\x1b\\'
    )
  })

  test('only handles query payloads when registering xterm OSC handlers', async () => {
    const { handleTerminalColorQuery } = await import('../../../src/client/components/terminal/terminal-color-query.mjs')
    const sent = []
    const terminal = {
      input: (data, wasUserInput) => sent.push({ data, wasUserInput })
    }

    assert.equal(handleTerminalColorQuery(terminal, 11, '#20111b', null, '#20111b'), false)
    assert.deepEqual(sent, [])

    assert.equal(handleTerminalColorQuery(terminal, 11, '#20111b', null, '?'), true)
    assert.deepEqual(sent, [
      {
        data: '\x1b]11;rgb:20/11/1b\x1b\\',
        wasUserInput: false
      }
    ])
  })

  test('OSC 10 only reads the UI fallback for a query with an unusable foreground', async () => {
    const { handleTerminalColorQuery } = await import('../../client/components/terminal/terminal-color-query.mjs')
    const replies = []
    const term = { input: value => replies.push(value) }
    let reads = 0
    const fallback = () => {
      reads++
      return '#abcdef'
    }
    assert.equal(handleTerminalColorQuery(term, 10, undefined, fallback, '#123456'), false)
    assert.equal(handleTerminalColorQuery(term, 10, '#123456', fallback, '?'), true)
    assert.equal(reads, 0)
    assert.equal(handleTerminalColorQuery(term, 10, 'transparent', fallback, '?'), true)
    assert.equal(reads, 1)
    assert.deepEqual(replies, ['\x1b]10;rgb:12/34/56\x1b\\', '\x1b]10;rgb:ab/cd/ef\x1b\\'])
  })

  test('keeps xterm transparent except when webgl needs an opaque clear background', async () => {
    const { createRendererThemeConfig } = await import('../../../src/client/components/terminal/terminal-color-query.mjs')
    const themeConfig = {
      foreground: '#bbbbbb',
      background: '#121214'
    }

    // The DOM renderer (including the post-fallback one) is always
    // transparent: even when the user configured webGL, electerm's own CSS
    // background has to show through whenever webGL is not what is running.
    assert.deepEqual(
      createRendererThemeConfig(themeConfig, 'dom'),
      {
        foreground: '#bbbbbb',
        background: 'rgba(0,0,0,0)'
      }
    )

    assert.deepEqual(
      createRendererThemeConfig(themeConfig, 'canvas'),
      {
        foreground: '#bbbbbb',
        background: 'rgba(0,0,0,0)'
      }
    )

    assert.deepEqual(
      createRendererThemeConfig(themeConfig, 'webGL'),
      {
        foreground: '#bbbbbb',
        background: '#121214'
      }
    )
  })

  test('theme follows the renderer that is actually active, not the config', async () => {
    const { resolveRendererThemeType } = await import('../../../src/client/components/terminal/terminal-color-query.mjs')
    const rendererTypes = { webGL: 'webGL', dom: 'dom' }

    // After a breaker fallback / failed activation the terminal is still
    // configured for webGL but holds no addon: it has to resolve to dom.
    assert.equal(resolveRendererThemeType(true, rendererTypes), 'webGL')
    assert.equal(resolveRendererThemeType(false, rendererTypes), 'dom')
    // Holding no addon at all (undefined / null included) always means DOM.
    assert.equal(resolveRendererThemeType(undefined, rendererTypes), 'dom')
    assert.equal(resolveRendererThemeType(null, rendererTypes), 'dom')
  })

  test('blends a translucent selection over the real visible background', async () => {
    const { blendSelectionOverBackground } = await import('../../../src/client/components/terminal/terminal-color-query.mjs')

    // white rgba(255,255,255,0.3) over #20111b -> light semi-transparent highlight
    assert.equal(
      blendSelectionOverBackground('#20111b', 'rgba(255, 255, 255, 0.3)')?.css,
      '#63585f4d'
    )

    // an opaque selection stays fully opaque — never xterm's forced 0.3 alpha
    assert.equal(
      blendSelectionOverBackground('#20111b', '#575256')?.css,
      '#575256ff'
    )
    assert.equal(
      blendSelectionOverBackground('#20111b', '#575256')?.rgba & 0xff,
      0xff
    )

    // invalid background / unparseable or fully transparent selection yield null
    assert.equal(blendSelectionOverBackground('nope', 'rgba(255,255,255,0.3)'), null)
    assert.equal(blendSelectionOverBackground('#20111b', 'nope'), null)
    assert.equal(blendSelectionOverBackground('#20111b', 'rgba(255, 255, 255, 0)'), null)
  })
})
