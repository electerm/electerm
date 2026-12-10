const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let oscTitlePrefix

before(async () => {
  const mod = await import('../../client/common/osc-title.js')
  oscTitlePrefix = mod.oscTitlePrefix
})

const tab = (extra = {}) => ({
  id: 't1',
  oscTitle: 'working demo',
  ...extra
})

describe('oscTitlePrefix', () => {
  test('local tab without a title shows the osc title by default', () => {
    assert.equal(oscTitlePrefix(tab(), false), 'working demo - ')
    assert.equal(oscTitlePrefix(tab({ type: 'local' }), false), 'working demo - ')
  })

  test('the auto-generated placeholder counts as no title in any language', () => {
    assert.equal(oscTitlePrefix(tab({ title: 'new terminal', autoTitle: true }), false), 'working demo - ')
    assert.equal(oscTitlePrefix(tab({ title: '新连接', autoTitle: true }), false), 'working demo - ')
  })

  test('local tab with a user-set title needs the setting', () => {
    assert.equal(oscTitlePrefix(tab({ title: 'my box' }), false), '')
    assert.equal(oscTitlePrefix(tab({ title: 'my box' }), true), 'working demo - ')
  })

  test('remote sessions need the setting even without a title', () => {
    const ssh = tab({ type: 'ssh', host: 'example.com' })
    assert.equal(oscTitlePrefix(ssh, false), '')
    assert.equal(oscTitlePrefix(ssh, true), 'working demo - ')
    const telnet = tab({ type: 'telnet', host: 'example.com', autoTitle: true })
    assert.equal(oscTitlePrefix(telnet, false), '')
  })

  test('no osc title means no prefix', () => {
    assert.equal(oscTitlePrefix(tab({ oscTitle: '' }), false), '')
    assert.equal(oscTitlePrefix(tab({ oscTitle: undefined }), true), '')
    const noOsc = tab()
    delete noOsc.oscTitle
    assert.equal(oscTitlePrefix(noOsc, false), '')
  })

  test('a host makes the tab non-local even with type local', () => {
    assert.equal(oscTitlePrefix(tab({ type: 'local', host: 'example.com' }), false), '')
  })
})
