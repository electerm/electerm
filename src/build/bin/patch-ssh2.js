const fs = require('fs')
const path = require('path')

function replaceExpected (source, original, replacement) {
  if (source.includes(replacement)) return source
  if (!source.includes(original)) throw new Error('Review ssh2 certificate and security-key support before packaging')
  return source.replace(original, replacement)
}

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
  let protocolSource = replaceExpected(packet, previous, negotiated)
  const ed25519 = "else if (keyType === 'ssh-ed25519') {\n        keyType = 'ssh-ed25519-cert-v01@openssh.com';"
  protocolSource = replaceExpected(protocolSource, ed25519, ed25519 + `
      } else if (keyType === 'sk-ssh-ed25519@openssh.com' || keyType === 'sk-ecdsa-sha2-nistp256@openssh.com') {
        keyType = keyType.replace('@openssh.com', '-cert-v01@openssh.com');`)

  // OpenSSH PROTOCOL.u2f places the flags and counter after the signature
  // string. Preserve those signed fields from agent reply to userauth packet.
  const sigLength = 'const sigLen = signature.length;\n      const signAlgoLen'
  protocolSource = replaceExpected(protocolSource, sigLength, `const sigLen = signature.length;
      if (signAlgo.startsWith('sk-') && signature.skDetails)
        signature = Buffer.concat([signature, signature.skDetails]);
      const signAlgoLen`)
  protocolSource = replaceExpected(protocolSource,
    'basePayloadLen + 4 + 4 + signAlgoLen + 4 + sigLen;',
    'basePayloadLen + 4 + 4 + signAlgoLen + 4 + signature.length;')
  protocolSource = replaceExpected(protocolSource,
    'writeUInt32BE(packet, 4 + signAlgoLen + 4 + sigLen, p);',
    'writeUInt32BE(packet, 4 + signAlgoLen + 4 + signature.length, p);')
  if (protocolSource !== packet) fs.writeFileSync(protocol, protocolSource)

  const agent = path.join(nodeModules, '@electerm/ssh2/lib/agent.js')
  const agentSource = fs.readFileSync(agent, 'utf8')
  const decode = 'binaryParser.readString(true);\n              signature = binaryParser.readString();'
  const decoded = replaceExpected(agentSource, decode, `const signatureType = binaryParser.readString(true);
              signature = binaryParser.readString();
              if (signature && (signatureType === 'sk-ssh-ed25519@openssh.com' || signatureType === 'sk-ecdsa-sha2-nistp256@openssh.com')) {
                const details = binaryParser.readRaw();
                if (details.length === 5) signature.skDetails = details;
                else signature = undefined;
              }`)
  if (decoded !== agentSource) fs.writeFileSync(agent, decoded)
}
