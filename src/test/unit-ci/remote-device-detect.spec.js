const { describe, test } = require('node:test')
const assert = require('node:assert/strict')

const load = () => import('../../client/components/terminal/remote-device-detect.js')

describe('network CLI screen classification', () => {
  test('recognizes common switch prompts and banners', async () => {
    const { isNetworkCliOutput } = await load()
    for (const output of [
      '<HUAWEI>',
      'Info: The max number of VTY users is 5\r\n<HUAWEI>',
      '[HUAWEI]',
      '[HUAWEI-GigabitEthernet0/0/1]',
      'Huawei Versatile Routing Platform Software\r\nVRP (R) software, Version 8.180',
      '<H3C>',
      '[H3C]',
      'H3C Comware Software, Version 7.1.070',
      'Switch(config)#',
      'Router(config-if)# ',
      'Cisco IOS Software, C2960 Software\r\nSwitch>',
      'Juniper Networks, Inc.\r\nuser@host>',
      '{master:0}\r\nuser@host>',
      "% Invalid input detected at '^' marker."
    ]) {
      assert.equal(isNetworkCliOutput(output), true, JSON.stringify(output))
    }
  })

  test('does not flag ordinary Linux, bash, zsh or fish prompts', async () => {
    const { isNetworkCliOutput } = await load()
    for (const output of [
      '',
      'Welcome to Ubuntu 24.04 LTS\r\nLast login: yesterday',
      'user@host:~$ ',
      'user@host:~/Downloads % ',
      '[root@host dir]# ',
      'root@host:~# ',
      'user@host ~> ',
      '❯ ',
      'PS C:\\Users\\test> ',
      'This host is a switch for lab testing\r\nuser@host:~$ ',
      'ok: [switch] changed=true'
    ]) {
      assert.equal(isNetworkCliOutput(output), false, JSON.stringify(output))
    }
  })

  test('strips ANSI colors before matching and tolerates CR line endings', async () => {
    const { isNetworkCliOutput } = await load()
    assert.equal(isNetworkCliOutput('\x1b[31m<HUAWEI>\x1b[0m\r\n'), true)
    assert.equal(isNetworkCliOutput('\x1b[32muser@host:~$ \x1b[0m\r\n'), false)
  })
})
