const { test, describe } = require('node:test')
const assert = require('node:assert/strict')

const {
  createApprovedNames,
  consumeApprovedName
} = require('../../../src/app/common/approved-file-names')

describe('approved file names', () => {
  test('no list means no restriction', () => {
    assert.equal(createApprovedNames(undefined), null)
    assert.equal(createApprovedNames(null), null)
    assert.equal(consumeApprovedName(null, '.zshenv'), true)
  })

  test('matches the sanitized wire name', () => {
    const allowed = createApprovedNames(['report.txt'])
    assert.equal(consumeApprovedName(allowed, 'report.txt'), true)
    assert.equal(consumeApprovedName(allowed, '.zshenv'), false)
    // Sanitized spellings of the approved name match the same slot.
    const tricky = createApprovedNames(['a:b'])
    assert.equal(consumeApprovedName(tricky, 'a_b'), true)
  })

  test('each approved name can only be used once', () => {
    const allowed = createApprovedNames(['report.txt', 'report.txt'])
    assert.equal(consumeApprovedName(allowed, 'report.txt'), true)
    assert.equal(consumeApprovedName(allowed, 'report.txt'), true)
    assert.equal(consumeApprovedName(allowed, 'report.txt'), false)
    // A name that was never approved cannot borrow a slot.
    assert.equal(consumeApprovedName(allowed, 'other.txt'), false)
  })
})
