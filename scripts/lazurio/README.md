# Linux x64 package

Use a fresh disposable Ubuntu x64 tree. Version stamping edits four manifests. Use the root Node and pnpm versions, frozen dependencies with install scripts disabled, Rust with Cargo, Python 3 with PyYAML, patchelf and bubblewrap. Set `NODE_LICENSE` to the LICENSE from that exact Node distribution if it is outside the standard tarball layout.

```sh
pnpm install --frozen-lockfile --ignore-scripts
bash scripts/lazurio/linux-x64.sh 0.1.17-lazurio.1
bash scripts/lazurio/check-linux-x64.sh 0.1.17-lazurio.1
```

This example version is a test input. The output under `release-cli/` is unsigned. The inner directory and executable retain the installer protocol. The check runs the packaged CLI with a temporary home, isolated network and recording substitutes for systemd. It does not test a real restart. Keep managed updates off and use only the selected distribution's data root. A sensitive policy with `limits.sessionApprovals` currently fails validation.

The optional archive flag uses the installed Linux dependencies from the lockfile instead of resolving ranges again. It rejects conflicting versions when flattening. Revisit this adapter when upstream supports locked staging. This package omits the Cursor SDK and its exclusive dependencies pending redistribution clearance. It does not offer Grok Build. Saved instances remain unavailable for existing threads. Keep the license notices and review redistribution rights before distribution.

## Release proposal only

The disabled template lives outside the workflow directory. Its first job has a literal false guard. Source publication, CI, activation and the release require separate approval.

- The proposed publisher is `Lazurio/lazurio-chat` (1506094744), distribution `beta`, slot `t3-beta`. Use `chat-v{version}` and `lazurio-chat-{version}-linux-x64.tar.gz`. Keep the inner `t3` launcher layout. The built-in updater still expects different names and must stay off.
- `verify` must appear as **Verify source and version**. Compare its first run step's logged `VERSION`, `SOURCE_SHA`, `UPSTREAM_TAG` and `UPSTREAM_SHA` with the authorized dispatcher's prior `Release dispatch request:` for this repository and current main. Reject a mismatch, a reused version or a rerun.
- `build` tests one archive. Review the source, filename, byte count and SHA-256 from this run before approving `publish`. The protected `lazurio-chat-release` environment must allow only main, require independent approval and prevent self-review. It gates both attestation and publication. Use `LAZURIO_CHAT_RELEASE_CONTROL=reviewed-v1`, `LAZURIO_RELEASE_APP_ID` and the environment secret `LAZURIO_RELEASE_APP_PRIVATE_KEY`.
- After approval, recheck the source and verify the same artifact by ID and digest. Require repository provenance from `Lazurio/lazurio-chat/.github/workflows/lazurio-release.yml` at that SHA. Compare the source, size and digest in the consumer. Reject other publishers even at the same version.
- Publication remains blocked before tag creation. Before activation, replace the explicit stop with a check that requires independent approval of QA evidence for the exact signed packages of both distributions. Test installation, upgrade, rejection of swapped publishers and recovery within each distribution with data intact. Never rebuild or repack between approval, attestation and release.
- Verify the dedicated GitHub App ID, installation limited to this repository (contents write, metadata read), protected main and release tags, immutable releases, runner prerequisites and action pins. Only this App may create release tags. Never reuse another publisher's credentials.
