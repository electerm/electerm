/**
 * Launch options for the opt-in local WebGL lifecycle E2E.
 *
 * Identical to ./app-options.js except that it deliberately leaves the GPU
 * enabled: the whole point of 004.webgl-lifecycle.spec.js is to run on a real
 * GPU so xterm's addon-webgl can create a real WebGL2 context, be released when
 * a terminal is hidden, and be torn down when the context is lost. A disabled
 * GPU would fall back to SwiftShader (or fail), and every assertion in that
 * spec would be meaningless.
 *
 * Both helpers resolve the same per-test root, so this is app-options minus
 * --disable-gpu and nothing else. Like app-options the properties are getters:
 * spreading them at module load would freeze one root for the whole worker.
 */
const { currentTestOptions } = require('./launch-options')

module.exports = {
  get env () {
    return currentTestOptions({ gpu: true }).env
  },
  get args () {
    return currentTestOptions({ gpu: true }).args
  }
}
