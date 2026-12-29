import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright-core";

const EXTENSION_ID = "philipp-manhart.datsumi";
const PUBLISHER = "philipp-manhart";
const DASHBOARD = `https://marketplace.visualstudio.com/manage/publishers/${PUBLISHER}`;
const PROFILE = join(homedir(), ".local/share/datsumi-publisher");
const PAT_FILE = join(homedir(), ".local/share/datsumi-release/vsce-pat");
const VSCE_STORE = join(homedir(), ".vsce");

function vsceBinary(cwd = process.cwd()) {
  const local = resolve(cwd, "apps/extension/node_modules/.bin/vsce");
  if (existsSync(local)) return local;
  const fallback = resolve(import.meta.dirname, "../apps/extension/node_modules/.bin/vsce");
  if (existsSync(fallback)) return fallback;
  throw new Error("Local @vscode/vsce binary not found. Run bun install --frozen-lockfile first.");
}

export function detectVsceAuth() {
  if (process.env.DATSUMI_VSCE_AUTH === "azure-credential") {
    return { mode: "azure-credential" };
  }
  if (existsSync(PAT_FILE)) {
    const pat = readFileSync(PAT_FILE, "utf8").trim();
    if (pat) return { mode: "pat-file", pat };
  }
  if (existsSync(VSCE_STORE)) {
    try {
      const store = JSON.parse(readFileSync(VSCE_STORE, "utf8"));
      if (store?.publishers?.some((entry) => entry?.name === PUBLISHER && entry?.pat)) {
        return { mode: "vsce-store" };
      }
    } catch {
      /* Ignore unreadable store and fall through. */
    }
  }
  return null;
}

export function queryPublicMarketplace(cwd = process.cwd()) {
  const raw = execFileSync(vsceBinary(cwd), ["show", EXTENSION_ID, "--json"], {
    cwd,
    encoding: "utf8",
  });
  const data = JSON.parse(raw);
  const versions = (data.versions ?? []).map((entry) => entry.version).filter(Boolean);
  return {
    currentVersion: versions[0] ?? null,
    versions,
  };
}

export async function assertMarketplaceReady(nextVersion, cwd = process.cwd()) {
  if (!/^\d+\.\d+\.\d+$/.test(nextVersion)) throw new Error("Invalid version");
  const publicListing = queryPublicMarketplace(cwd);
  if (publicListing.versions.includes(nextVersion)) {
    throw new Error(`Marketplace already lists ${nextVersion}. Refusing duplicate upload.`);
  }
  if (process.env.DATSUMI_SKIP_MARKETPLACE_UPLOAD === "1") {
    return { currentVersion: publicListing.currentVersion, authMode: "external" };
  }
  const auth = detectVsceAuth();
  if (!auth) {
    throw new Error(
      "Unattended Marketplace publishing requires vsce CLI auth (the web Upload button is gated by reCAPTCHA). Configure ~/.local/share/datsumi-release/vsce-pat, run `vsce login philipp-manhart`, set DATSUMI_VSCE_AUTH=azure-credential, or set DATSUMI_SKIP_MARKETPLACE_UPLOAD=1 if using Marketplace Trusted Publishing. See PUBLISHING.md.",
    );
  }
  return { currentVersion: publicListing.currentVersion, authMode: auth.mode };
}

export async function marketplace(file, version, verifySession = false, cwd = process.cwd()) {
  const login = !file && !verifySession && !version;
  if (!login && version && !file) {
    const publicListing = queryPublicMarketplace(cwd);
    if (publicListing.versions.includes(version)) {
      console.log("Marketplace already lists", version, "publicly. No upload.");
      return;
    }
    throw new Error(
      `Version ${version} is not live on Marketplace yet. Latest public version: ${publicListing.currentVersion ?? "none"}.`,
    );
  }

  if (file) {
    if (!/^\d+\.\d+\.\d+$/.test(String(version ?? ""))) throw new Error("Invalid version");
    if (process.env.DATSUMI_SKIP_MARKETPLACE_UPLOAD === "1") {
      console.log("Skipping local Marketplace upload (DATSUMI_SKIP_MARKETPLACE_UPLOAD=1).");
      return;
    }
    const auth = detectVsceAuth();
    if (!auth) {
      throw new Error(
        `Marketplace web upload is gated by reCAPTCHA and cannot be automated. Configure vsce CLI auth (see PUBLISHING.md) or upload ${file} manually at ${DASHBOARD}.`,
      );
    }
    const publishArgs = ["publish", "--packagePath", resolve(file), "--skip-duplicate"];
    const env = { ...process.env };
    if (auth.mode === "azure-credential") {
      publishArgs.push("--azure-credential");
    } else if (auth.mode === "pat-file") {
      env.VSCE_PAT = auth.pat;
    }
    console.log(`Publishing ${version} to VS Code Marketplace via vsce (${auth.mode})…`);
    execFileSync(vsceBinary(cwd), publishArgs, {
      cwd,
      env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    console.log("Marketplace CLI submission succeeded:", version);
    return;
  }

  // Interactive browser sign-in helper for inspecting publisher management manually.
  if (login) await mkdir(PROFILE, { recursive: true, mode: 0o700 });
  else
    await access(PROFILE).catch(() => {
      throw new Error("Run bun run marketplace:login first.");
    });
  const context = await chromium.launchPersistentContext(PROFILE, {
    headless: !login,
    locale: "en-US",
    acceptDownloads: false,
    chromiumSandbox: true,
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(DASHBOARD, { waitUntil: "domcontentloaded" });
    const row = page
      .locator('[role="row"]')
      .filter({ hasText: "Datsumi — SQL & NoSQL Database Client" });
    await row.locator('button[aria-label="More Actions..."]').waitFor({
      state: "attached",
      timeout: login ? 600000 : 45000,
    });
    if (page.url().split(/[?#]/)[0] !== DASHBOARD) throw new Error("Unexpected publisher page");
    console.log(login ? "Publisher browser session saved." : "Publisher browser session verified.");
  } finally {
    await context.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--status" && process.argv[3]) {
    await marketplace(undefined, process.argv[3]);
  } else {
    await marketplace();
    await marketplace(undefined, undefined, true);
  }
}
