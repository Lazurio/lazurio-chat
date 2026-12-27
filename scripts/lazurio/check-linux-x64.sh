#!/usr/bin/env bash
# No fallback to a host installation. The entire writable filesystem disappears on exit.
set -euo pipefail
version=${1:?expected a stable or preview version}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+-(lazurio\.[1-9][0-9]*|preview\.[0-9]{8}\.[1-9][0-9]*)$ ]]
asset="lazurio-chat-$version-linux-x64.tar.gz"
(cd release-cli && sha256sum --check SHA256SUMS)
exec bwrap --die-with-parent --unshare-all --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group \
  --ro-bind "$PWD/release-cli/$asset" /archive.tar.gz --ro-bind "$PWD/LICENSE" /license \
  --ro-bind "$PWD/apps/web/public" /icons --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run \
  --setenv HOME /tmp/test --setenv PATH /tmp/test/bin:/usr/bin --chdir /tmp \
  /bin/bash -eu -o pipefail -s "$version" <<'TEST'
version=$1
base="$HOME/.t3-beta"
runtime="$base/runtime/versions/$version"
mkdir -p "$HOME/bin" "$runtime"
cd "$HOME"
tar -xzf /archive.tar.gz -C "$runtime" --strip-components=1 "t3-$version-linux-x64"
cmp /license "$runtime/LICENSE"
grep -Fq 'unofficial fork' "$runtime/NOTICE"
for icon in /icons/*.png /icons/favicon.ico /icons/manifest.webmanifest; do
  cmp "$icon" "$runtime/client/${icon##*/}"
done
grep -Fq '<title>Lazurio Chat (Beta)</title>' "$runtime/client/index.html"
test -x "$runtime/resource-monitor/linux-x64/t3-resource-monitor"
for file in LICENSE.node client/third-party-licenses.json lib/libatomic.so.1.LICENSE \
  node_modules/node-pty/prebuilds/linux-x64/pty.node \
  node_modules/@transcribe-cpp/linux-x64-cpu-vulkan/libtranscribe.so; do
  test -s "$runtime/$file"
done
if compgen -G "$runtime/node_modules/@cursor/sdk*" > /dev/null; then
  echo "Unexpected Cursor SDK in archive" >&2
  exit 1
fi
exe="$runtime/t3"
test "$("$exe" --version)" = "t3 v$version"
echo "$version" > "$runtime/.install-complete"
echo '{"schemaVersion":1,"organization":"Example","limits":{"updates":{"mode":"off"},"connect":false,"webhookTasks":false,"telemetry":false,"browserCookieImport":false}}' > policy.json
"$exe" policy check "$PWD/policy.json"
sed 's/"connect"/"unknownLimit"/' policy.json > invalid.json
if "$exe" policy check "$PWD/invalid.json" > rejected 2>&1; then exit 1; fi
grep -q unknownLimit rejected

# Record manager requests. No system bus, user manager or host home is mounted.
printf '#!/bin/sh\necho "$*" >> "$HOME/calls"\n' > bin/systemctl
printf '#!/bin/sh\necho yes\n' > bin/loginctl
printf '#!/bin/sh\nexit 1\n' > bin/busctl
chmod +x bin/*
"$exe" service install --base-dir "$base"
unit=.config/systemd/user/t3code.service
grep -Fx "Description=Lazurio Chat (Beta)" "$unit"
grep -Fx "Environment=T3CODE_HOME=$base" "$unit"
grep -Fx "ExecStart=$exe __service-launcher" "$unit"
grep -Fx -- '--user restart t3code.service' calls
grep -Fq "\"activeVersion\": \"$version\"" "$base/runtime/service-state.json"
test ! -e "$HOME/.t3"
TEST
