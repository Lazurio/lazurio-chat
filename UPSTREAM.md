# Source provenance and updates

Lazurio Chat is an unofficial fork based on the T3 Code source code. T3 Tools, Inc. does not maintain or endorse this project. Follow the [project working rules](AGENTS.md) before acting.

## Reference for the current source

| Upstream field                                                                                       | Reference value                            |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Repository                                                                                           | `pingdotgg/t3code`                         |
| Stable release tag                                                                                   | `v0.1.18`                                  |
| [Source commit](https://github.com/pingdotgg/t3code/commit/54edf6af83e72fefa86c2977afdd762b9075101c) | `54edf6af83e72fefa86c2977afdd762b9075101c` |
| Tree                                                                                                 | `732fc286e637aad44fd2d3d35b6119b495330960` |
| Parent list, in order                                                                                | `5c6524073417bfa8456eb7e0cd3c0f6e41f031fd` |

These values identify the upstream reference only. They do not identify a project release or describe the contents of any project commit. Verify the actual project revision against the reference. Record the initial differences, including any application changes, using the same evidence as for an update.

## Verify the source and preserve history

1. Confirm the upstream owner and stable release. Exclude drafts and prereleases. Resolve the tag to its commit, following annotated tags if present. Compare the full commit ID, tree, and ordered parents with the source record. Resolve any discrepancy before continuing.
2. Start from complete upstream ancestry. Check for missing objects and verify the original commit IDs and parent relationships, including merges. Preserve authors, committers, and existing signatures. Record signature verification separately. Do not rewrite, squash, or re-sign inherited commits. Do not import branch or tag names from upstream or another distribution.
3. For an update, identify the previous upstream revision and the accepted project tip. Integrate the next stable commit while retaining both histories. Verify that the previous project tip and the new upstream commit are ancestors of the resulting tip, both before submission and after integration into the default branch. Stop if the repository rules would prevent preserving either history. On the update branch, make one merge commit whose parents are the previous project tip and then the upstream commit. Merge the pull request into `main` with a merge commit, never with a squash. A merge commit on `main` is reserved for this. Squash every other change.
4. Retain the [MIT License](LICENSE), copyright, attribution, [trademark policy](TRADEMARK.md), and applicable component notices. Check for changes to licenses and the scope of included material. Use independent branding. Inspect visible text, accessible labels, artwork, translations, generated assets, documentation, package metadata, and links. Carry the full MIT notice and a clear, plain-text statement of unofficial derivation in the repository README and every distributed copy. Keep factual attribution and technical compatibility identifiers distinct from public branding.

## Record the differences

For each candidate, attach a revision-specific record to the authorized review. Keep nonpublic evidence private. Record the source tags and commit IDs, the starting project revision if any, the common ancestor where applicable, the candidate commit and tree, and the verification date.

Compare the following pairs separately, using exact paths and file status with rename detection disabled. Count changed and removed upstream paths separately from project additions.

- Previous upstream to new upstream, to identify changes made upstream.
- Previous upstream to previous project tip, to inventory existing local changes.
- New upstream to candidate, to account for every remaining local change.
- Previous project tip to candidate, to show what changes for existing users.

For the initial comparison, use the initial source and candidate. Mark comparisons without a predecessor as inapplicable. For each local difference, record its origin, purpose, consumer, affected path, decision to keep, adapt, or remove it, test evidence, and removal condition. Include conflicts, manual resolutions, and interface changes that merged without a conflict. Recheck workflows, permissions requested by automation, install links, and update destinations before publishing any branch.

## Review an update

The review of an update covers what this project answers for, not the whole upstream release. It reads:

- every file that differs from the new upstream commit (`git diff --stat <new upstream commit> HEAD`), and every place where such a difference meets upstream code,
- how upstream changed what this project and its deployments rely on, also in files this project leaves alone: sign-in and access, the managed policy, what leaves the machine, the calls and files that other programs rely on, how the app updates itself, and database migrations,
- the record of the differences, with everything that changes for people.

A defect in any of these holds the update. Every other file must be byte for byte that of the upstream release. The reviewer checks that, does not read those files one by one, and names in the verdict what was left out.

A defect found there holds the update only when it makes something work worse for people than the version they use now. A defect that version has too is recorded as an issue. A deliberate change made upstream is taken as it is and listed. An Owner decides first only when it affects something this project relies on, or who can access what.

State this scope in the request for the review.

## Verify behavior and measure two successive updates

When authorized, compare a clean upstream baseline and the candidate under equivalent conditions. Record tool versions, cache state, dependency inputs, exact checks, expected and actual results, and reproducible evidence for each revision. Distinguish upstream failures from regressions and expected project differences.

Check formatting, lint, types, translations, targeted tests, and reproducible server and web builds. Right after the integration, also build and check the release package with `scripts/lazurio/linux-x64.sh` and `scripts/lazurio/check-linux-x64.sh`. CI does not build it, so a change in upstream's packaging steps shows only there. Start with isolated data. Test allowed and denied access, an allowed model, a task with a question and result, draft recovery after returning, and sign-out. Check the web interface in a browser and in its approved host. Test the visibility and limits of any cross-user indicator. A failed or skipped requirement must remain visible in the record.

Starting with an accepted working baseline, measure two consecutive stable updates, A to B and B to C. Start the second from the accepted result of the first, including its fixes. Keep scope and test conditions comparable. Record the base and result of each run, the files touched, conflicts, manual steps, and test evidence. Record any deviation. Repeating the same update does not count as the next one.

For each run, record UTC intervals from taking up the release through the first reproducible working build that passes the agreed checks. Include analysis, integration, manual fixes, test changes, and active diagnosis. If later verification finds a functional failure, include the repair and record the corrected revision. Report active development, unattended tool time, waiting, review, independent testing, and elapsed time separately. Report human effort in person-minutes, active agent work, and the combined time with overlapping intervals counted once. Compare each run separately with the aim of about three active development hours. Explain overruns, reduce unnecessary changes, and measure again without discarding earlier results.

## Keep publishers separate

Select the distribution by its verified identity before comparing versions. Keep each distribution's repository, release workflow, signer, channel, package names, tags, and mirrors separate. Never infer trust from a package name or a higher version, or accept a wildcard across publishers.

Before any separately authorized release, verify the expected source, artifact digest, and signing identity for each distribution. Test equal versions, a newer version in the other distribution, rejection of a mismatched publisher, an update within the selected distribution, and an update that does not start and returns to the previous version of that same distribution with data intact. Do not promise a return after the new version has started: an upstream release can change the database so that an earlier one refuses it, as between v0.1.17 and v0.1.18. A source update alone authorizes none of these publication or deployment actions.
