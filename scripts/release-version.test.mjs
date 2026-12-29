import { expect, test } from "vitest";

import {
  bumpVersion,
  classifyCommit,
  compareVersions,
  debounceRemainingSeconds,
  planRelease,
  prependChangelog,
} from "./release-version.mjs";

test("bumps versions using conventional commit semantics", () => {
  expect(bumpVersion("0.1.4", "patch")).toBe("0.1.5");
  expect(bumpVersion("0.1.4", "minor")).toBe("0.2.0");
  expect(bumpVersion("0.1.4", "major")).toBe("1.0.0");
  expect(compareVersions("0.1.4", "0.2.0")).toBeLessThan(0);
  expect(compareVersions("0.2.0", "0.2.0")).toBe(0);
});

test("classifies conventional commit titles and breaking changes", () => {
  expect(classifyCommit({ subject: "fix: correct query pagination" }).bump).toBe("patch");
  expect(classifyCommit({ subject: "feat(grid): add keyboard navigation" }).bump).toBe("minor");
  expect(classifyCommit({ subject: "feat!: change connection format" }).bump).toBe("major");
  expect(
    classifyCommit({
      subject: "refactor: update storage",
      body: "BREAKING CHANGE: connection format changed",
    }).bump,
  ).toBe("major");
  expect(classifyCommit({ subject: "docs: improve troubleshooting" }).bump).toBe("none");
  expect(classifyCommit({ subject: "chore: update development tools" }).bump).toBe("none");
  expect(classifyCommit({ subject: "perf: speed up grid copy" }).bump).toBe("patch");
});

test("skips release commits to prevent publishing loops", () => {
  expect(
    classifyCommit({ subject: "release: v0.2.0", files: ["apps/extension/package.json"] }),
  ).toMatchObject({ bump: "none", skipRelease: true, includeInChangelog: false });
  expect(
    classifyCommit({
      subject: "feat: internal [skip release]",
      files: ["apps/extension/src/extension.ts"],
    }),
  ).toMatchObject({ bump: "none", skipRelease: true });
});

test("extracts PR titles from GitHub merge commits", () => {
  const result = classifyCommit({
    subject: "Merge pull request #11 from Mahdere2/fix/grid-next-page",
    body: "\nfeat: page down from the last result row with the Down Arrow key\n",
  });
  expect(result.bump).toBe("minor");
  expect(result.description).toBe(
    "Page down from the last result row with the Down Arrow key (#11)",
  );
});

test("falls back to touched files for non-conventional commits", () => {
  expect(
    classifyCommit({
      subject: "Handle empty cells cleanly",
      files: ["apps/webview/src/app/DataGrid.tsx"],
    }).bump,
  ).toBe("patch");
  expect(
    classifyCommit({
      subject: "Update troubleshooting guide",
      files: ["docs/getting-started.md"],
    }).bump,
  ).toBe("none");
});

test("plans a combined release with deduplicated changelog entries", () => {
  const plan = planRelease("0.1.4", [
    { subject: "chore: update dev tooling", files: ["package.json"] },
    { subject: "docs: document empty query results (#10)", files: ["docs/getting-started.md"] },
    {
      subject: "feat: page down from the last result row with the Down Arrow key (#11)",
      files: ["apps/webview/src/app/DataGrid.tsx"],
    },
  ]);
  expect(plan).toEqual({
    shouldRelease: true,
    bump: "minor",
    nextVersion: "0.2.0",
    entries: [
      "Document empty query results (#10)",
      "Page down from the last result row with the Down Arrow key (#11)",
    ],
  });

  const docsOnly = planRelease("0.1.4", [
    { subject: "docs: improve troubleshooting", files: ["docs/getting-started.md"] },
    { subject: "chore: tidy scripts", files: ["scripts/auto-release.mjs"] },
  ]);
  expect(docsOnly.shouldRelease).toBe(false);
});

test("prepends formatted changelog sections and rejects duplicate versions", () => {
  const existing = "# Changelog\n\n## 0.1.4 — 2026-12-22\n\n- Previous item.\n";
  const updated = prependChangelog(existing, "0.2.0", "2026-12-29", [
    "Page down from the last result row with the Down Arrow key (#11)",
  ]);
  expect(updated).toBe(
    "# Changelog\n\n## 0.2.0 — 2026-12-29\n\n- Page down from the last result row with the Down Arrow key (#11).\n\n## 0.1.4 — 2026-12-22\n\n- Previous item.\n",
  );
  expect(() => prependChangelog(updated, "0.2.0", "2026-12-29", ["Duplicate"])).toThrow(
    /already contains/i,
  );
});

test("calculates remaining debounce cooldown cleanly", () => {
  expect(debounceRemainingSeconds(1000, 1120, 600)).toBe(480);
  expect(debounceRemainingSeconds(1000, 1700, 600)).toBe(0);
  expect(debounceRemainingSeconds(1000, 1005, 0)).toBe(0);
});
