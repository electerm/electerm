#!/usr/bin/env bash
# Run inside a disposable Fedora container on a native runner.
set -euo pipefail
version=${TAG#v}
test "$(uname -m)" = "$ARCH"
test "$(rpm -E '%{fedora}')" = "$FEDORA"
expected="electerm-$version-$RPM_RELEASE.fc$FEDORA.$ARCH"
dnf -y install dnf5-plugins xorg-x11-server-Xvfb xdotool dbus-daemon
dnf -y copr enable zxdong262/electerm
# Copr may finish a build before its CDN serves the new repository metadata.
for attempt in 1 2 3 4 5; do
    if dnf -y --refresh install "$expected"; then break; fi
    sleep 15
done
rpm -q electerm nodejs-electron
test "$(rpm -q electerm)" = "$expected"
export modules=/usr/lib64/electerm/app.asar.unpacked/node_modules
ELECTRON_RUN_AS_NODE=1 /usr/lib64/electron/electron - <<'NODE'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const html = fs.readFileSync('/usr/lib64/electerm/app.asar/assets/index.html', 'utf8')
const bootstrap = html.match(/<script>(\s*window\.et = \{[^\r\n]*\}[\s\S]*?)<\/script>/)
assert.ok(bootstrap, 'Expected the packaged window.et bootstrap script')
const window = {}
vm.runInNewContext(bootstrap[1], { window })
assert.equal(window.et.disableUpgradeCheck, true, 'Copr must use DNF for updates')
const modules = process.env.modules
const pty = require(modules + '/node-pty/build/Release/pty.node')
const serial = require(modules + '/@serialport/bindings-cpp/build/Release/bindings.node')
assert.equal(typeof serial.open, 'function')
const { master, slave } = pty.open(80, 24)
fs.writeSync(slave, 'ready')
const data = Buffer.alloc(5)
assert.equal(fs.readSync(master, data), data.length)
assert.equal(data.toString(), 'ready')
fs.closeSync(master)
fs.closeSync(slave)
NODE

# Exercise the installed launcher and wait for the actual desktop window.
Xvfb :99 -screen 0 1280x800x24 -ac &
export DISPLAY=:99
timeout 15 bash -c 'until xdotool getdisplaygeometry >/dev/null 2>&1; do sleep 0.2; done'
dbus-run-session -- electerm --no-sandbox --disable-gpu --ozone-platform=x11 >/tmp/electerm.log 2>&1 &
pid=$!
if ! timeout 75 xdotool search --sync --onlyvisible --name '^electerm( - .*)?$'; then
    cat /tmp/electerm.log
    exit 1
fi
kill "$pid"

# A user who installed the upstream RPM can move to the Copr revision with DNF.
dnf -y remove --no-autoremove electerm
dnf -y install "https://github.com/electerm/electerm/releases/download/$TAG/electerm-$version-linux-$ARCH.rpm"
before=$(rpm -q electerm)
dnf -y upgrade electerm
after=$(rpm -q electerm)
test "$before" != "$after"
test "$after" = "$expected"
test -x /usr/bin/electerm
rpm -V electerm
echo "Upgraded $before to $after"
