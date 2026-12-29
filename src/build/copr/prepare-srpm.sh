#!/usr/bin/env bash
# Run from a clean checkout of the published tag after npm ci --ignore-scripts.
set -euo pipefail
spec=$(realpath "$1")
topdir=$(realpath -m "$2")
version=$(node -p 'require("./package.json").version')
electron=$(node -p 'require("./package.json").devDependencies.electron')
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && $electron =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ $TAG == "v$version" ]]
next_major=$(( ${electron%%.*} + 1 ))

mkdir -p "$topdir"/{SOURCES,SPECS,SRPMS}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
pkg="electerm-$version"
asset="$pkg-linux-x86_64.rpm"
gh release download "$TAG" --repo electerm/electerm --pattern "$asset" --dir "$work"
digest=$(gh release view "$TAG" --repo electerm/electerm --json assets \
    --jq ".assets[] | select(.name == \"$asset\") | .digest")
[[ $digest =~ ^sha256:[0-9a-f]{64}$ ]]
(cd "$work" && echo "${digest#sha256:}  $asset" | sha256sum --check)

app="$work/$pkg"
mkdir -p "$app/notices"
# Only these files enter the SRPM. Electron and its codec libraries stay out.
(cd "$work" && bsdtar -xf "$asset" './opt/electerm/resources/app.asar*' './usr/share/*')
mv "$work/opt/electerm/resources" "$app/"
# Copr is updated through DNF, not the standalone RPM updater.
NODE_PATH="$PWD/node_modules" node "$(dirname "$0")/disable-upgrade-check.js" "$app/resources/app.asar"
mv "$work/usr/share" "$app/"
modules="$app/resources/app.asar.unpacked/node_modules"
# The modern Electron release includes x64 and ARM64 Node-API prebuilds.
find "$modules" -type d -path '*/prebuilds/*' ! -name linux-x64 ! -name linux-arm64 -prune -exec rm -rf -- {} +
find "$modules" -path '*/prebuilds/*/*.musl.node' -delete
rm -f "$modules/font-list/libs/darwin/fontlist"
cp LICENSE "$app/"
# npm's Electron packager strips dependency notices from app.asar.
find node_modules -type f \( -iname 'license*' -o -iname 'licence*' -o -iname 'copying*' -o -iname 'notice*' -o -iname OFL.txt \) \
    ! -name '*.js' ! -name '*.ts' ! -name '*.map' -exec cp --parents -t "$app/notices" {} +
tar -C "$work" -czf "$topdir/SOURCES/$pkg-app.tar.gz" "$pkg"
sed -E \
    -e "s/^Version:.*/Version:        $version/" \
    -e "s/(nodejs-electron%\{\?_isa\} >= )[0-9.]+/\1$electron/" \
    -e "s/(nodejs-electron%\{\?_isa\} < )[0-9]+/\1$next_major/" \
    "$spec" > "$topdir/SPECS/electerm.spec"
rpmbuild -bs --define "_topdir $topdir" "$topdir/SPECS/electerm.spec"
