const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { mkdirSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const vscode = require("vscode");
const { connect, delay } = require("./cdp.cjs");

function frameImage(rawPath, outPath, { resizeWidth, padX = 76, padY = 66, radius = 14 } = {}) {
  const prePath = rawPath + ".pre.png";
  // Strip GNOME/Xwayland's pure-black outer compositor margin before rounding corners.
  const preArgs = [
    rawPath,
    "-bordercolor",
    "black",
    "-border",
    "1x1",
    "-fuzz",
    "2%",
    "-trim",
    "+repage",
    "-shave",
    "2x2",
  ];
  if (resizeWidth) preArgs.push("-resize", `${resizeWidth}x`);
  preArgs.push("+repage", prePath);
  execFileSync("magick", preArgs);

  const [w, h] = execFileSync("magick", ["identify", "-format", "%w %h", prePath], {
    encoding: "utf8",
  })
    .trim()
    .split(" ")
    .map(Number);

  const canvasW = w + padX * 2;
  const canvasH = h + padY * 2;
  const maskPath = rawPath + ".mask.png";
  const roundedPath = rawPath + ".rounded.png";

  // Clip out X11 black window corners with a crisp rounded-rectangle alpha mask.
  execFileSync("magick", [
    "-size",
    `${w}x${h}`,
    "xc:none",
    "-fill",
    "white",
    "-draw",
    `roundrectangle 0,0,${w - 1},${h - 1},${radius},${radius}`,
    maskPath,
  ]);

  execFileSync("magick", [
    prePath,
    maskPath,
    "-alpha",
    "set",
    "-compose",
    "DstIn",
    "-composite",
    "-fill",
    "none",
    "-stroke",
    "rgba(161,232,207,0.28)",
    "-strokewidth",
    "1.5",
    "-draw",
    `roundrectangle 1,1,${w - 2},${h - 2},${radius},${radius}`,
    roundedPath,
  ]);

  // Composite the rounded Catppuccin window onto a Datsumi teal-to-mint backdrop with soft elevation.
  execFileSync("magick", [
    "-size",
    `${canvasW}x${canvasH}`,
    "-define",
    "gradient:angle=135",
    "gradient:#1f5c60-#7fd0be",
    "(",
    roundedPath,
    "(",
    "+clone",
    "-background",
    "#0d1f24",
    "-shadow",
    "55x16+0+10",
    ")",
    "+swap",
    "-background",
    "none",
    "-layers",
    "merge",
    "+repage",
    ")",
    "-gravity",
    "center",
    "-compose",
    "Over",
    "-composite",
    outPath,
  ]);
}

exports.run = async () => {
  assert.equal(
    process.platform,
    "linux",
    "Automatic full-window capture requires Linux/X11 and ImageMagick import",
  );
  const extension = vscode.extensions.getExtension("philipp-manhart.datsumi");
  await extension.activate();
  await vscode.workspace
    .getConfiguration("window")
    .update("title", "Datsumi — Acme Analytics", vscode.ConfigurationTarget.Global);
  const path = join(process.env.DATSUMI_TEST_DIRECTORY, "workspace", "acme-analytics.sqlite");
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE plans(id INTEGER PRIMARY KEY, name TEXT, monthly_usd REAL, seats INTEGER);
CREATE TABLE customers(id INTEGER PRIMARY KEY, company TEXT, contact TEXT, email TEXT, region TEXT, plan_id INTEGER REFERENCES plans(id));
CREATE TABLE subscriptions(id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), plan_id INTEGER REFERENCES plans(id), status TEXT, mrr_usd REAL, renews_on TEXT);
CREATE TABLE products(id INTEGER PRIMARY KEY, sku TEXT, name TEXT, category TEXT, unit_price REAL);
CREATE TABLE orders(id INTEGER PRIMARY KEY, customer_id INTEGER REFERENCES customers(id), status TEXT, total_usd REAL, ordered_at TEXT);
CREATE TABLE order_items(order_id INTEGER REFERENCES orders(id), product_id INTEGER REFERENCES products(id), quantity INTEGER, unit_price REAL, PRIMARY KEY(order_id, product_id));

INSERT INTO plans VALUES
  (1, 'Starter', 49.00, 5),
  (2, 'Pro', 199.00, 25),
  (3, 'Enterprise', 799.00, 100);

INSERT INTO customers VALUES
  (1, 'Nordic Labs', 'Freja Lind', 'freja@nordiclabs.io', 'Europe', 3),
  (2, 'Kestrel Cloud', 'Devon Park', 'devon@kestrel.dev', 'North America', 3),
  (3, 'Vesper Studio', 'Mina Sato', 'mina@vesper.jp', 'APAC', 2),
  (4, 'Helios Data', 'Lukas Weber', 'lukas@heliosdata.de', 'Europe', 3),
  (5, 'Aurelia Bio', 'Clara Rossi', 'clara@aureliabio.eu', 'Europe', 2),
  (6, 'Solstice AI', 'Maya Patel', 'maya@solstice.ai', 'North America', 2),
  (7, 'Cinder Works', 'Noah Brooks', 'noah@cinderworks.co', 'North America', 1),
  (8, 'Driftline HQ', 'Hana Kim', 'hana@driftline.kr', 'APAC', 2);

INSERT INTO subscriptions VALUES
  (1, 1, 3, 'active', 799.00, '2027-02-01'),
  (2, 2, 3, 'active', 799.00, '2027-02-15'),
  (3, 3, 2, 'active', 199.00, '2027-01-28'),
  (4, 4, 3, 'active', 799.00, '2027-03-01'),
  (5, 5, 2, 'active', 199.00, '2027-02-10'),
  (6, 6, 2, 'trialing', 199.00, '2027-01-20'),
  (7, 7, 1, 'active', 49.00, '2027-02-05'),
  (8, 8, 2, 'active', 199.00, '2027-02-18');

INSERT INTO products VALUES
  (1, 'HW-KB01', 'Tactile Mechanical Keyboard', 'Peripherals', 149.00),
  (2, 'HW-MN04', 'Studio 4K Reference Display', 'Displays', 689.00),
  (3, 'HW-DK02', 'Thunderbolt 4 Pro Dock', 'Accessories', 229.00),
  (4, 'HW-AU09', 'Acoustic Studio Headphones', 'Audio', 319.00);

INSERT INTO orders VALUES
  (101, 1, 'paid', 1378.00, '2026-12-12'),
  (102, 1, 'shipped', 458.00, '2026-12-20'),
  (103, 2, 'paid', 1147.00, '2026-12-14'),
  (104, 3, 'paid', 689.00, '2026-12-18'),
  (105, 4, 'paid', 918.00, '2026-12-19'),
  (106, 5, 'shipped', 378.00, '2026-12-21'),
  (107, 6, 'paid', 548.00, '2026-12-23'),
  (108, 8, 'pending', 229.00, '2026-12-28'),
  (109, 2, 'paid', 319.00, '2026-12-29');

INSERT INTO order_items VALUES
  (101, 2, 2, 689.00),
  (102, 3, 2, 229.00),
  (103, 2, 1, 689.00),
  (103, 3, 2, 229.00),
  (104, 2, 1, 689.00),
  (105, 4, 2, 319.00),
  (105, 1, 2, 140.00),
  (106, 1, 1, 149.00),
  (106, 3, 1, 229.00),
  (107, 4, 1, 319.00),
  (107, 3, 1, 229.00),
  (108, 3, 1, 229.00),
  (109, 4, 1, 319.00);`);
  db.close();

  vscode.window.showQuickPick = async (items) => (await items)[0];
  const profile = await vscode.commands.executeCommand("datsumi.openSqlite", vscode.Uri.file(path));
  await vscode.commands.executeCommand("datsumi.connections.focus");
  await vscode.commands.executeCommand("workbench.action.closeAuxiliaryBar");
  await vscode.commands.executeCommand("datsumi.connections.focus");
  await vscode.commands.executeCommand("list.focusFirst");
  await vscode.commands.executeCommand("list.expand");

  const sqlPath = join(process.env.DATSUMI_TEST_DIRECTORY, "workspace", "revenue-by-account.sql");
  writeFileSync(
    sqlPath,
    `-- Monthly revenue & order summary by account
WITH order_totals AS (
  SELECT customer_id, COUNT(*) AS orders, ROUND(SUM(total_usd), 2) AS revenue
  FROM orders WHERE status != 'refunded' GROUP BY customer_id
)
SELECT c.company, p.name AS plan, c.region,
       COALESCE(o.orders, 0) AS orders,
       ROUND(s.mrr_usd + COALESCE(o.revenue, 0), 2) AS total_usd
FROM customers AS c
JOIN plans AS p ON p.id = c.plan_id
JOIN subscriptions AS s ON s.customer_id = c.id
LEFT JOIN order_totals AS o ON o.customer_id = c.id
ORDER BY total_usd DESC;`,
  );
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(sqlPath));
  await vscode.commands.executeCommand("datsumi.runQuery");
  await vscode.commands.executeCommand("datsumi.queryResults.focus");
  const cdp = await connect(Number(process.env.DATSUMI_TEST_DEBUG_PORT));
  const workbench = await cdp.find('Boolean(document.querySelector(".part.panel"))');
  const mid = Math.round(await cdp.evaluate(workbench, "window.innerHeight * 0.48"));
  const sash = await cdp.evaluate(
    workbench,
    `(()=>{
    const panel=document.querySelector('.part.panel').getBoundingClientRect();
    return [...document.querySelectorAll('.monaco-sash.horizontal')].map(s=>s.getBoundingClientRect()).filter(r=>r.width>200 && r.height>0).sort((a,b)=>Math.abs(a.top-panel.top)-Math.abs(b.top-panel.top)).map(r=>({x:r.left+r.width/2,y:r.top+r.height/2}))[0];
  })()`,
  );
  assert.ok(sash, "Find the real panel resize handle");
  await cdp.call(
    "Input.dispatchMouseEvent",
    { type: "mouseMoved", x: sash.x, y: sash.y },
    workbench,
  );
  await cdp.call(
    "Input.dispatchMouseEvent",
    { type: "mousePressed", x: sash.x, y: sash.y, button: "left", clickCount: 1 },
    workbench,
  );
  await cdp.call(
    "Input.dispatchMouseEvent",
    { type: "mouseMoved", x: sash.x, y: mid, button: "left", buttons: 1 },
    workbench,
  );
  await cdp.call(
    "Input.dispatchMouseEvent",
    { type: "mouseReleased", x: sash.x, y: mid, button: "left", clickCount: 1 },
    workbench,
  );
  await cdp.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 10, y: 10 }, workbench);
  await vscode.commands.executeCommand("notifications.clearAll");
  await delay(1200);
  const ids =
    execFileSync("xprop", ["-root", "_NET_CLIENT_LIST"], { encoding: "utf8" }).match(
      /0x[0-9a-f]+/g,
    ) || [];
  const matches = ids.filter((id) =>
    execFileSync("xprop", ["-id", id, "_NET_WM_NAME"], { encoding: "utf8" }).includes(
      "Datsumi — Acme Analytics",
    ),
  );
  assert.equal(matches.length, 1, "Capture only the isolated synthetic-data window");
  const output = process.env.DATSUMI_TEST_CAPTURE_DIR;
  mkdirSync(output, { recursive: true });

  const capture = (name) => {
    const raw = join(process.env.DATSUMI_TEST_DIRECTORY, `raw-${name}`);
    execFileSync("import", ["-window", matches[0], raw]);
    frameImage(raw, join(output, name), { padX: 76, padY: 66, radius: 14 });
  };

  capture("query-results.png");

  const frames = [];
  const frame = (duration) => {
    const idx = frames.length;
    const raw = join(process.env.DATSUMI_TEST_DIRECTORY, `gif-raw-${idx}.png`);
    const file = join(process.env.DATSUMI_TEST_DIRECTORY, `gif-frame-${idx}.png`);
    execFileSync("import", ["-window", matches[0], raw]);
    frameImage(raw, file, { resizeWidth: 1000, padX: 46, padY: 40, radius: 12 });
    frames.push("-delay", String(duration), file);
  };
  const save = (name) => {
    execFileSync("magick", [
      ...frames,
      "-loop",
      "0",
      "-dither",
      "None",
      "-colors",
      "128",
      "-layers",
      "OptimizePlus",
      join(output, name + ".gif"),
    ]);
    frames.length = 0;
  };
  const enterText = async (session, selector, values) => {
    // oxlint-disable-next-line no-await-in-loop -- Render each typed character before recording the next one.
    for (const text of values) {
      await cdp.evaluate(
        session,
        `(()=>{const input=document.querySelector('${selector}');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(text)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`,
      );
      await delay(240);
      frame(text === values.at(-1) ? 165 : 28);
    }
  };

  const grid = await cdp.find('Boolean(document.querySelector(".captured-search"))');
  frame(185);
  await cdp.evaluate(grid, 'document.querySelector("th .sort-column").click()');
  await delay(450);
  frame(110);
  await enterText(grid, ".captured-search", ["E", "Eu", "Eur", "Europe"]);
  await enterText(grid, ".captured-search", [""]);
  save("demo");

  await vscode.commands.executeCommand("workbench.action.closePanel");
  await vscode.commands.executeCommand("datsumi.openTable", {
    connectionId: profile.id,
    resource: { id: JSON.stringify(["table", "customers"]), kind: "table", label: "customers" },
  });
  try {
    const table = await cdp.find(
      'Boolean(document.querySelector("[role=grid]")) && !document.querySelector("[role=tablist]")',
    );
    await delay(700);
    await vscode.commands.executeCommand("notifications.clearAll");
    frame(140);
    await cdp.evaluate(
      table,
      `document.querySelector('td[data-row="0"][data-column="1"]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`,
    );
    await delay(250);
    frame(75);
    await enterText(table, ".inline-cell-editor", [
      "Nordic ",
      "Nordic Cl",
      "Nordic Clo",
      "Nordic Cloud",
    ]);
    await cdp.press(table, "Enter", "Enter", 13);
    await delay(400);
    frame(120);
    await cdp.evaluate(
      table,
      `[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Review SQL').click()`,
    );
    await delay(1200);
    capture("review-changes.png");
    frame(290);
    save("review-edits");
    await cdp.evaluate(
      table,
      `[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Discard').click()`,
    );

    await vscode.commands.executeCommand("datsumi.showRelationships", { connectionId: profile.id });
    await vscode.commands.executeCommand("notifications.clearAll");
    await delay(2500);
    capture("relationships.png");
    const graph = await cdp.find('Boolean(document.querySelector(".schema-graph"))');
    frame(210);
    await enterText(graph, ".graph-toolbar input", ["c", "cu", "cust"]);
    await cdp.evaluate(
      graph,
      `[...document.querySelectorAll("button")].find(b=>b.textContent.trim()==="customers").click()`,
    );
    await delay(600);
    frame(240);
    await cdp.evaluate(graph, `document.querySelector('[aria-label="Zoom in"]').click()`);
    await delay(350);
    frame(160);
    save("relationships");
  } finally {
    cdp.close();
  }
  const original = new DatabaseSync(path, { readOnly: true });
  assert.equal(
    original.prepare("SELECT company FROM customers WHERE id=1").get().company,
    "Nordic Labs",
    "Screenshots never commit the staged sample edit",
  );
  original.close();
  writeFileSync(join(process.env.DATSUMI_TEST_DIRECTORY, "screenshots.passed"), "ok");
};
