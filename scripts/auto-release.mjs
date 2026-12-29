import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { assertMarketplaceReady, marketplace } from "./marketplace.mjs";
import {
  compareVersions,
  debounceRemainingSeconds,
  planRelease,
  prependChangelog,
} from "./release-version.mjs";

const REPO = "Philipp-Manhart/datsumi";
const SSH_REMOTE = `git@github.com:${REPO}.git`;
const HTTPS_REMOTE = `https://github.com/${REPO}.git`;
const STATE_DIR = process.env.DATSUMI_RELEASE_HOME
  ? resolve(process.env.DATSUMI_RELEASE_HOME)
  : join(homedir(), ".local/share/datsumi-release");
const CHECKOUT_DIR = join(STATE_DIR, "checkout");
const STATE_FILE = join(STATE_DIR, "state.json");
const DEBOUNCE_SECONDS = Number(process.env.DATSUMI_RELEASE_DEBOUNCE_SECONDS ?? 600);

const args = new Set(process.argv.slice(2));
const NOW = args.has("--now");
const DRY_RUN = args.has("--dry-run");
const RETRY = args.has("--retry");

function log(...parts) {
  console.log(new Date().toISOString(), ...parts);
}

function notify(title, body, urgency = "normal") {
  spawnSync("notify-send", ["-u", urgency, "-a", "Datsumi Release", title, body], {
    stdio: "ignore",
  });
}

function readState() {
  try {
    return JSON.parse(readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeState(patch) {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const next = { ...readState(), ...patch, updatedAt: new Date().toISOString() };
  writeFileSync(STATE_FILE, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
  return next;
}

function git(gitArgs, cwd = CHECKOUT_DIR) {
  return execFileSync("git", gitArgs, { cwd, encoding: "utf8" }).trim();
}

function run(bin, binArgs, cwd = CHECKOUT_DIR, env = process.env) {
  execFileSync(bin, binArgs, { cwd, env, stdio: ["ignore", "inherit", "inherit"] });
}

function sanitizedTestEnv() {
  const env = { ...process.env, DATSUMI_TEST_HEADLESS: "1" };
  for (const key of ["GH_TOKEN", "GITHUB_TOKEN", "VSCE_PAT", "OVSX_PAT", "AZURE_DEVOPS_EXT_PAT"]) {
    delete env[key];
  }
  return env;
}

function remoteMainSha() {
  const output = execFileSync("git", ["ls-remote", HTTPS_REMOTE, "refs/heads/main"], {
    encoding: "utf8",
  }).trim();
  const [sha] = output.split(/\s+/);
  if (!/^[a-f0-9]{40}$/.test(sha ?? "")) {
    throw new Error(`Could not resolve remote main ref from ${HTTPS_REMOTE}`);
  }
  return sha;
}

function remoteHasTag(tag) {
  const output = execFileSync("git", ["ls-remote", HTTPS_REMOTE, `refs/tags/${tag}`], {
    encoding: "utf8",
  }).trim();
  return Boolean(output);
}

function remoteRefsMatch(tag, head, tagObject) {
  const lines = execFileSync(
    "git",
    ["ls-remote", HTTPS_REMOTE, "refs/heads/main", `refs/tags/${tag}`, `refs/tags/${tag}^{}`],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n")
    .filter(Boolean);
  const refs = new Map(lines.map((line) => line.split("\t").reverse()));
  return (
    refs.get("refs/heads/main") === head &&
    refs.get(`refs/tags/${tag}`) === tagObject &&
    (refs.get(`refs/tags/${tag}^{}`) ?? refs.get(`refs/tags/${tag}`)) === head
  );
}

function ensureCheckout() {
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  if (!existsSync(join(CHECKOUT_DIR, ".git"))) {
    log("Cloning isolated release checkout into", CHECKOUT_DIR);
    run("git", ["clone", "--origin", "origin", SSH_REMOTE, CHECKOUT_DIR], STATE_DIR);
  } else {
    git(["remote", "set-url", "origin", SSH_REMOTE]);
  }
  git(["fetch", "--prune", "--prune-tags", "origin"]);
  git(["checkout", "-B", "main", "origin/main"]);
  git(["reset", "--hard", "origin/main"]);
  git(["clean", "-fd"]);
  // Remove stale local release artifacts while preserving node_modules.
  rmSync(join(CHECKOUT_DIR, "test-results"), { recursive: true, force: true });
  const extDir = join(CHECKOUT_DIR, "apps/extension");
  for (const name of readdirSync(extDir)) {
    if (name.endsWith(".vsix") || name.endsWith(".vsix.sha256")) {
      rmSync(join(extDir, name), { force: true });
    }
  }
}

function collectCommitsSince(baseTag, headRef) {
  const shas = git(["rev-list", "--first-parent", "--reverse", `${baseTag}..${headRef}`])
    .split("\n")
    .filter(Boolean);
  return shas.map((sha) => {
    const subject = git(["show", "-s", "--format=%s", sha]);
    const body = git(["show", "-s", "--format=%b", sha]);
    const files = git([
      "diff-tree",
      "--no-commit-id",
      "--name-only",
      "-r",
      "-m",
      "--first-parent",
      sha,
    ])
      .split("\n")
      .filter(Boolean);
    return { sha, subject, body, files };
  });
}

function getGhRelease(tag) {
  return spawnSync("gh", ["release", "view", tag, "--repo", REPO, "--json", "assets,isDraft"], {
    encoding: "utf8",
  });
}

async function main() {
  const state = readState();
  const baseMainSha = remoteMainSha();

  if (!DRY_RUN) {
    if (state.lastProcessedSha === baseMainSha) {
      return;
    }
    if (state.failedSha === baseMainSha && !RETRY) {
      log(
        "Skipping failed main commit",
        baseMainSha.slice(0, 7),
        "— push a fix or run with --retry.",
      );
      return;
    }
  }

  ensureCheckout();

  const existingTagsOnHead = git(["tag", "--points-at", "HEAD", "--list", "v[0-9]*.[0-9]*.[0-9]*"])
    .split("\n")
    .filter(Boolean);
  if (existingTagsOnHead.length > 0) {
    log("HEAD is already tagged with", existingTagsOnHead.join(", "), "— nothing to release.");
    if (!DRY_RUN) writeState({ lastProcessedSha: baseMainSha });
    return;
  }

  const lastTag = git([
    "describe",
    "--tags",
    "--abbrev=0",
    "--match",
    "v[0-9]*.[0-9]*.[0-9]*",
    "HEAD",
  ]);
  const manifestPath = join(CHECKOUT_DIR, "apps/extension/package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const tagVersion = lastTag.slice(1);
  const currentVersion =
    compareVersions(manifest.version, tagVersion) >= 0 ? manifest.version : tagVersion;

  const commits = collectCommitsSince(lastTag, "HEAD");
  const plan = planRelease(currentVersion, commits);

  if (!plan.shouldRelease) {
    log(`No releasable commits since ${lastTag} (${commits.length} commits checked).`);
    if (!DRY_RUN) {
      writeState({ lastProcessedSha: baseMainSha, failedSha: null, failedReason: null });
    }
    return;
  }

  const headCommitTime = Number(git(["show", "-s", "--format=%ct", "HEAD"]));
  const remaining = NOW
    ? 0
    : debounceRemainingSeconds(headCommitTime, Math.floor(Date.now() / 1000), DEBOUNCE_SECONDS);

  if (DRY_RUN) {
    console.log(
      JSON.stringify(
        {
          baseMainSha,
          lastTag,
          currentVersion,
          commits: commits.map((commit) => ({
            sha: commit.sha.slice(0, 7),
            subject: commit.subject,
          })),
          plan,
          debounceRemainingSeconds: remaining,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (remaining > 0) {
    log(
      `Deferring release v${plan.nextVersion} for ${remaining}s to batch rapid merges on main (${baseMainSha.slice(0, 7)}).`,
    );
    return;
  }

  const nextVersion = plan.nextVersion;
  const tag = `v${nextVersion}`;
  log(`Starting automatic release ${tag} from ${baseMainSha.slice(0, 7)} (${plan.bump} bump).`);

  try {
    // Duplicate release and credential pre-flight checks before touching main.
    if (remoteHasTag(tag)) {
      throw new Error(`Remote tag ${tag} already exists. Refusing duplicate release.`);
    }
    const existingRelease = getGhRelease(tag);
    if (existingRelease.status === 0) {
      throw new Error(`GitHub release ${tag} already exists. Refusing duplicate release.`);
    }
    if (!/release not found/i.test(existingRelease.stderr)) {
      throw new Error(existingRelease.stderr.trim() || `Unable to query GitHub release ${tag}.`);
    }

    const readiness = await assertMarketplaceReady(nextVersion, CHECKOUT_DIR);
    log(
      `Marketplace pre-flight passed (current listing: ${readiness.currentVersion}, auth: ${readiness.authMode}).`,
    );

    // Prepare version bump and changelog commit in isolated checkout.
    manifest.version = nextVersion;
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");

    const changelogPath = join(CHECKOUT_DIR, "apps/extension/CHANGELOG.md");
    const today = new Date().toISOString().slice(0, 10);
    const updatedChangelog = prependChangelog(
      readFileSync(changelogPath, "utf8"),
      nextVersion,
      today,
      plan.entries,
    );
    writeFileSync(changelogPath, updatedChangelog);

    // Install dependencies and sync bun.lock workspace version so frozen-lockfile passes cleanly.
    run("bun", ["install", "--ignore-scripts"], CHECKOUT_DIR, sanitizedTestEnv());
    run("bun", ["run", "format"], CHECKOUT_DIR, sanitizedTestEnv());

    git(["add", "apps/extension/package.json", "apps/extension/CHANGELOG.md", "bun.lock"]);
    git(["commit", "-m", `release: ${tag}`]);
    const releaseCommit = git(["rev-parse", "HEAD"]);
    git(["tag", "-a", tag, "-m", `Datsumi ${nextVersion}`]);
    const tagObject = git(["rev-parse", `refs/tags/${tag}`]);

    // Run complete local release validation against the exact tagged commit with isolated env.
    run("bun", ["run", "release:check", "--linux-only"], CHECKOUT_DIR, sanitizedTestEnv());

    const resultsDir = join(CHECKOUT_DIR, "test-results");
    const latestRunDir = readdirSync(join(resultsDir, "release")).sort().at(-1);
    const reportPath = join(resultsDir, "release", latestRunDir, "report.json");
    const report = JSON.parse(readFileSync(reportPath, "utf8"));
    const artifactRel = `apps/extension/datsumi-${nextVersion}.vsix`;
    const artifactAbs = join(CHECKOUT_DIR, artifactRel);

    function verifyArtifact() {
      if (
        !report.localChecksPassed ||
        report.dirty ||
        report.commit !== releaseCommit ||
        report.artifact?.file !== artifactRel ||
        report.artifact?.sha256 !==
          createHash("sha256").update(readFileSync(artifactAbs)).digest("hex")
      ) {
        throw new Error("Release evidence does not match the tagged VSIX.");
      }
    }
    verifyArtifact();

    // Ensure origin/main has not advanced while tests ran.
    const currentRemoteMain = remoteMainSha();
    if (currentRemoteMain !== baseMainSha) {
      log(
        `origin/main moved (${baseMainSha.slice(0, 7)} -> ${currentRemoteMain.slice(0, 7)}) during validation; deferring to next run.`,
      );
      return;
    }

    // Push release commit and tag atomically.
    run("git", ["push", "--atomic", "origin", "main", `refs/tags/${tag}`], CHECKOUT_DIR);

    for (let attempt = 0; !remoteRefsMatch(tag, releaseCommit, tagObject); attempt++) {
      if (attempt >= 30) {
        throw new Error("GitHub did not confirm the pushed release commit and tag.");
      }
      // oxlint-disable-next-line no-await-in-loop -- Waiting for GitHub to reflect pushed refs.
      await delay(3000);
    }

    for (const step of report.steps) {
      step.command = step.command
        .replaceAll(CHECKOUT_DIR, "<repository>")
        .replaceAll(/\/tmp\/datsumi-release-[^/ ]+/g, "<temporary-directory>");
    }
    const publicReport = join(resultsDir, "report.json");
    writeFileSync(publicReport, JSON.stringify(report, null, 2) + "\n");

    run("bun", ["run", "publication:check", "--tag", tag], CHECKOUT_DIR);
    const evidence = JSON.parse(readFileSync(join(resultsDir, "publication.json"), "utf8"));
    if (
      !evidence.tagChecksPassed ||
      evidence.commit !== releaseCommit ||
      evidence.artifact?.sha256 !== report.artifact.sha256 ||
      !evidence.checks.publicDocumentation ||
      !evidence.checks.privateSecurityReporting
    ) {
      throw new Error("Publication checks did not pass for pushed release tag.");
    }

    verifyArtifact();

    const releaseNotes = plan.entries
      .map((entry) => `- ${entry.endsWith(".") ? entry : `${entry}.`}`)
      .join("\n");

    run(
      "gh",
      [
        "release",
        "create",
        tag,
        "--repo",
        REPO,
        "--verify-tag",
        "--title",
        `Datsumi ${nextVersion}`,
        "--notes",
        releaseNotes,
        artifactAbs,
        `${artifactAbs}.sha256`,
        publicReport,
        join(resultsDir, "result-benchmark.json"),
      ],
      CHECKOUT_DIR,
    );

    const published = JSON.parse(getGhRelease(tag).stdout);
    if (
      published.isDraft ||
      !published.assets.some(
        (asset) =>
          asset.name === `datsumi-${nextVersion}.vsix` &&
          asset.digest === `sha256:${report.artifact.sha256}`,
      )
    ) {
      throw new Error("GitHub release asset digest verification failed.");
    }
    log("GitHub release verified:", tag);

    verifyArtifact();
    await marketplace(artifactAbs, nextVersion, false, CHECKOUT_DIR);
    log("Marketplace submission confirmed:", tag);

    writeState({
      lastProcessedSha: releaseCommit,
      lastPublishedTag: tag,
      lastPublishedVersion: nextVersion,
      lastPublishedCommit: releaseCommit,
      failedSha: null,
      failedReason: null,
      failedAt: null,
    });

    notify(
      `Datsumi ${nextVersion} published`,
      process.env.DATSUMI_SKIP_MARKETPLACE_UPLOAD === "1"
        ? `GitHub release ${tag} verified. Marketplace Trusted Publishing workflow triggered.`
        : `GitHub release ${tag} verified and submitted to VS Code Marketplace.`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log("Automatic release failed:", message);
    writeState({
      failedSha: baseMainSha,
      failedReason: message,
      failedAt: new Date().toISOString(),
    });
    notify("Datsumi auto-release failed", message.slice(0, 200), "critical");
    process.exitCode = 1;
  }
}

await main();
