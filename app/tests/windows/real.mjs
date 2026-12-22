// The installed app and KiCad, both open on the same board, on a real Windows desktop: what
// nobody can try from Linux. Run by .github/workflows/windows-real.yml, which installs both.
// It presses the app's own buttons (its WebView2 lets Playwright in through a debugging
// port) and moves parts in KiCad through KiCad's API.
//
//   node app/tests/windows/real.mjs <folder for the screenshots>
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";

const shots = resolve(process.argv[2] || "shots");
mkdirSync(shots, { recursive: true });
const APP = join(process.env.LOCALAPPDATA, "kicad-hub");
const PYTHON = join(APP, "python", "python.exe");
const kicadRoot = "C:\\Program Files\\KiCad";
const KICAD = join(kicadRoot, readdirSync(kicadRoot).sort((a, b) => parseFloat(b) - parseFloat(a))[0], "bin");
const NAME = "RoyalBlue54L-Feather";
const root = join(process.env.RUNNER_TEMP, "Mis placas ñ"); // a space and an accent, as people have
const [github, mine, ana] = ["github.git", "riego", "ana"].map((d) => join(root, d));
const board = (work) => join(work, "hw", `${NAME}.kicad_pcb`);

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const powershell = (script) => execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();

function desktop(name) {
  powershell(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $i = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    [System.Drawing.Graphics]::FromImage($i).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
    $i.Save('${join(shots, `${name}.png`)}')`);
}

async function until(what, fn, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try { const r = await fn(); if (r) return r; } catch (e) { last = e; }
    await sleep(500);
  }
  desktop("stuck");
  throw new Error(`Waited ${seconds} s for: ${what}${last ? ` (${last.message})` : ""}`);
}

let done = 0;
async function step(name, fn) {
  const started = Date.now();
  await fn();
  console.log(`ok ${++done}  ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`);
}

/** Python inside the app, talking to KiCad's API as "Show in KiCad" does. */
const inKiCad = (code) => execFileSync(PYTHON, ["-c", `import kipy\nfrom kipy.geometry import Vector2\nk = kipy.KiCad(timeout_ms=20000)\nb = k.get_board()\n${code}`],
  { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const lock = () => readdirSync(join(mine, "hw")).filter((f) => f.endsWith(".kicad_pcb.lck"));

function openKiCad() {
  spawn(join(KICAD, "pcbnew.exe"), [board(mine)], { detached: true, stdio: "ignore" }).unref();
}

// --- two people with the example board, a folder between them standing in for GitHub ---------
mkdirSync(root, { recursive: true });
execFileSync("git", ["init", "-q", "--bare", "-b", "main", github]);
execFileSync("git", ["clone", "-q", github, mine], { stdio: "ignore" });
for (const f of readdirSync("examples/royalblue54l-feather", { recursive: true, withFileTypes: true })) { // cpSync loses the ñ
  if (!f.isFile()) continue;
  const from = join(f.parentPath, f.name), to = join(mine, "hw", relative("examples/royalblue54l-feather", from));
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
}
for (const [k, v] of [["user.name", "Josemi"], ["user.email", "me@example.com"]]) git(mine, "config", k, v);
git(mine, "switch", "-q", "-C", "main");
git(mine, "add", "-A");
git(mine, "commit", "-q", "-m", "First version");
git(mine, "push", "-q", "-u", "origin", "main");

/** What git sees changed, but for KiCad's own local history, which the app never saves. */
const pending = () => git(mine, "status", "--porcelain", "--", "hw", ":(exclude)hw/.history");

let page, browser;
const status = () => JSON.parse(readFileSync(join(mine, ".kicad-hub", "status.json"), "utf8"));
const settled = () => until("a finished check", async () => {
  const checking = () => page.$eval("#app", (e) => e.classList.contains("checking")); // said in every section
  if (await checking()) return false;
  await sleep(2500); // a save starts one a moment later
  return !(await checking());
}, 180);
const section = (name) => page.click(`.nav [data-view='${name}']`);

try {
  await step("KiCad opens the board and says so with its lock file", async () => {
    openKiCad();
    await until("KiCad's lock file", () => lock().length, 90);
    await until("KiCad's API", () => inKiCad("print(len(b.get_footprints()))") > 0, 120);
    console.log(`     lock file: ${lock()[0]}`);
    desktop("1-kicad");
  });

  await step("the installed app finds KiCad by itself and checks the board", async () => {
    const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222" };
    delete env.KICAD_CLI;
    spawn(join(APP, "kicad-hub.exe"), ["--project", mine], { detached: true, stdio: "ignore", env }).unref();
    browser = await until("the app's window", () => chromium.connectOverCDP("http://127.0.0.1:9222"), 60);
    page = await until("the app's page", () => browser.contexts()[0].pages()[0], 30);
    page.on("pageerror", (e) => { console.error("page error:", e.message); process.exitCode = 1; });
    await until("the first check", () => existsSync(join(mine, ".kicad-hub", "status.json")), 180);
    await settled();
    const s = status();
    console.log(`     ${s.kicad}: ${s.headline} (${s.seconds} s)`);
    assert.equal(s.state, "done");
    desktop("2-app");
  });

  await step("Show in KiCad selects the parts on the open board", async () => {
    const button = page.locator(".row button", { hasText: "Show in KiCad" }).first();
    await button.click();
    const said = await until("an answer", async () => {
      const text = (await page.locator(".row .said").first().textContent()).trim();
      return text.startsWith("Asking") ? "" : text;
    }, 40);
    console.log(`     ${said}`);
    assert.match(said, /Selected/);
    assert.ok(Number(inKiCad("print(len(b.get_selection()))")) > 0);
    desktop("3-show-in-kicad");
  });

  await step("a part moved and saved in KiCad is seen, checked and drawn", async () => {
    const moved = inKiCad(`f = [x for x in b.get_footprints() if x.reference_field.text.value.startswith("C")][0]
f.position = Vector2.from_xy(f.position.x + 1500000, f.position.y)
b.update_items(f)
b.save()
print(f.reference_field.text.value, f.position.x / 1e6, f.position.y / 1e6)`).split(" ");
    console.log(`     moved ${moved.join(" ")}`);
    await section("versions"); // and there it stays: the rest is about versions
    await until("the change in the app", () => page.isVisible(".versions [data-see='saved']"), 120);
    await settled();
    assert.deepEqual(status().versions.changed.map((f) => f.what).filter((w) => w === "Board"), ["Board"]);
    const started = Date.now();
    await page.click(".versions [data-see='saved']");
    await page.waitForSelector(".sheet, #changes [role='alert']", { timeout: 120000 });
    assert.ok(await page.isVisible(".sheet"), await page.textContent("#changes"));
    const pages = await page.$$eval(".changes-pages button", (b) => b.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
    console.log(`     ${((Date.now() - started) / 1000).toFixed(1)} s: ${pages.join(" · ")}`);
    assert.match(pages[0], /^Top copper/);
    // the frames are where the part was moved, not around the whole board
    const [, x, y] = moved.map(Number);
    const frames = await page.$$eval(".sheet .places rect", (all) => all.map((r) => ["x", "y", "width", "height"].map((a) => +r.getAttribute(a))));
    console.log(`     frames: ${frames.map((f) => f.join(" ")).join(" · ")}`);
    const its = frames.find(([fx, fy, w, h]) => fx <= x && x <= fx + w && fy <= y && y <= fy + h);
    assert.ok(its && its[2] < 15 && its[3] < 15, `no small frame around ${moved.join(" ")}`);
    await page.screenshot({ path: join(shots, "4-see-what-changed.png") });
    await page.keyboard.press("Escape");
  });

  await step("Save version keeps it, with KiCad still open", async () => {
    await page.click(".versions [data-act='save']");
    await page.fill("#save-message", "Moved a capacitor");
    await page.click("[data-act='save-go']");
    await until("the version", () => git(mine, "log", "-1", "--format=%s") === "Moved a capacitor", 30);
    await settled();
    assert.equal(pending(), "");
  });

  await step("Start a change and Send for review", async () => {
    await page.click("[data-act='change']");
    await page.fill("#change-name", "prueba");
    await page.keyboard.press("Enter");
    await until("the branch", () => git(mine, "branch", "--show-current") === "prueba", 30);
    await settled();
    await page.locator(".versions-buttons button", { hasText: /^Send/ }).click();
    await until("the branch on GitHub", () => git(github, "branch", "--list", "prueba"), 40);
    await settled();
  });

  await step("Ana changes the same board and sends it", async () => {
    execFileSync("git", ["clone", "-q", "-b", "prueba", github, ana]);
    git(ana, "config", "user.name", "Ana");
    git(ana, "config", "user.email", "ana@example.com");
    const text = readFileSync(board(ana), "utf8");
    writeFileSync(board(ana), text.replace(/\(thickness [\d.]+\)/, "(thickness 0.77)"));
    git(ana, "commit", "-q", "-am", "Thinner board");
    git(ana, "push", "-q");
  });

  const thickness = () => /\(thickness ([\d.]+)\)/.exec(readFileSync(board(mine), "utf8"))[1];

  await step("Update asks to close KiCad first, and touches nothing", async () => {
    const before = readFileSync(board(mine), "utf8");
    await page.locator(".versions [data-act='update']").click();
    await page.waitForSelector("#close-title", { timeout: 40000 });
    console.log(`     ${await page.textContent("#close-title")}`);
    assert.equal(await page.textContent("#close-title"), "Close the board in KiCad first");
    assert.equal(readFileSync(board(mine), "utf8"), before);
    desktop("5-close-kicad");
  });

  await step("with KiCad closed, Try again brings Ana's board", async () => {
    powershell("Get-Process pcbnew | ForEach-Object { [void]$_.CloseMainWindow() }");
    await until("KiCad to close", () => !lock().length, 60);
    await page.click("[data-act='close-retry']");
    await until("Ana's board", () => thickness() === "0.77", 40);
    await settled();
    await page.screenshot({ path: join(shots, "6-updated.png") });
  });

  await step("both change it: see both, keep one", async () => {
    writeFileSync(board(ana), readFileSync(board(ana), "utf8").replace("(thickness 0.77)", "(thickness 0.8)"));
    git(ana, "commit", "-q", "-am", "A bit thicker");
    git(ana, "push", "-q");
    openKiCad();
    await until("KiCad's API", () => inKiCad("print(len(b.get_footprints()))") > 0, 120);
    inKiCad(`f = [x for x in b.get_footprints() if x.reference_field.text.value.startswith("R")][0]
f.position = Vector2.from_xy(f.position.x, f.position.y + 1500000)
b.update_items(f)
b.save()`);
    powershell("Get-Process pcbnew | ForEach-Object { [void]$_.CloseMainWindow() }");
    await until("KiCad to close", () => !lock().length, 60);
    await until("the change in the app", () => page.isVisible(".versions [data-act='save']"), 120);
    await settled();
    await page.click(".versions [data-act='save']");
    await page.fill("#save-message", "Moved a resistor");
    await page.click("[data-act='save-go']");
    await until("the version", () => git(mine, "log", "-1", "--format=%s") === "Moved a resistor", 30);
    await settled();
    await page.locator(".versions [data-act='update']").click();
    await page.waitForSelector("#conflict-title", { timeout: 60000 });
    await page.click(".modal [data-see='conflict']");
    await page.waitForSelector(".sheet, #changes [role='alert']", { timeout: 120000 });
    await page.screenshot({ path: join(shots, "7-see-both.png") });
    assert.equal(await page.textContent("#changes-title"), "Yours and Ana's");
    await page.keyboard.press("Escape");
    await page.check("input[name='side-0'][value='theirs']");
    await page.click("[data-act='conflict-go']");
    await until("Ana's board", () => thickness() === "0.8" && !pending(), 60);
    await settled();
    await page.screenshot({ path: join(shots, "8-end.png") });
  });
  console.log("all passed");
} catch (e) {
  console.error(e);
  try { desktop("failed"); if (page) await page.screenshot({ path: join(shots, "failed-page.png") }); } catch { /* the first error is the one that matters */ }
  for (const log of ["app.log", "changes.log"]) {
    const path = join(mine, ".kicad-hub", log);
    if (existsSync(path)) console.log(`--- ${log}\n${readFileSync(path, "utf8").slice(-3000)}`);
  }
  process.exitCode = 1;
}
if (browser) await browser.close().catch(() => {});
process.exit();
