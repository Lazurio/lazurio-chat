# Linux x64 package

Use a fresh disposable Ubuntu x64 tree. Version stamping edits four manifests. Use the root Node and pnpm versions, frozen dependencies with install scripts disabled, Rust with Cargo, Python 3 with PyYAML, patchelf and bubblewrap. Set `NODE_LICENSE` to the LICENSE from that exact Node distribution if it is outside the standard tarball layout.

```sh
pnpm install --frozen-lockfile --ignore-scripts
bash scripts/lazurio/linux-x64.sh 0.1.18-lazurio.2
bash scripts/lazurio/check-linux-x64.sh 0.1.18-lazurio.2
```

Releases use versions `X.Y.Z-lazurio.N`. The scripts also accept `X.Y.Z-preview.YYYYMMDD.N` for local builds. `X.Y.Z` is the version of the upstream release the source is based on. Its tag and commit are pinned once, in the first step of the release workflow. The output under `release-cli/` is unsigned. The inner directory and executable retain the installer protocol. The check runs the packaged CLI and service with a temporary home, isolated network and recording substitutes for systemd. It does not test a real restart. Use only the selected distribution's data root. A sensitive policy with `limits.sessionApprovals` currently fails validation.

The optional archive flag uses the installed Linux dependencies from the lockfile instead of resolving ranges again. It rejects conflicting versions when flattening. Revisit this adapter when upstream supports locked staging. This package omits the Cursor SDK and its exclusive dependencies pending redistribution clearance. It does not offer Grok Build. Saved instances remain unavailable for existing threads. Keep the license notices and review redistribution rights before distribution.

## Deployment prerequisites

The package does not enforce these itself. Every deployment must provide:

- A machine policy at `/etc/t3code/policy.json` with `limits.updates.mode` set to `off`. Without it, the built-in updater stays available. It expects upstream tags and archive names, which these releases do not use, and `T3CODE_RELEASE_BASE_URL` can point it to another source.
- `T3CODE_HOST=127.0.0.1` and `T3CODE_EXTERNAL_ORIGIN`, set by the service manager. Without a host, the service can listen on private network addresses. With both, its own `service.env` cannot change the address.

The check starts the packaged service this way. It verifies that `t3 update` and an update requested by a signed-in client are both refused, that the service listens only on loopback, and that `T3CODE_DEV_MANAGED_POLICY_PATH`, which replaces the policy in a source build, has no effect.

## Release workflow

Releases are built and published by [`.github/workflows/lazurio-release.yml`](../../.github/workflows/lazurio-release.yml) via manual `workflow_dispatch` on `refs/heads/main`.

- **Publisher identity:** `Lazurio/lazurio-chat` (ID `1506094744`, public), distribution `beta`, slot `t3-beta`, protected environment `lazurio-chat-release` (`main`-only, independent approval required, self-review prevented, admins cannot bypass), Immutable Releases enabled, and release tag ruleset protecting `refs/tags/chat-v*-lazurio.*` and `refs/tags/chat-v*-preview.*` exclusively for the dedicated `Lazurio Chat Release` GitHub App (`app_id: 6358922`). Keep the inner `t3` launcher layout. The built-in updater still expects different names and must stay off.
- **One build per version:** a version `X.Y.Z-lazurio.N` is built once, from the tip of `main`. The run's `channel` input selects one of two steps:
  - **`preview`** builds the archive, creates the tag `chat-vX.Y.Z-lazurio.N` and publishes an immutable GitHub pre-release (`--prerelease --latest=false`) with `lazurio-chat-<version>-linux-x64.tar.gz`, `SHA256SUMS`, `release-evidence.json` and a Sigstore build-provenance attestation. The independent QA runs on this signed archive.
  - **`stable`** builds nothing. It marks that same release as stable and latest. GitHub locks the tag and the assets of an immutable release, so stable users get the tested archive byte for byte. Only the pre-release and latest marks change. Deploying a version and accepting it on real machines are separate steps with their own approval; neither mark replaces them.
  - A version that fails its QA is never marked as stable. The fix gets the next number. Versions up to `0.1.18-lazurio.1` had their previews under separate numbers, `X.Y.Z-preview.YYYYMMDD.N`.
  - The marks install nothing. Built-in updates stay off, and a consumer gets a version only through its own catalog pin of the version, byte count and SHA-256.
- **`verify` (`Verify source and version`):** checks `GITHUB_RUN_ATTEMPT=1` and the dispatch inputs (`CHANNEL`, `VERSION`, `SOURCE_SHA`, `UPSTREAM_TAG`, `UPSTREAM_SHA`). For `preview` it confirms the `main` tip, the upstream stable release and the commit ancestry, refuses a used version and requires a higher one than any before. For `stable` it requires a published immutable pre-release at `SOURCE_SHA` that is higher than the latest stable release, then downloads it and verifies the checksum, the provenance and the release evidence. Reviewers compare the first step's logged `env` against the authorized dispatcher's prior `Release dispatch request:` comment on the repository's release tracking issue.
- **`build` (`preview` only):** builds and tests one archive (`linux-x64.sh`, `check-linux-x64.sh`, `smoke-cli-archive.ts`) and records exact source SHA, asset name, byte count, and SHA-256 digest before `publish` waits for approval in `lazurio-chat-release`.
- **`publish` (`preview` only):** runs only after independent approval in `lazurio-chat-release` (`LAZURIO_CHAT_RELEASE_CONTROL=reviewed-v1`, `LAZURIO_RELEASE_APP_ID`, secret `LAZURIO_RELEASE_APP_PRIVATE_KEY`). It rechecks `main` and the version, verifies the downloaded artifact by exact artifact ID, byte count, and SHA-256 without rebuilding or repacking, attests and verifies provenance from `Lazurio/lazurio-chat/.github/workflows/lazurio-release.yml@refs/heads/main`, mints a scoped token from the dedicated release App, creates the tag, and publishes the immutable pre-release.
- **`promote` (`Mark the pre-release as stable`, `stable` only):** runs only after a new independent approval in the same environment. Before approving, the independent reviewer must explicitly verify that the prior `Release dispatch request:` cites passing independent QA evidence for this exact archive (installation, upgrade from the previous signed version and return to it, both with data intact, rejection of swapped publishers, and cross-distribution isolation) together with explicit stable release authorization, in addition to verifying the `Verify source and version` log. It then rechecks the pre-release and marks it as stable and latest with the release App's token.
