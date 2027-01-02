/**
 * export test username/password/host/port
 */
require('dotenv').config({
  override: false
})
const os = require('os').platform()
const {
  env
} = process

const { workerFixture } = require('./worker-fixture')
const fixture = env.E2E_WORKERS && workerFixture(env)
const TEST_HOST = fixture ? '127.0.0.1' : env[`TEST_HOST_${os}`] || env.TEST_HOST
const TEST_PASS = fixture ? 'electerm-test' : env[`TEST_PASS_${os}`] || env.TEST_PASS
const TEST_USER = fixture ? fixture.user : env[`TEST_USER_${os}`] || env.TEST_USER
const TEST_PORT = fixture ? fixture.port : env[`TEST_PORT_${os}`] || env.TEST_PORT || '22'

if (!TEST_HOST || !TEST_PASS || !TEST_USER) {
  throw new Error(`
    basic sftp test need TEST_HOST TEST_PASS TEST_USER env set,
    TEST_PORT is optional (default 22)
    you can run "cp ./src/build/init/.sample.env ./.env" to create env file, then edit .env, fill all required field

    no test server? on Linux start a local one:
      sudo bash src/build/bin/local-ssh-test-server.sh
    then TEST_HOST=127.0.0.1 TEST_PORT=2222 TEST_USER=etest TEST_PASS=electerm-test
  `)
}

module.exports = {
  TEST_HOST,
  TEST_PASS,
  TEST_USER,
  TEST_PORT: '' + TEST_PORT
}
