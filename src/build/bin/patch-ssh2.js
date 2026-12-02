const fs = require('fs')
const path = require('path')

// @electerm/ssh2 1.23.2 treats partial success as a rejected agent key.
// Advance to the advertised second factor before retrying keys or signatures.
module.exports = function patchSsh2 (nodeModules) {
  const client = path.join(nodeModules, '@electerm/ssh2/lib/client.js')
  const source = fs.readFileSync(client, 'utf8')
  const handler = 'USERAUTH_FAILURE: (p, authMethods, partialSuccess) => {'
  const patched = handler + `
          if (partialSuccess) {
            curPartial = true;
            curAuthsLeft = authMethods;
            return tryNextAuth();
          }`
  const dispatch = 'const auth = authHandler(curAuthsLeft, curPartial, doNextAuth);'
  const consumePartial = `const partial = curPartial;
      curPartial = false;
      const auth = authHandler(curAuthsLeft, partial, doNextAuth);`
  if (!source.includes(handler) || (!source.includes(dispatch) && !source.includes(consumePartial))) {
    throw new Error('Review ssh2 partial-authentication handling before packaging')
  }
  // Exhausting an empty agent asks for another method without receiving a
  // new server packet. Deliver a stage transition exactly once.
  const updated = (source.includes(patched) ? source : source.replace(handler, patched))
    .replace(dispatch, consumePartial)
  if (updated !== source) fs.writeFileSync(client, updated)

  // The certificate's signature wrapper must name the hash chosen for the
  // signer. The server's host key algorithms can differ from its user keys.
  const protocol = path.join(nodeModules, '@electerm/ssh2/lib/protocol/Protocol.js')
  const packet = fs.readFileSync(protocol, 'utf8')
  const previous = `let signAlgo = keyType;
    if (keyType === 'ssh-rsa') {`
  const negotiated = `let signAlgo = keyAlgo || keyType;
    if (!keyAlgo && keyType === 'ssh-rsa') {`
  if (!packet.includes(negotiated)) {
    if (!packet.includes(previous)) throw new Error('Review ssh2 certificate signature negotiation before packaging')
    fs.writeFileSync(protocol, packet.replace(previous, negotiated))
  }
}
