# The release's native modules are already stripped.
%global debug_package %{nil}
%global _build_id_links none

Name:           electerm
Version:        6.2.8
Release:        3%{?dist}
Summary:        Terminal emulator and remote desktop client
License:        MIT AND Apache-2.0 AND BSD-2-Clause AND BSD-3-Clause AND BlueOak-1.0.0 AND ISC AND LGPL-3.0-or-later AND MPL-2.0 AND OFL-1.1 AND Unlicense AND Zlib
URL:            https://github.com/electerm/electerm
# prepare-srpm.sh assembles the application and desktop integration from the release.
Source0:        %{name}-%{version}-app.tar.gz
ExclusiveArch:  x86_64 aarch64
BuildRequires:  desktop-file-utils
Requires:       (nodejs-electron%{?_isa} >= 44.11.5 and nodejs-electron%{?_isa} < 45)
Requires:       fontconfig
Requires:       xdg-utils

%description
Electerm combines a local terminal with SSH, SFTP, serial and remote desktop
sessions. This build uses the Fedora-packaged Electron runtime.

%prep
%setup -q

%install
appdir=%{_libdir}/%{name}
install -d %{buildroot}$appdir %{buildroot}%{_bindir}
cp -a resources/. %{buildroot}$appdir/
modules=%{buildroot}$appdir/app.asar.unpacked/node_modules
%ifarch aarch64
install -m 0755 "$modules/node-pty/prebuilds/linux-arm64/pty.node" "$modules/node-pty/build/Release/pty.node"
serial="$modules/@serialport/bindings-cpp"
install -m 0755 "$serial"/prebuilds/linux-arm64/*.glibc.node "$serial/build/Release/bindings.node"
other=linux-x64
%else
other=linux-arm64
%endif
find "$modules" -type d -path "*/prebuilds/$other" -prune -exec rm -rf -- {} +
cp -a share %{buildroot}%{_prefix}/
cat > %{buildroot}%{_bindir}/%{name} <<EOF
#!/bin/sh
exec %{_bindir}/electron "$appdir/app.asar" "\$@"
EOF
chmod 0755 %{buildroot}%{_bindir}/%{name}
desktop-file-edit --set-key=Exec --set-value='%{_bindir}/%{name} %%U' \
    %{buildroot}%{_datadir}/applications/%{name}.desktop

%check
desktop-file-validate %{buildroot}%{_datadir}/applications/%{name}.desktop
test -s %{buildroot}%{_libdir}/%{name}/app.asar
test -s %{buildroot}%{_libdir}/%{name}/app.asar.unpacked/node_modules/node-pty/build/Release/pty.node

%files
%license LICENSE notices
%{_bindir}/%{name}
%{_libdir}/%{name}/
%{_datadir}/applications/%{name}.desktop
%{_datadir}/icons/hicolor/*/apps/%{name}.png
%{_datadir}/mime/packages/%{name}.xml
