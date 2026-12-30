#!/usr/bin/env bash
# No fallback to a host installation. The entire writable filesystem disappears on exit.
set -euo pipefail
version=${1:?expected a stable or preview version}
[[ $version =~ ^(0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-lazurio\.[1-9][0-9]*|[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)|[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]{8}\.[1-9][0-9]*)$ ]]
# The version that the package has to name besides its own, from the record of the source.
t3_version=$(sed -nE 's/^\| Stable release tag +\| `v([0-9.]+)` +\|$/\1/p' UPSTREAM.md)
test -n "$t3_version"
asset="lazurio-chat-$version-linux-x64.tar.gz"
(cd release-cli && sha256sum --check SHA256SUMS)
exec bwrap --die-with-parent --unshare-all --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
  --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group \
  --ro-bind "$PWD/release-cli/$asset" /archive.tar.gz --ro-bind "$PWD/LICENSE" /license \
  --ro-bind "$PWD/apps/web/public" /icons --ro-bind "$(realpath "$(command -v node)")" /node \
  --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run \
  --setenv HOME /tmp/test --setenv PATH /tmp/test/bin:/usr/bin --chdir /tmp \
  /bin/bash -eu -o pipefail -s "$version" "$t3_version" <<'TEST'
version=$1
t3_version=$2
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

# Run the service with the machine policy and the address its deployment provides.
mkdir -p /etc/t3code
cp policy.json /etc/t3code/
# Only a source build reads its policy from here.
export T3CODE_DEV_MANAGED_POLICY_PATH="$HOME/missing.json"
if "$exe" update --base-dir "$base" > refused 2>&1; then exit 1; fi
grep -Fq 'Example manages T3 Code updates.' refused
# Behind an external origin, the service's own settings file cannot open the network.
echo T3CODE_HOST=0.0.0.0 >> "$base/service.env"
T3CODE_HOME=$base T3CODE_HOST=127.0.0.1 T3CODE_PORT=3773 T3CODE_EXTERNAL_ORIGIN=https://chat.example \
  "$exe" __service-launcher > service.log 2>&1 &
cat > client.mjs <<'CLIENT'
const origin = "http://127.0.0.1:3773";
const [token] = process.argv.slice(2);
if (token === undefined) {
  while (!(await fetch(origin).then((page) => page.ok, () => false)))
    await new Promise((resolve) => setTimeout(resolve, 200));
  const { serverVersion, t3CodeVersion } = await (
    await fetch(`${origin}/.well-known/t3/environment`)
  ).json();
  console.log(serverVersion, t3CodeVersion);
} else {
  const socket = new WebSocket(`${origin.replace("http", "ws")}/ws?orchestrationProtocol=2`, {
    headers: { authorization: `Bearer ${token}` },
  });
  socket.onopen = () =>
    socket.send(
      JSON.stringify({
        _tag: "Request",
        id: "1",
        tag: "server.updateServer",
        payload: { targetVersion: "9.9.9" },
        headers: [],
      }),
    );
  socket.onmessage = ({ data }) => {
    console.log(data);
    if (data.includes('"Exit"')) process.exit();
  };
}
CLIENT
timeout 60 /node client.mjs > versions || { cat service.log; exit 1; }
grep -Fxq "$version $t3_version" versions
ss -Hltn | tr -s ' ' | cut -d ' ' -f 4 > listening
grep -Fxq 127.0.0.1:3773 listening
if grep -v '^127\.0\.0\.1:' listening; then exit 1; fi
timeout 60 /node client.mjs "$("$exe" auth session issue --base-dir "$base" --token-only)" > refused
grep -Fq 'Example manages T3 Code updates.' refused
kill %1
wait %1 || true
test ! -e "$HOME/.t3"
TEST
