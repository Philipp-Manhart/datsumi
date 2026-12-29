import { mkdir, access } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

import { chromium } from "playwright-core";

// Use a dedicated profile. Never load a personal browser profile or export cookies.
const profile = join(homedir(), ".local/share/datsumi-publisher");
const dashboard = "https://marketplace.visualstudio.com/manage/publishers/philipp-manhart";

export async function assertMarketplaceReady(nextVersion) {
  if (!/^\d+\.\d+\.\d+$/.test(nextVersion)) throw new Error("Invalid version");
  await access(profile).catch(() => {
    throw new Error("Marketplace session missing. Run bun run marketplace:login first.");
  });
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    locale: "en-US",
    acceptDownloads: false,
    chromiumSandbox: true,
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(dashboard, { waitUntil: "domcontentloaded" });
    const row = page
      .locator('[role="row"]')
      .filter({ hasText: "Datsumi — SQL & NoSQL Database Client" });
    const menu = row.locator('button[aria-label="More Actions..."]');
    try {
      await menu.waitFor({ state: "attached", timeout: 45000 });
    } catch (error) {
      throw new Error(
        "Marketplace session expired or dashboard unavailable. Run bun run marketplace:login to sign in again.",
        { cause: error },
      );
    }
    if (page.url().split(/[?#]/)[0] !== dashboard) {
      throw new Error("Unexpected publisher page; run bun run marketplace:login to refresh login.");
    }
    const listing = await row.innerText();
    if (/failed|rejected/i.test(listing)) throw new Error("Check Marketplace validation errors.");
    const versions = listing.match(/\d+\.\d+\.\d+/g) ?? [];
    if (versions.includes(nextVersion)) {
      throw new Error(`Marketplace already lists ${nextVersion}. Refusing duplicate upload.`);
    }
    if (versions.length !== 1 || /verifying/i.test(listing)) {
      throw new Error("Check pending Marketplace submissions before uploading.");
    }
    return { currentVersion: versions[0] };
  } finally {
    await context.close();
  }
}

export async function marketplace(file, version, verifySession = false) {
  const login = !file && !verifySession && !version;
  if (login) await mkdir(profile, { recursive: true, mode: 0o700 });
  else
    await access(profile).catch(() => {
      throw new Error("Run bun run marketplace:login first.");
    });
  const hasDisplay = Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY);
  const context = await chromium.launchPersistentContext(profile, {
    headless: !login && (!file || !hasDisplay),
    locale: "en-US",
    acceptDownloads: false,
    chromiumSandbox: true,
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(dashboard, { waitUntil: "domcontentloaded" });
    const row = page
      .locator('[role="row"]')
      .filter({ hasText: "Datsumi — SQL & NoSQL Database Client" });
    const menu = row.locator('button[aria-label="More Actions..."]');
    await menu.waitFor({ state: "attached", timeout: login ? 600000 : 45000 });
    function verifyPage() {
      if (page.url().split(/[?#]/)[0] !== dashboard) throw new Error("Unexpected publisher page");
    }
    verifyPage();
    if (version) {
      if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Invalid version");
      const listing = await row.innerText();
      if (/failed|rejected/i.test(listing)) throw new Error("Check Marketplace validation errors.");
      const versions = listing.match(/\d+\.\d+\.\d+/g) ?? [];
      if (versions.includes(version)) {
        console.log(
          "Marketplace already lists",
          version,
          /verifying/i.test(listing) ? "under review. No upload." : "on the dashboard. No upload.",
        );
        return;
      }
      if (!file) throw new Error("Version absent from dashboard. Found " + versions.join(", "));
      if (versions.length !== 1 || /verifying/i.test(listing))
        throw new Error("Check pending Marketplace submissions before uploading.");
    }
    if (!file) {
      console.log(login ? "Checking saved session…" : "Publisher login verified.");
      return;
    }
    const target = new RegExp("(?<![0-9.])" + version.replaceAll(".", "\\.") + "(?![0-9.])");
    await row.hover();
    await menu.click();
    await page.getByRole("menuitem", { name: "Update", exact: true }).click();
    verifyPage();
    await page.locator("input#file-upload").setInputFiles(file);
    await page.getByText(basename(file), { exact: false }).first().waitFor();
    verifyPage();
    const upload = page.getByRole("button", { name: "Upload", exact: true });
    page.on("response", (response) => {
      if (response.request().method() === "POST" || response.request().method() === "PUT")
        console.log("Marketplace browser request", response.request().method(), response.status());
    });
    console.log("Submitting", basename(file));
    await upload.click();
    try {
      await row.filter({ hasText: target }).waitFor({ timeout: 90000 });
    } catch (error) {
      // A stale dashboard can outlive the upload. Never retry a write on timeout.
      console.log("Checking submission in a fresh tab.");
      const fresh = await context.newPage();
      await fresh.goto(dashboard, { waitUntil: "domcontentloaded" });
      const updated = fresh
        .locator('[role="row"]')
        .filter({ hasText: "Datsumi — SQL & NoSQL Database Client" })
        .filter({ hasText: target });
      if (
        !(await updated.waitFor({ timeout: 30000 }).then(
          () => true,
          () => false,
        ))
      )
        throw new Error("Submission unconfirmed. Inspect publisher management before retrying.", {
          cause: error,
        });
    }
    console.log("Marketplace dashboard shows", version);
  } finally {
    await context.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === "--status" && process.argv[3])
    await marketplace(undefined, process.argv[3]);
  else {
    await marketplace();
    await marketplace(undefined, undefined, true);
  }
}
