import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const systemdDir = join(homedir(), ".config/systemd/user");
const stateDir = join(homedir(), ".local/share/datsumi-release");
const servicePath = join(systemdDir, "datsumi-release-watch.service");
const timerPath = join(systemdDir, "datsumi-release-watch.timer");
const uninstall = process.argv.includes("--uninstall");

function systemctl(...args) {
  execFileSync("systemctl", ["--user", ...args], { stdio: "inherit" });
}

if (uninstall) {
  try {
    systemctl("disable", "--now", "datsumi-release-watch.timer");
  } catch {
    /* Already disabled or absent. */
  }
  rmSync(timerPath, { force: true });
  rmSync(servicePath, { force: true });
  systemctl("daemon-reload");
  console.log("Removed datsumi-release-watch systemd user service and timer.");
  process.exit(0);
}

mkdirSync(systemdDir, { recursive: true });
mkdirSync(stateDir, { recursive: true, mode: 0o700 });

const miseShim = join(homedir(), ".local/share/mise/shims/node");
const nodePath = execFileSync(
  "bash",
  ["-lc", `test -x "${miseShim}" && echo "${miseShim}" || command -v node`],
  { encoding: "utf8" },
).trim();
const lockPath = join(stateDir, "publish.lock");

const serviceUnit = `[Unit]
Description=Datsumi automatic release watcher and publisher
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
TimeoutStartSec=45min
WorkingDirectory=${root}
Environment=DATSUMI_RELEASE_DEBOUNCE_SECONDS=600
Environment=DATSUMI_SKIP_MARKETPLACE_UPLOAD=1
ExecStart=/usr/bin/flock -n ${lockPath} ${nodePath} ${join(root, "scripts/auto-release.mjs")}
`;

const timerUnit = `[Unit]
Description=Poll Datsumi main branch for merged PRs to publish

[Timer]
OnBootSec=2min
OnUnitActiveSec=2min
Persistent=true
Unit=datsumi-release-watch.service

[Install]
WantedBy=timers.target
`;

writeFileSync(servicePath, serviceUnit, { mode: 0o644 });
writeFileSync(timerPath, timerUnit, { mode: 0o644 });

systemctl("daemon-reload");
systemctl("enable", "--now", "datsumi-release-watch.timer");
console.log("Installed and enabled datsumi-release-watch.timer.");
console.log("Service:", servicePath);
console.log("Timer:  ", timerPath);
console.log("Logs:    journalctl --user -u datsumi-release-watch.service -f");
