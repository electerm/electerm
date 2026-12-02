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
  if (source.includes(patched)) return
  if (!source.includes(handler)) throw new Error('Review ssh2 partial-authentication handling before packaging')
  fs.writeFileSync(client, source.replace(handler, patched))
}
