const { parentPort, workerData } = require('node:worker_threads')
const { createAgent } = require('@electerm/ssh2')
const { signerFingerprint } = require('../server/session-ssh/agent')

createAgent(workerData).getIdentities((err, keys) => {
  if (err) throw err
  // A raw key and its companion certificates select the same signer.
  const identities = new Map()
  for (const key of keys) {
    const fingerprint = signerFingerprint(key)
    if (!identities.has(fingerprint) || !key.certificate) {
      identities.set(fingerprint, { fingerprint, type: key.type, comment: String(key.comment || '') })
    }
  }
  parentPort.postMessage([...identities.values()])
})
