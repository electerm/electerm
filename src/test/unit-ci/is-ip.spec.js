const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../client/common/is-ip.ts')

describe('isValidIP', () => {
  test('accepts valid IPv4 addresses', async () => {
    const { isValidIP } = await load()
    const cases = [
      '192.168.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '0.0.0.0',
      '255.255.255.255'
    ]
    for (const ip of cases) {
      assert.equal(isValidIP(ip), true, ip)
    }
  })

  test('accepts valid IPv6 addresses including compressed and IPv4-mapped forms', async () => {
    const { isValidIP } = await load()
    const cases = [
      '2001:db8:85a3::8a2e:370:7334',
      '::1',
      'fe80::1',
      '::ffff:192.0.2.1',
      '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
      '2001:db8:85a3:0:0:8a2e:370:7334',
      '::',
      '2001:db8::',
      '::ffff',
      '1:2:3:4:5:6:7::',
      '::2:3:4:5:6:7:8',
      '64:ff9b::192.0.2.33',
      '0:0:0:0:0:ffff:192.0.2.1',
      '1:2:3:4:5::192.0.2.1',
      '1:2:3:4:5:6:192.0.2.1',
      '::192.0.2.1',
      '2001:DB8::ABCD'
    ]
    for (const ip of cases) {
      assert.equal(isValidIP(ip), true, ip)
    }
  })

  test('rejects invalid IPv4 and non-IP inputs', async () => {
    const { isValidIP } = await load()
    const cases = [
      '192.168.0.256',
      'not-an-ip-address',
      '',
      ' ',
      'example.com',
      ' 192.168.0.1',
      '::1 '
    ]
    for (const ip of cases) {
      assert.equal(isValidIP(ip), false, JSON.stringify(ip))
    }
  })

  test('rejects invalid IPv6 addresses', async () => {
    const { isValidIP } = await load()
    const cases = [
      '1::2::3',
      ':::',
      '1:2:3:4:5:6:7:8:9',
      '1:2:3:4:5:6:7',
      '1:2:3:4:5:6:7::8',
      '1:2:3:4:5:6:7:8::',
      '2001:db8:85a3:0:0:8a2e:370g:7334',
      '2001:db8::12345',
      ':1:2:3:4:5:6:7',
      '1:2:3:4:5:6:7:',
      '1::2:',
      ':1::2',
      '::ffff:256.0.0.1',
      '::ffff:192.0.2',
      '::ffff:01.02.03.04',
      '1:2:3:4:5:6:7:192.0.2.1',
      '1:2:3:4:5:6::192.0.2.1',
      '192.0.2.1::',
      '1:2:3:4:192.0.2.1:5',
      '[::1]'
    ]
    for (const ip of cases) {
      assert.equal(isValidIP(ip), false, ip)
    }
  })
})
