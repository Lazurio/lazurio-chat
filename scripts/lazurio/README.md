# Linux x64 package

Use a fresh disposable Ubuntu x64 tree. Version stamping edits four manifests. Use the root Node and pnpm versions, frozen dependencies with install scripts disabled, Rust with Cargo, Python 3 with PyYAML, patchelf and bubblewrap. Set `NODE_LICENSE` to the LICENSE from that exact Node distribution if it is outside the standard tarball layout.

```sh
pnpm install --frozen-lockfile --ignore-scripts
bash scripts/lazurio/linux-x64.sh 0.1.17-preview.20261223.1
bash scripts/lazurio/check-linux-x64.sh 0.1.17-preview.20261223.1
```

Both stable (`0.1.17-lazurio.N`) and preview (`0.1.17-preview.YYYYMMDD.N`) versions are accepted. The output under `release-cli/` is unsigned. The inner directory and executable retain the installer protocol. The check runs the packaged CLI with a temporary home, isolated network and recording substitutes for systemd. It does not test a real restart. Keep managed updates off and use only the selected distribution's data root. A sensitive policy with `limits.sessionApprovals` currently fails validation.

The optional archive flag uses the installed Linux dependencies from the lockfile instead of resolving ranges again. It rejects conflicting versions when flattening. Revisit this adapter when upstream supports locked staging. This package omits the Cursor SDK and its exclusive dependencies pending redistribution clearance. It does not offer Grok Build. Saved instances remain unavailable for existing threads. Keep the license notices and review redistribution rights before distribution.

## Release workflow

Releases are built and published by [`.github/workflows/lazurio-release.yml`](../../.github/workflows/lazurio-release.yml) via manual `workflow_dispatch` on `refs/heads/main`.

- **Publisher identity:** `Lazurio/lazurio-chat` (ID `1506094744`, public), distribution `beta`, slot `t3-beta`, protected environment `lazurio-chat-release` (`main`-only, independent approval required, self-review prevented, admins cannot bypass), Immutable Releases enabled, and release tag ruleset protecting `refs/tags/chat-v*-lazurio.*` and `refs/tags/chat-v*-preview.*` exclusively for the dedicated `Lazurio Chat Release` GitHub App (`app_id: 6358922`). Keep the inner `t3` launcher layout. The built-in updater still expects different names and must stay off.
- **Channels:**
  - **Preview (`0.1.17-preview.YYYYMMDD.N`):** creates tag `chat-v0.1.17-preview.YYYYMMDD.N` and publishes an immutable GitHub pre-release (`--prerelease --latest=false`) with `lazurio-chat-<version>-linux-x64.tar.gz`, `SHA256SUMS`, `release-evidence.json`, and Sigstore build-provenance attestation. Preview releases provide the real signed package and public release URL needed for cross-distribution QA (installation, upgrade, rejection of swapped publishers, and rollback with data intact) before cutting a stable release.
  - **Stable (`0.1.17-lazurio.N`):** creates tag `chat-v0.1.17-lazurio.N` and publishes an immutable GitHub Release (`--latest`) after preview QA and separate release approval.
- **`verify` (`Verify source and version`):** verifies the dispatch inputs (`VERSION`, `SOURCE_SHA`, `UPSTREAM_TAG`, `UPSTREAM_SHA`), checks `GITHUB_RUN_ATTEMPT=1`, confirms `main` tip, upstream stable release and commit ancestry, refuses reused tags across all channels, and enforces monotonic version ordering within the selected channel. Reviewers compare its first step's logged `env` against the authorized dispatcher's prior `Release dispatch request:` comment on the repository's release tracking issue.
- **`build`:** builds and tests one archive (`linux-x64.sh`, `check-linux-x64.sh`, `smoke-cli-archive.ts`) and records exact source SHA, asset name, byte count, and SHA-256 digest before `publish` waits for approval in `lazurio-chat-release`.
- **`publish`:** runs only after independent approval in `lazurio-chat-release` (`LAZURIO_CHAT_RELEASE_CONTROL=reviewed-v1`, `LAZURIO_RELEASE_APP_ID`, secret `LAZURIO_RELEASE_APP_PRIVATE_KEY`), rechecks `main` and version invariants, verifies the downloaded artifact by exact artifact ID, byte count, and SHA-256 without rebuilding or repacking, attests and verifies provenance from `Lazurio/lazurio-chat/.github/workflows/lazurio-release.yml@refs/heads/main`, mints a scoped token from the dedicated release App, creates the tag, and publishes the immutable release.
