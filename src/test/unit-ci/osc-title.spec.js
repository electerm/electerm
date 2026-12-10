const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let oscTitlePrefix

before(async () => {
  const mod = await import('../../client/common/osc-title.js')
  oscTitlePrefix = mod.oscTitlePrefix
})

const placeholder = 'new terminal'
const tab = (extra = {}) => ({
  id: 't1',
  oscTitle: 'working demo',
  ...extra
})

describe('oscTitlePrefix', () => {
  test('local tab without a title shows the osc title by default', () => {
    assert.equal(oscTitlePrefix(tab(), false, placeholder), 'working demo - ')
    assert.equal(oscTitlePrefix(tab({ type: 'local' }), false, placeholder), 'working demo - ')
  })

  test('the auto new-terminal placeholder counts as no title', () => {
    assert.equal(
      oscTitlePrefix(tab({ title: placeholder }), false, placeholder),
      'working demo - '
    )
  })

  test('local tab with a user-set title needs the setting', () => {
    assert.equal(oscTitlePrefix(tab({ title: 'my box' }), false, placeholder), '')
    assert.equal(oscTitlePrefix(tab({ title: 'my box' }), true, placeholder), 'working demo - ')
  })

  test('remote sessions need the setting even without a title', () => {
    const ssh = tab({ type: 'ssh', host: 'example.com' })
    assert.equal(oscTitlePrefix(ssh, false, placeholder), '')
    assert.equal(oscTitlePrefix(ssh, true, placeholder), 'working demo - ')
    const telnet = tab({ type: 'telnet', host: 'example.com', title: placeholder })
    assert.equal(oscTitlePrefix(telnet, false, placeholder), '')
  })

  test('no osc title means no prefix', () => {
    assert.equal(oscTitlePrefix(tab({ oscTitle: '' }), false, placeholder), '')
    assert.equal(oscTitlePrefix(tab({ oscTitle: undefined }), true, placeholder), '')
    const noOsc = tab()
    delete noOsc.oscTitle
    assert.equal(oscTitlePrefix(noOsc, false, placeholder), '')
  })

  test('a host makes the tab non-local even with type local', () => {
    assert.equal(
      oscTitlePrefix(tab({ type: 'local', host: 'example.com' }), false, placeholder),
      ''
    )
  })
})
