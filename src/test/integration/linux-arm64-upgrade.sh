#!/usr/bin/env bash
# Manual developer check on Ubuntu 24.04 ARM64 (4 KiB pages) with gh, busybox-static,
# cpio, qemu-system-arm and normal desktop dependencies. Pass the directory
# extracted from the new linux-arm64.tar.gz, not a real user profile.
# bash src/test/integration/linux-arm64-upgrade.sh /path/to/extracted-app
set -euo pipefail
app=$(realpath "${1:?expected an extracted linux-arm64.tar.gz directory}")
test_js=$(realpath "$(dirname "$0")/linux-arm64-upgrade.js")
[[ $(uname -m) == aarch64 && $(getconf PAGESIZE) == 4096 && -x "$app/electerm-bin" ]]
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
mkdir old profile
asset=electerm-7.0.6-linux-arm64.tar.gz
gh release download v7.0.6 -R electerm/electerm -p "$asset"
echo "3732042910ecaba250d7e302a4521ecaeed28d5198ab169371f962bebb598984  $asset" | sha256sum -c -
tar xzf "$asset" -C old --strip-components=1
export ELECTRON_RUN_AS_NODE=1
old/electerm-bin "$test_js" seed "$tmp/profile"
cp -r profile native
"$app/electerm-bin" "$test_js" upgrade "$tmp/native"
"$app/electerm-bin" "$test_js" reopen "$tmp/native"

# A container shares its host's page size. Boot an actual 64 KiB kernel
# with only the runner's shared libraries, packaged app and test profile.
kernel=$(LC_ALL=C apt-cache depends linux-image-generic-64k | awk '/Depends: linux-image-[0-9].*-64k$/ {print $2}')
apt-get download "$kernel"
dpkg-deb -x "$kernel"_*.deb kernel
gzip -dc kernel/boot/vmlinuz-* > Image
mkdir -p root/{bin,dev,proc,tmp}
cp /bin/busybox root/bin/
cp /usr/bin/getconf root/bin/
cp -a "$app" root/app
cp "$test_js" root/test.js
mv profile root/
modules=$app/resources/app.asar.unpacked/node_modules
ldd "$app/electerm-bin" /usr/bin/getconf "$modules/node-pty/build/Release/pty.node" \
  "$modules/@serialport/bindings-cpp/build/Release/bindings.node" \
  "$modules/robotjs/prebuilds/linux-arm64/node.napi.glibc.node" |
  awk '/=> \// {print $3} $1 ~ /^\// && $2 ~ /^\(/ {print $1}' |
  sort -u | xargs cp -L --parents -t root
cat >root/init <<'INIT'
#!/bin/busybox sh
/bin/busybox mount -t proc proc /proc
/bin/busybox mount -t devtmpfs devtmpfs /dev
export ELECTRON_RUN_AS_NODE=1 HOME=/tmp
if [ "$(/bin/getconf PAGESIZE)" = 65536 ] &&
   /app/electerm-bin /test.js upgrade /profile &&
   /app/electerm-bin /test.js reopen /profile; then
  echo ARM64_64K_UPGRADE_OK
fi
/bin/busybox poweroff -f
INIT
chmod +x root/init
(cd root && find . -print0 | cpio --null -o -H newc) | gzip -1 > initramfs
timeout 180 qemu-system-aarch64 -machine virt -cpu max -smp 2 -m 1024 -nic none \
  -nographic -no-reboot -kernel Image -initrd initramfs \
  -append 'console=ttyAMA0 rootfstype=ramfs rdinit=/init panic=1 loglevel=3' | tee guest.log
grep -q ARM64_64K_UPGRADE_OK guest.log
