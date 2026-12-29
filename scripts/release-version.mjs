const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const CONVENTIONAL = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i;
const MERGE_PR = /^Merge pull request #(\d+) from /;
const RELEASE_COMMIT = /^release:\s*v?\d+\.\d+\.\d+/i;
const SKIP_RELEASE = /\[skip release\]/i;
const BREAKING_FOOTER = /^BREAKING[ -]CHANGE:\s*/m;

const BUMP_RANK = {
  none: 0,
  patch: 1,
  minor: 2,
  major: 3,
};

const PATCH_TYPES = new Set(["fix", "perf", "revert", "security"]);
const NON_RELEASE_TYPES = new Set(["build", "chore", "ci", "docs", "refactor", "style", "test"]);

export function parseVersion(version) {
  const match = SEMVER.exec(String(version ?? "").trim());
  if (!match) throw new Error(`Invalid semantic version: ${version}`);
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  };
}

export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  return left.patch - right.patch;
}

export function bumpVersion(currentVersion, bump) {
  const { major, minor, patch } = parseVersion(currentVersion);
  if (bump === "major") return `${major + 1}.0.0`;
  if (bump === "minor") return `${major}.${minor + 1}.0`;
  if (bump === "patch") return `${major}.${minor}.${patch + 1}`;
  throw new Error(`Unsupported version bump: ${bump}`);
}

export function isRuntimeProductFile(filePath) {
  const file = String(filePath ?? "").replaceAll("\\", "/");
  if (!file) return false;
  if (/(^|\/)(test|tests|__tests__)\//.test(file)) return false;
  if (/\.test\.[cm]?[jt]sx?$/.test(file)) return false;
  if (file === "apps/extension/CHANGELOG.md" || file === "apps/extension/README.md") return false;
  if (file.startsWith("apps/extension/")) return true;
  if (file.startsWith("apps/webview/")) return true;
  if (file.startsWith("packages/")) return true;
  return false;
}

function effectiveSubject(subject, body) {
  const cleanSubject = String(subject ?? "").trim();
  const mergeMatch = MERGE_PR.exec(cleanSubject);
  if (!mergeMatch) return cleanSubject;
  const firstBodyLine = String(body ?? "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstBodyLine) return cleanSubject;
  const prRef = `(#${mergeMatch[1]})`;
  return firstBodyLine.includes(prRef) ? firstBodyLine : `${firstBodyLine} ${prRef}`;
}

function formatEntry(description) {
  const trimmed = description.trim();
  if (!trimmed) return "";
  return trimmed[0].toUpperCase() + trimmed.slice(1);
}

export function classifyCommit({ subject, body = "", files = [] }) {
  const rawSubject = String(subject ?? "").trim();
  const rawBody = String(body ?? "");
  if (
    RELEASE_COMMIT.test(rawSubject) ||
    SKIP_RELEASE.test(rawSubject) ||
    SKIP_RELEASE.test(rawBody)
  ) {
    return {
      bump: "none",
      type: "release",
      description: rawSubject,
      includeInChangelog: false,
      skipRelease: true,
    };
  }

  const resolved = effectiveSubject(rawSubject, rawBody);
  const breaking = BREAKING_FOOTER.test(rawBody);
  const match = CONVENTIONAL.exec(resolved);

  if (match) {
    const type = match[1].toLowerCase();
    const isBreaking = Boolean(match[3]) || breaking;
    const description = formatEntry(match[4]);

    if (isBreaking) {
      return {
        bump: "major",
        type,
        description,
        includeInChangelog: true,
        skipRelease: false,
      };
    }
    if (type === "feat") {
      return {
        bump: "minor",
        type,
        description,
        includeInChangelog: true,
        skipRelease: false,
      };
    }
    if (PATCH_TYPES.has(type)) {
      return {
        bump: "patch",
        type,
        description,
        includeInChangelog: true,
        skipRelease: false,
      };
    }
    if (NON_RELEASE_TYPES.has(type)) {
      return {
        bump: "none",
        type,
        description,
        includeInChangelog: type === "docs",
        skipRelease: false,
      };
    }
  }

  const touchesProduct = Array.isArray(files) && files.some(isRuntimeProductFile);
  if (breaking) {
    return {
      bump: "major",
      type: "breaking",
      description: formatEntry(resolved),
      includeInChangelog: true,
      skipRelease: false,
    };
  }
  return {
    bump: touchesProduct ? "patch" : "none",
    type: "other",
    description: formatEntry(resolved),
    includeInChangelog: touchesProduct,
    skipRelease: false,
  };
}

export function planRelease(currentVersion, commits) {
  parseVersion(currentVersion);
  let bump = "none";
  const entries = [];
  const seen = new Set();

  for (const commit of commits) {
    const classified = classifyCommit(commit);
    if (BUMP_RANK[classified.bump] > BUMP_RANK[bump]) {
      bump = classified.bump;
    }
    if (classified.includeInChangelog && classified.description) {
      const key = classified.description.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        entries.push(classified.description);
      }
    }
  }

  if (bump === "none") {
    return {
      shouldRelease: false,
      bump: "none",
      nextVersion: null,
      entries: [],
    };
  }

  const nextVersion = bumpVersion(currentVersion, bump);
  return {
    shouldRelease: true,
    bump,
    nextVersion,
    entries: entries.length ? entries : [`Release Datsumi ${nextVersion}.`],
  };
}

export function prependChangelog(existingChangelog, version, dateStr, entries) {
  parseVersion(version);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new Error(`Invalid changelog date: ${dateStr}`);
  }
  const heading = `## ${version} — ${dateStr}`;
  if (new RegExp(`^## ${version.replaceAll(".", "\\.")}\\b`, "m").test(existingChangelog)) {
    throw new Error(`Changelog already contains version ${version}.`);
  }
  const bullets = entries
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => `- ${entry.endsWith(".") ? entry : `${entry}.`}`);
  if (!bullets.length) {
    throw new Error("Changelog requires at least one entry.");
  }
  const section = `${heading}\n\n${bullets.join("\n")}\n\n`;
  if (/^# Changelog\r?\n\r?\n/.test(existingChangelog)) {
    return existingChangelog.replace(/^# Changelog\r?\n\r?\n/, `# Changelog\n\n${section}`);
  }
  return `# Changelog\n\n${section}${existingChangelog.trimStart()}`;
}

export function debounceRemainingSeconds(headCommitTimestampSec, nowSec, debounceSeconds) {
  const windowSec = Math.max(0, Number(debounceSeconds) || 0);
  if (windowSec === 0) return 0;
  const elapsed = Math.max(0, Number(nowSec) - Number(headCommitTimestampSec));
  return Math.max(0, Math.ceil(windowSec - elapsed));
}
