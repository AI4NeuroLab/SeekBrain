# Release procedure

The default build is private to the checked-out machine until you push to a remote. Never include API keys, local experiment data, histories or private launchers in the checkout. The website is maintained in its own repository.

## Local validation

Use Node 24.22.1 and npm from that release. Start with a clean checkout. Install development dependencies with `npm ci` and `npm --prefix web ci`. Each binary is built on its own native OS and architecture.

```bash
npm run audit:opensource
npm run typecheck
npm run test:release
npm run web:build
npm run pack:check
node scripts/build-release.mjs --output releases/local
node scripts/collect-release.mjs releases/local --allow-partial
python3 scripts/prepare-mirror.py releases/local --preview releases/preview
SEEKBRAIN_TEST_RELEASE_DIR="$PWD/releases/local" node --test tests/release-installer.mjs
```

The preview contains domestic bootstrap files. The archives in `releases/local` are common to both channels. A partial manifest cannot be published. Keep build outputs outside the tracked tree or under `releases/`.

## Stable release

1. Update the root and Web versions and lockfiles, the help fixture and release notes. Keep the Pi fork and workflow schema versions independent.
2. Verify the Node, Python, PortableGit and platform wheel pack hashes in `release/targets.json`. The existing science archive ID is retained across app upgrades. When dependencies or the bundled JLD2 helper change, provision a newly identified pack, check its licenses and update the pins before building. Check the PortableGit file under the ModelScope mirror's `upstream/` when changing its version.
3. Review the clean source changes before publishing. The GitHub workflow runs builds for branches under `release/` and on manual dispatch. A manual run with Publish unchecked validates all five targets without creating a Release.
4. To publish, dispatch **SeekBrain release** from reviewed `main` and enable Publish. The job uses the repository secret `MODELSCOPE_TOKEN` and the workflow's GitHub token. It creates a new draft, stages the mirror files, publishes GitHub and finally advances the domestic installer and version pointer. Existing tags are preserved.
5. Verify both channels' version files, checksums and fresh installation. Publish the website update after both channels are available.

If staging fails, leave the previous version live and inspect the draft and workflow artifacts. If only activation fails after GitHub publication, recover from the same verified artifacts. Check the mirror's versioned files against SHA256SUMS before running `python scripts/prepare-mirror.py releases/ci --publish activate` with modelscope-hub 0.6.1 and an authorized token in the environment.
