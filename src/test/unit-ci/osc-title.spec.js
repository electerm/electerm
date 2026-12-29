const { before, describe, test } = require('node:test')
const assert = require('node:assert/strict')

let getOscTitle

before(async () => {
  const mod = await import('../../client/common/osc-title.js')
  getOscTitle = mod.getOscTitle
})

const tab = (extra = {}) => ({
  id: 't1',
  oscTitle: 'working demo',
  ...extra
})

describe('getOscTitle', () => {
  test('local tab without a title shows the osc title by default', () => {
    assert.equal(getOscTitle(tab(), false), 'working demo')
    assert.equal(getOscTitle(tab({ type: 'local' }), false), 'working demo')
  })

  test('the auto-generated placeholder counts as no title in any language', () => {
    assert.equal(getOscTitle(tab({ title: 'new terminal', autoTitle: true }), false), 'working demo')
    assert.equal(getOscTitle(tab({ title: '新连接', autoTitle: true }), false), 'working demo')
  })

  test('local tab with a user-set title needs the setting', () => {
    assert.equal(getOscTitle(tab({ title: 'my box' }), false), '')
    assert.equal(getOscTitle(tab({ title: 'my box' }), true), 'working demo')
  })

  test('remote sessions need the setting even without a title', () => {
    const ssh = tab({ type: 'ssh', host: 'example.com' })
    assert.equal(getOscTitle(ssh, false), '')
    assert.equal(getOscTitle(ssh, true), 'working demo')
    const telnet = tab({ type: 'telnet', host: 'example.com', autoTitle: true })
    assert.equal(getOscTitle(telnet, false), '')
  })

  test('no osc title means no status', () => {
    assert.equal(getOscTitle(tab({ oscTitle: '' }), false), '')
    assert.equal(getOscTitle(tab({ oscTitle: undefined }), true), '')
    const noOsc = tab()
    delete noOsc.oscTitle
    assert.equal(getOscTitle(noOsc, false), '')
  })

  test('hide IP suppresses program-controlled titles on local and remote sessions', () => {
    assert.equal(getOscTitle(tab(), false, true), '')
    assert.equal(getOscTitle(tab({ type: 'ssh', host: 'example.com' }), true, true), '')
  })

  test('a host makes the tab non-local even with type local', () => {
    assert.equal(getOscTitle(tab({ type: 'local', host: 'example.com' }), false), '')
  })
})
