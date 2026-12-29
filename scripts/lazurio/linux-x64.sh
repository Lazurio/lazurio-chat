#!/usr/bin/env bash
# Run from the root of a disposable source tree with frozen dependencies.
set -euo pipefail
version=${1:?expected a stable or preview version}
[[ $version =~ ^(0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)-lazurio\.[1-9][0-9]*|[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)|[0-9]+\.[0-9]+\.[0-9]+-preview\.[0-9]{8}\.[1-9][0-9]*)$ ]]
[[ $(uname -sm) == 'Linux x86_64' ]]
umask 022
export PATH="$PWD/node_modules/.bin:$PATH"
export NODE_LICENSE=${NODE_LICENSE:-"$(dirname "$(command -v node)")/../LICENSE"}
test -s "$NODE_LICENSE"
test ! -e release-cli
test ! -e apps/server/dist-exe
test ! -e apps/server/dist/resource-monitor
node scripts/update-release-package-versions.ts "$version"
# Keep the server registry aligned with the runtime staged by stage.py.
export LAZURIO_LINUX_X64=1
# An unset channel marks a source build, whose environment may replace the machine policy.
case $version in
  *-preview.*) export T3CODE_TELEMETRY_CHANNEL=preview ;;
  *) export T3CODE_TELEMETRY_CHANNEL=stable ;;
esac
vp run --filter t3 build
node apps/server/scripts/cli.ts build-exe
cargo build --locked --release --manifest-path native/resource-monitor/Cargo.toml
monitor=apps/server/dist/resource-monitor/linux-x64
mkdir -p "$monitor"
cp native/resource-monitor/target/release/t3-resource-monitor "$monitor/"
node scripts/build-cli-archive.ts --locked-linux-x64 --platform linux --arch x64 --version "$version"

# The installer expects the upstream directory inside the distribution-specific asset.
cd release-cli
asset="lazurio-chat-$version-linux-x64.tar.gz"
mv "t3-$version-linux-x64.tar.gz" "$asset"
sha256sum "$asset" > SHA256SUMS
