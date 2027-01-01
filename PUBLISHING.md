# Publish Datsumi

Datsumi is an MIT-licensed project. Build and verify the VSIX locally. The publish-only GitHub Actions workflow distributes the verified artifact from a published GitHub Release.

## Automatic releases on the maintainer’s Linux machine

Only enable local automation on a trusted machine. It runs repository code with your account permissions. Validation runs locally. Publishing a stable GitHub Release triggers the registry workflow.

### Option A: Automatic release after merging PRs to `main` (recommended)

Install the systemd user timer (`datsumi-release-watch.timer`). Every 2 minutes it checks `origin/main` in an isolated checkout at `~/.local/share/datsumi-release/checkout` (never modifying your working directory), batches rapid merges for 10 minutes, determines the next semantic version from conventional commit titles, runs the full local Linux release checks with token variables stripped, pushes the version commit and tag, publishes the verified GitHub Release, and sends a desktop notification.

When the GitHub Release is published, the publish-only workflow [publish-marketplace.yml](.github/workflows/publish-marketplace.yml) downloads the exact verified `.vsix`, checks its SHA-256 digest, and uploads it to the VS Code Marketplace using **Trusted Publishing (OIDC)** — no PATs, no expiring secrets, and no hosted CI on PRs or commits.

One-time setup:

1. In [Marketplace publisher management](https://marketplace.visualstudio.com/manage/publishers/philipp-manhart/trustedpublishing), create a Trusted Publishing policy for repository `Philipp-Manhart/datsumi` and workflow `publish-marketplace.yml`.
2. (Optional, for Cursor, Windsurf and VSCodium via Open VSX): sign in at [open-vsx.org](https://open-vsx.org) with GitHub, accept the Eclipse Open VSX Publisher Agreement, create the `philipp-manhart` namespace, and publish the first version with an Open VSX access token (`gh secret set OVSX_PAT`). Afterward, configure Open VSX Trusted Publishing for `Philipp-Manhart/datsumi` → `publish-marketplace.yml`, set repository variable `OPEN_VSX_TRUSTED_PUBLISHING=true`, and delete `OVSX_PAT`.
3. Install the local systemd watcher:

```sh
bun install --frozen-lockfile
bun run release:watch:install
```

Alternative local-only Marketplace CLI auth (if you remove `DATSUMI_SKIP_MARKETPLACE_UPLOAD=1` from the systemd unit): store a Marketplace PAT in `~/.local/share/datsumi-release/vsce-pat` (`chmod 600`), run `bun run --cwd apps/extension exec -- vsce login philipp-manhart`, or set `DATSUMI_VSCE_AUTH=azure-credential`.

Version bumps from commit or PR titles:

- `fix:`, `perf:`, `revert:`, `security:` → patch (`0.1.4` → `0.1.5`)
- `feat:` → minor (`0.1.4` → `0.2.0`)
- `feat!:` or `BREAKING CHANGE:` → major (`0.1.4` → `1.0.0`)
- `docs:`, `chore:`, `ci:`, `test:`, `refactor:`, `style:`, `build:` → no standalone release
- Non-conventional commits touching extension/webview/package runtime code → patch; docs/scripts only → no release

Useful commands:

```sh
bun run release:watch -- --dry-run   # preview next version without releasing
bun run release:watch -- --now       # release immediately without the 10-minute batch window
bun run release:watch -- --now --retry
journalctl --user -u datsumi-release-watch.service -f
bun run release:watch:uninstall      # disable and remove the systemd timer
```

### Option B: Automatic release from a manually pushed version tag

Only install the hook in a trusted checkout. Review the listing, changelog, scripts and version before pushing a release tag. Keep the checkout clean and unchanged until the job finishes. Use the tools below plus a signed-in GitHub CLI, systemd user services and flock.

```sh
bun install --frozen-lockfile
bunx playwright-core install chromium
bun run marketplace:login
# Check for an existing hook before installing
test ! -e .git/hooks/pre-push && install -m 755 scripts/pre-push .git/hooks/pre-push
```

Sign in with the Marketplace owner account and select **Stay signed in** if offered. The window closes when Datsumi appears. The dedicated browser profile in ~/.local/share/datsumi-publisher holds the session. Keep it private. Repeat login if the session expires. Delete that profile to remove the local session.

From clean main, a new stable version tag matching the extension manifest authorizes publication. For example, after committing the version and changelog for 1.2.3, run

```sh
git push origin main
git tag -a v1.2.3 -m "Datsumi 1.2.3"
git push origin v1.2.3
tail -f test-results/publish-v1.2.3.log
```

The local job waits for GitHub to confirm both refs, runs Linux-only release checks, verifies public documentation and private reporting, and creates a GitHub release. After checking the uploaded digest it opens a Chromium window and submits the same VSIX through Marketplace publisher management. Leave the desktop session running. Check a specific version without uploading with `node scripts/marketplace.mjs --status 1.2.3`. Microsoft validates the upload separately. Branch pushes, tag updates and deletions do not publish. No hosted CI runs. Remove the installed hook to disable automation.

If checks fail before GitHub release creation, fix the local environment and retry with `node scripts/publish-tag.mjs v1.2.3 "$(git rev-parse HEAD)"` at that same clean commit. If a release exists, check the Marketplace dashboard for a pending upload before using **Update** with the exact GitHub VSIX. Expired sessions and changes to Microsoft's UI can require this manual step. Never move a published tag.

## Manual publishing

Skip the hook when pushing a manually published tag with `git -c core.hooksPath=/dev/null push origin v1.2.3`. The manual approval record below is independent of the automated tag checks.

## 1. Validate a clean source commit

Install Node.js 24+, the Bun version in package.json, Docker Compose, OpenSSL, Python 3, and desktop VS Code. Native UI checks need a display; on headless Linux, use Xvfb. See docs/testing.md for environment details.

```sh
bun install --frozen-lockfile
bun run check
```

Review and commit the intended source, then run:

```sh
DATSUMI_TEST_HEADLESS=1 bun run release:check
```

The release command packages a fresh VSIX and records `localChecksPassed`, the source commit, exact artifact SHA-256, native/current/minimum installation evidence, UI checks, platform-artifact audit and benchmark results. It never labels these local checks as publication approval. No old VSIX download or upgrade baseline is required.

On Windows, use `$env:DATSUMI_TEST_HEADLESS="1"` in PowerShell before `bun run release:check`. Set VSCODE_EXECUTABLE to Code.exe or the full code.cmd path for a nonstandard installation. Linux x64 fetches checksum-pinned test tools/minimum VS Code automatically; other development platforms can use the documented trusted executable overrides. This does not affect extension end-user requirements.

## 2. Review the listing and public repository

The Marketplace page is **apps/extension/README.md**; the repository README has matching copy and repository-relative images. It states the actual supported engines, requirements, free MIT licensing, no Pro edition, and privacy behavior. `bun run screenshots` regenerates actual UI screenshots using an isolated synthetic database on Linux/X11; inspect them before committing. Never use production data or credentials. The package command sets explicit image/content base URLs for `apps/extension` inside the monorepo. Keep these options: vsce otherwise resolves relative images from the repository root. Package verification checks both Markdown screenshots and the HTML logo against the bundled PNG assets.

The extension identity is **philipp-manhart.datsumi**, display name **Datsumi — SQL & NoSQL Database Client**. Sign in to [Marketplace publisher management](https://marketplace.visualstudio.com/manage/publishers/) and confirm that you own **philipp-manhart** before publishing. Publisher ownership cannot be inferred from a package.json string or GitHub login. Resolve any name/identity issue before the first upload.

For the requested public repository, use GitHub repository Settings → General → Change repository visibility → Public when the source is ready. This command-line workflow does not silently change visibility. Check README, source, MIT license, privacy and support links anonymously. Then enable private vulnerability reporting in Settings → Code security and verify the Report a vulnerability form before announcing or uploading the extension. Do not use public issues for vulnerability details.

## 3. Record publication approval separately

Copy **publication-approval.example.json** to **publication-approval.json** (ignored by Git). Fill the exact commit and VSIX checksum from the successful local report, your reviewer name, and the publisher/listing checks after reviewing them; set approved to true only when that review is complete.

```sh
bun run publication:check
```

The command independently checks the local report, current commit, artifact checksum, anonymous public documentation, private-reporting status and explicit maintainer attestation. It writes test-results/publication.json. Pending account/public-repository setup is reported as pending, not mistaken for a failed database implementation. `--offline` can inspect the local evidence but cannot approve public links or security reporting.

Live cloud-account validation and extra native desktop/screen-reader feedback remain follow-up work in **TODO.md**. They do not require contributors to supply credentials or own several computers before contributing.

## 4. Upload the exact verified VSIX

The default package script creates a regular Marketplace release with no Preview label or pre-release channel flag. In publisher management choose **New extension → Visual Studio Code** for the first upload (or the existing extension's upload action afterward), and upload **apps/extension/datsumi-<version>.vsix** from the successful report. Confirm the regular release channel and the rendered README/images, then publish. Keep the checksum/report with the release. Do not rebuild between approval and upload.

Create a source tag and GitHub release pointing to that same commit, and attach the identical VSIX/checksum plus validation report. The manual checks do not publish. A custom domain and publisher verification badge are optional; they are not prerequisites for publishing this extension.

To publish a preview intentionally, use a distinct version, set the manifest Preview label, and package with `--pre-release`. Microsoft requires different version numbers for regular and pre-release uploads; an existing pre-release cannot be overwritten as a regular release with the same version.
