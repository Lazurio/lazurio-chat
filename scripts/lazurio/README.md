# Linux x64 package

Use a fresh disposable Ubuntu x64 tree. Version stamping edits four manifests. Use the root Node and pnpm versions, frozen dependencies with install scripts disabled, Rust with Cargo, Python 3 with PyYAML, patchelf and bubblewrap. Set `NODE_LICENSE` to the LICENSE from that exact Node distribution if it is outside the standard tarball layout.

```sh
pnpm install --frozen-lockfile --ignore-scripts
bash scripts/lazurio/linux-x64.sh 0.1.18-preview.20261227.1
bash scripts/lazurio/check-linux-x64.sh 0.1.18-preview.20261227.1
```

Both stable (`X.Y.Z-lazurio.N`) and preview (`X.Y.Z-preview.YYYYMMDD.N`) versions are accepted. `X.Y.Z` is the version of the upstream release the source is based on. Its tag and commit are pinned once, in the first step of the release workflow. The output under `release-cli/` is unsigned. The inner directory and executable retain the installer protocol. The check runs the packaged CLI and service with a temporary home, isolated network and recording substitutes for systemd. It does not test a real restart. Use only the selected distribution's data root. A sensitive policy with `limits.sessionApprovals` currently fails validation.

The optional archive flag uses the installed Linux dependencies from the lockfile instead of resolving ranges again. It rejects conflicting versions when flattening. Revisit this adapter when upstream supports locked staging. This package omits the Cursor SDK and its exclusive dependencies pending redistribution clearance. It does not offer Grok Build. Saved instances remain unavailable for existing threads. Keep the license notices and review redistribution rights before distribution.

## Deployment prerequisites

The package does not enforce these itself. Every deployment must provide:

- A machine policy at `/etc/t3code/policy.json` with `limits.updates.mode` set to `off`. Without it, the built-in updater stays available. It expects upstream tags and archive names, which these releases do not use, and `T3CODE_RELEASE_BASE_URL` can point it to another source.
- `T3CODE_HOST=127.0.0.1` and `T3CODE_EXTERNAL_ORIGIN`, set by the service manager. Without a host, the service can listen on private network addresses. With both, its own `service.env` cannot change the address.

The check starts the packaged service this way. It verifies that `t3 update` and an update requested by a signed-in client are both refused, that the service listens only on loopback, and that `T3CODE_DEV_MANAGED_POLICY_PATH`, which replaces the policy in a source build, has no effect.

## Release workflow

Releases are built and published by [`.github/workflows/lazurio-release.yml`](../../.github/workflows/lazurio-release.yml) via manual `workflow_dispatch` on `refs/heads/main`.

- **Publisher identity:** `Lazurio/lazurio-chat` (ID `1506094744`, public), distribution `beta`, slot `t3-beta`, protected environment `lazurio-chat-release` (`main`-only, independent approval required, self-review prevented, admins cannot bypass), Immutable Releases enabled, and release tag ruleset protecting `refs/tags/chat-v*-lazurio.*` and `refs/tags/chat-v*-preview.*` exclusively for the dedicated `Lazurio Chat Release` GitHub App (`app_id: 6358922`). Keep the inner `t3` launcher layout. The built-in updater still expects different names and must stay off.
- **Channels and verification gates:**
  - **Preview (`X.Y.Z-preview.YYYYMMDD.N`):** creates tag `chat-vX.Y.Z-preview.YYYYMMDD.N` and publishes an immutable GitHub pre-release (`--prerelease --latest=false`) with `lazurio-chat-<version>-linux-x64.tar.gz`, `SHA256SUMS`, `release-evidence.json`, and Sigstore build-provenance attestation. Preview releases provide real signed packages and public release URLs for cross-distribution QA (installation, upgrade and rollback across two signed preview versions, rejection of swapped publishers, and isolation with data intact) before any stable tag is created.
  - **Stable (`X.Y.Z-lazurio.N`):** creates tag `chat-vX.Y.Z-lazurio.N` and publishes an immutable GitHub Release (`--latest`). Both `verify` and `publish` enforce that a non-draft `preview` pre-release (`chat-vX.Y.Z-preview.*`) is already published on the exact same `SOURCE_SHA` commit before a stable release can build or publish. Because the stable archive is version-stamped and built separately from preview, preview digests never carry over to stable: built-in updates remain off and consumers do not auto-adopt GitHub releases, so independent verification of the exact signed stable archive (SHA-256, byte count, `gh attestation verify`, and cross-distribution consumer checks against the published stable bytes) is recorded on the release tracking issue and must pass before any consumer catalog pins that stable release.
- **`verify` (`Verify source and version`):** verifies the dispatch inputs (`VERSION`, `SOURCE_SHA`, `UPSTREAM_TAG`, `UPSTREAM_SHA`), checks `GITHUB_RUN_ATTEMPT=1`, confirms `main` tip, upstream stable release and commit ancestry, refuses reused tags across all channels, enforces monotonic version ordering within the selected channel, and (for `stable`) requires an already-published preview pre-release on the exact same `SOURCE_SHA`. Reviewers compare its first step's logged `env` against the authorized dispatcher's prior `Release dispatch request:` comment on the repository's release tracking issue.
- **`build`:** builds and tests one archive (`linux-x64.sh`, `check-linux-x64.sh`, `smoke-cli-archive.ts`) and records exact source SHA, asset name, byte count, and SHA-256 digest before `publish` waits for approval in `lazurio-chat-release`.
- **`publish`:** runs only after independent approval in `lazurio-chat-release` (`LAZURIO_CHAT_RELEASE_CONTROL=reviewed-v1`, `LAZURIO_RELEASE_APP_ID`, secret `LAZURIO_RELEASE_APP_PRIVATE_KEY`). Before approving a `stable` (`X.Y.Z-lazurio.N`) run, the independent reviewer must explicitly verify that the prior `Release dispatch request:` cites passing independent preview QA evidence for the matching same-commit preview release (installation, upgrade and rollback across two signed preview versions, rejection of swapped publishers, and cross-distribution isolation with data intact) together with explicit stable release authorization, in addition to verifying the `Verify source and version` log and `build` digest. Once approved, `publish` rechecks `main` and version invariants, verifies the downloaded artifact by exact artifact ID, byte count, and SHA-256 without rebuilding or repacking, attests and verifies provenance from `Lazurio/lazurio-chat/.github/workflows/lazurio-release.yml@refs/heads/main`, mints a scoped token from the dedicated release App, creates the tag, and publishes the immutable release.
