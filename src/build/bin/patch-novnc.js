const fs = require('node:fs')
const { join } = require('node:path')

// Electerm #5202. Remove once noVNC ships a fix for novnc/noVNC#2121.
// Snapshot the socket buffer before it is reused. Decodes can finish in any
// order, but only the head of the queue can resume drawing.
const decode = `    async _decodeJPEG(x, y, width, height, arr) {
        const tile = { type: 'bitmap', x, y, width, height, ready: false };
        this._renderQPush(tile);
        try {
            tile.bitmap = await createImageBitmap(new Blob([arr], { type: "image/jpeg" }));
        } catch (err) {
            Log.Error("Failed to decode JPEG tile: " + err);
        }
        tile.ready = true;
        if (this._renderQ[0] === tile) this._scanRenderQ();
    }

`

const useBitmap = `        if (mime === "image/jpeg" && typeof createImageBitmap === "function" && typeof Blob === "function") {
            this._decodeJPEG(x, y, width, height, arr);
            return;
        }

`

const draw = `                case 'bitmap':
                    if (!a.ready) {
                        ready = false;
                    } else if (a.bitmap) {
                        try {
                            if (a.bitmap.width !== a.width || a.bitmap.height !== a.height) {
                                Log.Error("Decoded JPEG tile has incorrect dimensions");
                            } else {
                                this.drawImage(a.bitmap, a.x, a.y);
                            }
                        } catch (err) {
                            Log.Error("Failed to draw JPEG tile: " + err);
                        } finally {
                            a.bitmap.close();
                        }
                    }
                    break;
`

module.exports = function patchNovnc (nodeModules) {
  const dir = join(nodeModules, '@novnc/novnc')
  const manifest = join(dir, 'package.json')
  if (!fs.existsSync(manifest)) return // dev dependency
  if (JSON.parse(fs.readFileSync(manifest, 'utf8')).version !== '1.7.0') {
    console.warn('Review the noVNC JPEG patch for Electerm #5202 after upgrading noVNC')
    return
  }

  const file = join(dir, 'core/display.js')
  const source = fs.readFileSync(file, 'utf8')
  let updated = source
  for (const [anchor, code] of [
    ['    imageRect(x, y, width, height, mime, arr) {', decode],
    ['        const img = new Image();', useBitmap],
    ["                case 'img':", draw]
  ]) {
    const insertion = source.includes('\r\n') ? code.replaceAll('\n', '\r\n') : code
    if (source.includes(insertion + anchor)) continue
    if (!source.includes(anchor)) throw new Error('Cannot patch noVNC 1.7.0 for Electerm #5202: missing ' + anchor)
    updated = updated.replace(anchor, insertion + anchor)
  }
  if (updated === source) return
  fs.writeFileSync(file, updated)
  // The lockfile hasn't changed, so Vite could reuse the old noVNC bundle.
  fs.rmSync(join(nodeModules, '.vite/deps/_metadata.json'), { force: true })
}
