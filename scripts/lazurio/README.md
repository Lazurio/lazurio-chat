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

The template is outside the workflow directory and its build condition is false. No publication or signer is established. Require separate approval of public source, project CI, the release and the following exact contract before activation.

- Repository `Lazurio/lazurio-chat` (1506094744), stable distribution `beta`, slot `t3-beta`, proposed tag `chat-v{version}` and asset `lazurio-chat-{version}-linux-x64.tar.gz`.
- Repository attestation for the final archive by `Lazurio/lazurio-chat/.github/workflows/lazurio-release.yml`. Require the reviewed source SHA, byte count and SHA-256 in the consumer. Reject other publishers even at the same version.
- Require a dedicated release GitHub App installed solely on this repository with contents write and metadata read. Protect main and the tag pattern. Only that App may create release tags. Verify its actual ID and installation before configuring the protected release environment. Never reuse another publisher's credentials.
- Require independent approval before provenance and again before publication. Review the attested bytes in isolation, including update and recovery within this distribution, and set the approved digest for that run only. The template's environment and variable names are proposals. Verify runner prerequisites, action pins and repository controls again before any activation.
