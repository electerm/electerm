#!/usr/bin/env bash
# Run inside a disposable Fedora 45 container.
set -euo pipefail
version=${TAG#v}
dnf -y install dnf5-plugins xorg-x11-server-Xvfb xdotool dbus-daemon
dnf -y copr enable zxdong262/electerm
# Copr may finish a build before its CDN serves the new repository metadata.
for attempt in 1 2 3 4 5; do
    if dnf -y --refresh install "electerm-$version"; then break; fi
    sleep 15
done
rpm -q electerm nodejs-electron
test "$(rpm -q --qf '%{VERSION}' electerm)" = "$version"
ELECTRON_RUN_AS_NODE=1 /usr/lib64/electron/electron -e 'require(process.argv[1]); require(process.argv[2])' \
    /usr/lib64/electerm/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node \
    /usr/lib64/electerm/app.asar.unpacked/node_modules/@serialport/bindings-cpp/build/Release/bindings.node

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
dnf -y install "https://github.com/electerm/electerm/releases/download/$TAG/electerm-$version-linux-x86_64.rpm"
before=$(rpm -q electerm)
dnf -y upgrade electerm
after=$(rpm -q electerm)
test "$before" != "$after"
test "$(rpm -q --qf '%{VERSION}' electerm)" = "$version"
test -x /usr/bin/electerm
rpm -V electerm
echo "Upgraded $before to $after"
