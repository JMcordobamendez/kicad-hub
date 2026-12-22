// Tests of the app's page (app/ui/) in Chromium, with a stand-in for the app's core.
//
//     node app/tests/ui.test.mjs [--shots DIR] [--part 1/4]
//
// Needs Playwright (require("playwright") or npm i playwright). --shots saves a screenshot
// of each screen, in both layouts and every theme, to look at. --part runs one test of
// each four, to run the parts at the same time.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const page_url = pathToFileURL(join(here, "..", "ui", "index.html")).href;
const fixture = (name) => JSON.parse(readFileSync(join(here, "fixtures", name), "utf8"));
const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1] : "";
const [part, parts] = process.argv.includes("--part") ? process.argv[process.argv.indexOf("--part") + 1].split("/").map(Number) : [1, 1];
if (shots) mkdirSync(shots, { recursive: true });

const PROJECT = { dir: "C:/boards/riego/hardware/riego-nodo-base", work: "C:/boards/riego", name: "riego-nodo-base" };

// The core: answers the page's commands from `state`, records them in window.calls.
function mockCore(initial) {
  window.calls = [];
  let state = initial;
  const handlers = [];
  window.KH_MOCK = {
    async invoke(name, args) {
      window.calls.push([name, args]);
      if (name === "set_theme") state = { ...state, theme: args.theme };
      if (name === "set_mode") state = { ...state, mode: args.mode };
      if (name === "check_now") state = { ...state, checking: true };
      if (name === "choose_offered") state = { ...state, project: window.NEXT_PROJECT };
      if (name === "choose_project" && window.CHOOSE_ERROR) throw window.CHOOSE_ERROR;
      if (name === "choose_project") state = { ...state, project: window.NEXT_PROJECT || state.project };
      if (name === "show_in_kicad") return window.SHOWN || { ok: true, message: "Selected 2 items in KiCad." };
      if (name === "prepare_order") {
        if (window.ORDER_ERROR) throw window.ORDER_ERROR;
        state = { ...state, ordering: "Starting" };
      }
      if (name === "new_repository" || name === "open_github") return null;
      if (name === "open_package" || name === "open_quote" || name === "open_review") return null;
      if (name === "get_board") return window.BOARD || null;
      if (name === "see_changes") {
        if (window.CHANGES_WAIT) await window.CHANGES_WAIT;
        return window.CHANGES;
      }
      if (name === "show_footprints") return { ok: true, message: `Selected ${args.ids.length} items in KiCad.` };
      if (["connect_github", "add_checks", "new_change", "send_review", "update_project", "keep_sides", "back_to_main", "go_back_to"].includes(name)) {
        if (window.VERSION_ERROR) throw window.VERSION_ERROR;
        return { ok: true, message: `done: ${name}` };
      }
      if (name === "save_version" || name === "keep_versions") {
        if (window.SAVE_ERRORS && window.SAVE_ERRORS.length) throw window.SAVE_ERRORS.shift();
        const v = { ...(state.status.versions || {}), repo: true, changed: [], head: "9a1b2c3", head_message: args.message || "First version" };
        state = { ...state, status: { ...state.status, versions: v } };
      }
      return state;
    },
    async listen(event, handler) { handlers.push(handler); },
  };
  window.pushState = (s) => { state = s; handlers.forEach((h) => h({ payload: s })); };
}

const browser = await chromium.launch();
let failures = 0;

async function open(state, width = 1280, height = 900, locale = "en-US") {
  const page = await browser.newPage({ viewport: { width, height }, locale });
  page.setDefaultTimeout(8000); // a failure is said soon
  page.on("pageerror", (e) => { failures++; console.error("page error:", e.message); });
  await page.addInitScript(mockCore, state);
  await page.exposeFunction("textShown", (text) => { SHOWN.add(text); });
  await page.addInitScript(collectTexts);
  await page.goto(page_url);
  await page.waitForSelector("#app > *", { state: "attached" });
  return page;
}

// Every text the tests make the page show, in English: at the end, their Spanish is looked for.
const SHOWN = new Set();
function collectTexts() {
  const theirs = ".mono, .meta, textarea, .problem, [translate='no'], svg, script, style, title";
  const say = (text) => { if (/[A-Za-z]{2}/.test(text || "") && language === "en") window.textShown(text.replace(/\s+/g, " ").trim()); };
  const look = (node) => {
    if (node.nodeType === 3) { if (node.parentElement && !node.parentElement.closest(theirs)) say(node.data); return; }
    if (node.nodeType !== 1 || node.matches("script, style")) return;
    if (!node.closest("[translate='no']")) for (const name of ["aria-label", "placeholder"]) say(node.getAttribute(name));
    node.childNodes.forEach(look);
  };
  new MutationObserver((all) => all.forEach((m) => m.addedNodes.forEach(look))).observe(document, { childList: true, subtree: true });
}

let asked = 0;
async function test(name, fn) {
  if (asked++ % parts !== part - 1) return;
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.error(`FAIL ${name}\n${e.stack}`);
  }
}

const base = { project: PROJECT, theme: "green", mode: "full", checking: false, problem: null,
               features: { show_in_kicad: false }, status: fixture("status-tidy.json") };

await test("first screen asks for the project", async () => {
  const page = await open({ ...base, project: null, status: null });
  assert.match(await page.textContent("h1"), /Pick your KiCad project/);
  await page.click("text=Choose project folder");
  assert.deepEqual((await page.evaluate(() => window.calls)).map((c) => c[0]), ["get_state", "choose_project"]);
  if (shots) await page.screenshot({ path: join(shots, "welcome.png") });
  await page.close();
});

await test("full window: headline, five pads, the list", async () => {
  const page = await open(base);
  assert.equal(await page.textContent(".head .headline"), "No errors. Six small things left to tidy up.");
  assert.match(await page.textContent(".head .when"), /Checked at .*, in 16 seconds\./);
  assert.equal(await page.textContent(".head .meta"), "riego-nodo-base · main · 744cb38");
  const pads = await page.$$eval(".head .summary .pad", (els) => els.map((e) => [e.className, e.textContent.trim()]));
  assert.deepEqual(pads, [["pad ok", ""], ["pad todo", "5"], ["pad ok", ""], ["pad ok", ""], ["pad todo", "1"]]);
  const rows = await page.$$eval(".row", (els) => els.map((e) => e.querySelector(".chip").textContent));
  assert.deepEqual(rows, ["TP2 · U1", "Q1 · TP4", "RTEMP2", "TP4 · J3", "D2", "D3"]);
  assert.match(await page.textContent(".card-head"), /None of this stops you ordering/);
  assert.equal(await page.$$eval(".show", (e) => e.length), 0); // Show in KiCad: not offered yet
  assert.equal(await page.isVisible(".side-head"), false);
  // the layout fits: nothing wider than the window
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.close();
});

await test("every theme, both layouts", async () => {
  for (const theme of ["green", "blue", "purple", "red", "black"]) {
    for (const [layout, width, height] of [["full", 1280, 900], ["side", 400, 1000]]) {
      const page = await open({ ...base, theme }, width, height);
      assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
      const ground = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      assert.notEqual(ground, "rgba(0, 0, 0, 0)");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${theme} ${layout} too wide`);
      if (shots) await page.screenshot({ path: join(shots, `${layout}-${theme}.png`), fullPage: layout === "side" });
      await page.close();
    }
  }
});

await test("side strip: header on the mask, the full window from its button", async () => {
  const page = await open(base, 400, 1000);
  assert.equal(await page.isVisible(".side-head"), true);
  assert.equal(await page.isVisible(".nav"), false);
  assert.match(await page.textContent(".side-head .when"), /It checks again when you save\./);
  await page.click("[aria-label='Open the full window']");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["set_mode", { mode: "full" }]);
  await page.close();
});

await test("picking a theme changes it at once and tells the core", async () => {
  const page = await open(base);
  assert.equal(await page.$(".nav .swatch"), null);                             // behind its button
  await page.click(".nav [data-act='themes']");
  await page.click(".nav [aria-label='Matte black theme']");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "black");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["set_theme", { theme: "black" }]);
  assert.equal(await page.getAttribute(".nav [aria-label='Matte black theme']", "aria-pressed"), "true");
  await page.close();
});

await test("errors have a list and a colour of their own", async () => {
  const status = fixture("status-example.json");
  const page = await open({ ...base, status });
  assert.match(await page.textContent(".head .headline"), /errors? to fix before you order/);
  assert.deepEqual(await page.$$eval(".card-head h2", (e) => e.map((h) => h.textContent)), ["Fix before ordering", "To tidy up"]);
  assert.equal(await page.locator(".list-stop .row:not(.blocking), .list-tidy .row.blocking").count(), 0);   // each in its list
  const square = await page.$$eval(".pad.error", (e) => e.length);
  assert.ok(square >= 1);
  if (shots) {
    await page.screenshot({ path: join(shots, "full-errors.png"), fullPage: true });
    await page.setViewportSize({ width: 400, height: 1000 });
    await page.screenshot({ path: join(shots, "side-errors.png"), fullPage: true });
  }
  await page.close();
});

await test("checking: pads blink and Check now waits", async () => {
  const page = await open(base);
  await page.click("text=Check now");
  assert.ok(await page.$eval("#app", (e) => e.classList.contains("checking")));
  assert.equal(await page.isDisabled("text=Check now"), true);
  assert.match(await page.textContent(".head .when"), /Checking again/);
  await page.evaluate((s) => window.pushState({ ...s, checking: false }), base);  // the core says it is done
  assert.equal(await page.isDisabled("text=Check now"), false);
  await page.close();
});

await test("a check that could not run says why", async () => {
  const failed = { version: 1, state: "failed", headline: "The check could not run.", detail: "kicad-cli not found: install KiCad",
                   indicators: [], items: [] };
  const page = await open({ ...base, status: failed });
  assert.equal(await page.textContent(".head .headline"), "The check could not run.");
  assert.match(await page.textContent(".problem"), /kicad-cli not found/);
  await page.close();
});

await test("Show in KiCad: the button, KiCad's answer under the row", async () => {
  const page = await open({ ...base, features: { show_in_kicad: true } });
  await page.click(".row[data-id='r2'] .show");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["show_in_kicad", { id: "r2" }]);
  await page.waitForSelector(".row[data-id='r2'] .said.good");
  assert.equal(await page.textContent(".row[data-id='r2'] .said"), "Selected 2 items in KiCad.");
  await page.evaluate(() => { window.SHOWN = { ok: false, message: "KiCad doesn't answer. Is it open?" }; });
  await page.click(".row[data-id='r5'] .show");
  await page.waitForSelector(".row[data-id='r5'] .said.bad");
  assert.equal(await page.$$eval(".said", (e) => e.length), 1); // only the last answer
  if (shots) await page.screenshot({ path: join(shots, "show-in-kicad.png") });
  await page.close();
});

await test("Show in KiCad in the strip: tap the row", async () => {
  const page = await open({ ...base, features: { show_in_kicad: true } }, 400, 1000);
  await page.click(".row[data-id='r3'] .row-title");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["show_in_kicad", { id: "r3" }]);
  assert.equal(await page.isVisible("text=Tap one and KiCad selects it on the board."), true);
  await page.close();
});

/** Rare ones, that say it all in their title. */
const NO_GUIDE = ["bus_definition_conflict", "bus_entry_needed", "bus_to_bus_conflict", "bus_to_net_conflict", "diff_pair_uncoupled_length_too_long",
  "different_unit_net", "duplicate_pins", "extra_units", "field_name_whitespace", "item_on_disabled_layer", "items_not_allowed", "length_out_of_range",
  "mirrored_text_on_front_layer", "net_not_bus_member", "nonmirrored_text_on_back_layer", "simulation_model_issue", "skew_out_of_range",
  "stacked_pin_name", "too_many_vias", "undefined_netclass", "unresolved_variable"];

await test("how to fix it: every row the engine can give, but the ones with nothing to say", async () => {
  const python = readFileSync(join(here, "../../scripts/status.py"), "utf8");
  const table = (name) => python.split(`\n${name} = {\n`)[1].split("\n}\n")[0];
  const kinds = [...(table("DRC") + "\n" + table("ERC")).matchAll(/^    "(\w+)":/gm)].map((m) => m[1])
    .concat([...python.matchAll(/row\("(?:parts|datasheets)", "(\w+)"/g)].map((m) => m[1]), "missing_voltage", "missing_value");
  assert.ok(kinds.length > 100);
  const page = await open(base);
  const none = await page.evaluate((all) => all.filter((kind) => !guideOf({ kind })), kinds);
  assert.deepEqual([...new Set(none)].sort(), NO_GUIDE);
  const art = await page.evaluate(() => Object.values(GUIDES).filter((g) => !ART[g.art] || g.steps.length < 2 || !guideArt(g)));
  assert.deepEqual(art, []);
  const unknown = await page.evaluate((all) => Object.keys(GUIDE_OF).filter((k) => !all.includes(k) && !/^missing_/.test(k)), kinds);
  assert.deepEqual(unknown, []);                              // a kind misspelt
  const status = fixture("status-tidy.json");
  status.items = [["silk_overlap", "board"], ["pin_not_connected", "schematic"], ["length_out_of_range", "board"]]
    .map(([kind, area], i) => ({ id: `k${i}`, kind, area, title: `Row ${i}`, detail: "", refs: [], footprints: ["f"], select: [] }));
  await page.evaluate((s) => window.pushState(s), { ...base, status, features: { show_in_kicad: true } });
  assert.equal(await page.locator(".how").count(), 2);
  await page.focus("[data-how='k0']");
  await page.keyboard.press("Enter");
  assert.match(await page.textContent("#guide-k0"), /move it with M to an empty place/);
  assert.equal(await page.textContent("#guide-k0 kbd >> nth=0"), "M");
  assert.equal(await page.getAttribute("[data-how='k0']", "aria-expanded"), "true");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.how), "k0");
  await page.click("[data-how='k1']");                         // one at a time
  assert.equal(await page.locator(".guide").count(), 1);
  await page.click(".guide");                                  // reading it is not asking KiCad to show it
  assert.equal((await page.evaluate(() => window.calls)).some(([n]) => n === "show_in_kicad"), false);
  await page.click("[data-how='k1']");
  assert.equal(await page.locator(".guide").count(), 0);
  if (shots) {                                                 // all of them, to look at
    await page.evaluate(() => { document.querySelector(".rows").innerHTML = Object.entries(GUIDES).map(([k, g]) => { GUIDE_OF[k] = k; return `<li class="row">${guideHtml({ id: k, kind: k })}</li>`; }).join(""); });
    await page.locator(".rows").screenshot({ path: join(shots, "guides.png") });
  }
  await page.close();
});

await test("text from the files is never taken for markup", async () => {
  const status = fixture("status-tidy.json");
  status.items[0].title = '<img src=x onerror="window.hacked=1">';
  const page = await open({ ...base, status });
  assert.equal(await page.evaluate(() => window.hacked), undefined);
  assert.match(await page.textContent(".row-title"), /<img/);
  await page.close();
});

await test("the order card before, during and after Prepare the order", async () => {
  const page = await open(base);
  assert.match(await page.textContent(".order-card"), /not ready yet/);
  await page.click(".order-card [data-act='order']");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["prepare_order", {}]);
  assert.match(await page.textContent(".order-card .working"), /Starting/);
  await page.evaluate((s) => window.pushState({ ...s, ordering: "Cost and stock" }), base);
  assert.equal(await page.textContent(".order-card .working"), "Getting prices and stock… (step 4 of 7)");
  assert.equal(await page.isDisabled(".order-card .pill.primary"), true);
  const order = fixture("order-done.json");
  await page.evaluate(([s, o]) => window.pushState({ ...s, ordering: null, order: o }), [base, order]);
  const amounts = await page.$$eval(".price", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").trim()));
  assert.deepEqual(amounts, ["$53.74 the parts of one board", "$26.13 each, if you order 10", "$20.59 each, if you order 100"]);
  assert.match(await page.textContent(".short-head"), /For 100 boards, five parts are short on stock/);
  assert.equal(await page.$$eval(".short-row", (e) => e.length), 5);
  assert.match(await page.textContent(".order-card"), /2 links could not be checked/);
  assert.equal(await page.$(".check-first"), null);          // no package warnings in this one
  order.package.warnings = ["Via drill 0.00001 mm is below the project minimum drill 0.2 mm"];
  await page.evaluate(([s, o]) => window.pushState({ ...s, ordering: null, order: o }), [base, order]);
  assert.match(await page.textContent(".check-first"), /Check before ordering:\s*Via drill 0.00001 mm/);
  await page.click("text=Show the fab package");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["open_package", {}]);
  assert.equal(await page.textContent(".order-card .pill.primary"), "Prepare again");
  if (shots) await page.screenshot({ path: join(shots, "full-order.png"), fullPage: true });
  await page.close();
});

await test("what having it made costs, about", async () => {
  const making = { boards: 5, symbol: "$", fab: "JLCPCB", bare: 2, placing: 16.84, parts: 1.82, total: 20.66, by_hand: 3.82,
    open: false, notes: ["JLCPCB does not have J1: you would solder it yourself."], date: "22 December 2026" };
  const order = { ...fixture("order-done.json"), making };
  const page = await open({ ...base, order });
  const said = async () => (await page.textContent(".making")).replace(/\s+/g, " ");
  assert.match(await said(), /Having it made: 5 boards about \$20\.66with the parts soldered about \$3\.82if you solder them/);
  assert.match(await said(), /5 bare boardsfrom \$2\.00.*at the fab\$16\.84.*for 5 boards\$1\.82/);
  assert.match(await said(), /published prices of 22 December 2026\. Shipping and taxes are not in it/);
  if (shots) await page.locator(".order-card").screenshot({ path: join(shots, "making.png") });
  await page.click("[data-act='quote']");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["open_quote", {}]);
  await page.evaluate((s) => window.pushState(s), { ...base, order: { ...order, making: { ...making, bare: null, open: true } } });
  assert.match(await said(), /from \$20\.66.*5 bare boardsask for the price/);
  await page.close();
});

await test("the order in the strip: one line", async () => {
  const page = await open({ ...base, order: fixture("order-done.json") }, 400, 1000);
  assert.equal(await page.isVisible(".order-card"), false);
  assert.equal(await page.textContent(".side-order-line"), "Parts of one board: $53.74 · 5 short on stock · fab package ready");
  if (shots) await page.screenshot({ path: join(shots, "side-order.png"), fullPage: true });
  await page.close();
});

await test("an order that can't start says why, in the card", async () => {
  const page = await open(base);
  await page.evaluate(() => { window.ORDER_ERROR = "Wait for the check to finish, then try again."; });
  await page.click(".order-card [data-act='order']");
  assert.match(await page.textContent(".order-card .said"), /Wait for the check to finish/);
  assert.equal(await page.textContent(".head .headline"), "No errors. Six small things left to tidy up."); // not a failure
  await page.close();
});

await test("versions: what changed, Save version asks what and who, then it is saved", async () => {
  const page = await open(base);
  assert.equal(await page.textContent(".nav-save"), "Save version · 3 files");   // from every section but its own
  await page.click(".nav [data-view='versions']");
  assert.equal(await page.textContent(".versions-line"), "You have changed three files since the last saved version (744cb38).");
  assert.deepEqual(await page.$$eval(".file-chip", (e) => e.map((x) => x.textContent)),
                   ["Board", "Schematic, Power sheet", "3D model · new"]);
  assert.equal(await page.$(".nav-save"), null);
  await page.click(".versions [data-act='save']");
  assert.match(await page.textContent(".save-what"), /Parts: 1 added \(C31\), 1 changed \(L2\)\./);
  if (shots) await page.screenshot({ path: join(shots, "save-dialog.png") });
  await page.fill("#save-message", "Moved the USB connector");
  await page.evaluate(() => { window.SAVE_ERRORS = ["identity: Who is saving?"]; });
  await page.click("[data-act='save-go']");
  await page.waitForSelector("#save-name");                       // git does not know who: asked once
  assert.equal(await page.inputValue("#save-message"), "Moved the USB connector");  // kept
  await page.evaluate((s) => window.pushState({ ...s, checking: true }), base);      // a re-render meanwhile
  assert.equal(await page.inputValue("#save-message"), "Moved the USB connector");
  await page.fill("#save-name", "Ana");
  await page.fill("#save-email", "ana@example.com");
  await page.click("[data-act='save-go']");
  await page.waitForSelector(".modal", { state: "detached" });
  const call = (await page.evaluate(() => window.calls)).at(-1);
  assert.deepEqual(call, ["save_version", { message: "Moved the USB connector", name: "Ana", email: "ana@example.com" }]);
  assert.match(await page.textContent(".versions-line"), /Everything is saved as a version \(9a1b2c3: Moved the USB connector\)/);
  await page.close();
});

await test("versions: a folder without them, and errors in the dialog", async () => {
  const status = { ...fixture("status-tidy.json"), versions: { git: true, repo: false } };
  const page = await open({ ...base, status });
  await page.click(".nav [data-view='versions']");
  assert.match(await page.textContent(".versions-line"), /doesn't keep versions yet/);
  await page.click("[data-act='keep']");
  assert.match(await page.textContent(".modal-card h2"), /Start keeping versions/);
  await page.evaluate(() => { window.SAVE_ERRORS = ["Saving versions needs Git: install Git for Windows"]; });
  await page.click("[data-act='save-go']");
  assert.match(await page.textContent(".modal .said"), /needs Git/);
  await page.keyboard.press("Escape");
  assert.equal(await page.$(".modal"), null);
  await page.close();
});

await test("changes and review: where you are, the buttons, Start a change, Send, Accept", async () => {
  const status = fixture("status-tidy.json");
  status.versions = { ...status.versions, changed: [], branch: "move-usb", default: "main", remote: true,
                      github: "https://github.com/ana/riego", upstream: "origin/move-usb", ahead: 2, behind: 0, conflicts: [] };
  const page = await open({ ...base, status });
  assert.equal(await page.textContent(".nav .badge"), "2 to send");
  await page.click(".nav [data-view='versions']");
  assert.equal(await page.textContent(".where"), 'You are on the change "move-usb". 2 versions not sent for review yet.');
  const buttons = await page.$$eval(".versions-buttons .pill", (e) => e.map((b) => b.textContent));
  assert.deepEqual(buttons, ["Send for review", "Accept change", "Back to main", "Start another change", "Update", "Open on GitHub"]);
  assert.ok(await page.$eval("[data-act='send']", (b) => b.classList.contains("strong")));   // the next step
  await page.click("[data-act='change']");
  await page.fill("#change-name", "Move the USB connector");
  await page.keyboard.press("Enter");
  await page.waitForSelector("#change-name", { state: "detached" });
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["new_change", { name: "Move the USB connector" }]);
  await page.click("[data-act='send']");
  await page.waitForFunction(() => /send_review/.test(document.querySelector(".versions-said").textContent));
  assert.equal(await page.textContent(".versions-said"), "done: send_review");
  await page.click("[data-act='accept']");
  await page.waitForFunction(() => /merge the change there/.test(document.querySelector(".versions-said").textContent));
  await page.evaluate(() => { window.VERSION_ERROR = "Save a version first, then Update."; });
  await page.click("[data-act='update']");
  await page.waitForSelector(".versions-said.bad");
  if (shots) await page.screenshot({ path: join(shots, "versions-change.png"), fullPage: true });
  await page.close();
});

await test("on main without GitHub: no review buttons; with files changed on both sides: keep one side", async () => {
  const status = fixture("status-tidy.json");
  status.versions = { ...status.versions, changed: [], branch: "main", default: "main", remote: false, github: "",
                      upstream: "", ahead: 0, behind: 0, conflicts: [] };
  let page = await open({ ...base, status });
  await page.click(".nav [data-view='versions']");
  assert.deepEqual(await page.$$eval(".versions-buttons .pill", (e) => e.map((b) => b.textContent)), ["Put it on GitHub", "Start a change"]);
  await page.close();
  status.versions = { ...status.versions, remote: true, behind: 3,
                      incoming: [{ path: "hw/riego.kicad_pcb", what: "Board", who: ["Ana"], both: true }],
                      conflicts: [{ path: "hw/riego.kicad_pcb", what: "Board" }, { path: "hw/Power.kicad_sch", what: "Schematic, Power sheet" }] };
  page = await open({ ...base, status });
  assert.equal(await page.textContent(".nav .badge"), "3 new");
  assert.match(await page.textContent(".modal-card h2"), /Changed on both sides/);
  assert.ok(await page.isDisabled("[data-act='conflict-go']"));                 // nothing given up by default
  await page.check("input[name='side-0'][value='mine']");
  await page.evaluate((s) => window.pushState(s), { ...base, status });         // a new state keeps the choice
  assert.ok(await page.isDisabled("[data-act='conflict-go']"));
  assert.match(await page.textContent(".conflicts li:first-child"), /Keep Ana's/);
  await page.check("input[name='side-1'][value='theirs']");
  await page.click("[data-act='conflict-go']");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1),
                   ["keep_sides", { keep: { "hw/riego.kicad_pcb": "mine", "hw/Power.kicad_sch": "theirs" }, abort: false }]);
  if (shots) await page.screenshot({ path: join(shots, "conflicts.png") });
  await page.close();
});

async function openParts(width = 1280, height = 900) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (e) => { failures++; console.error("page error:", e.message); });
  await page.addInitScript(mockCore, base);
  await page.addInitScript((b) => { window.BOARD = b; }, fixture("board-view.json"));
  await page.goto(page_url);
  await page.waitForSelector("#app > *", { state: "attached" });
  await page.click(width < 720 ? ".side-tabs [data-view='parts']" : ".nav [data-view='parts']");
  await page.waitForSelector(".pcb");
  return page;
}

await test("parts: the board drawn, the BOM grouped, a line lights its parts up", async () => {
  const page = await openParts();
  assert.equal(await page.textContent(".parts-title"), "Where each part goes");
  assert.equal(await page.$$eval(".pcb .fp", (e) => e.length) > 40, true);
  assert.equal(await page.$$eval(".g-row", (e) => e.length), 31);
  assert.equal(await page.textContent(".g-row[data-g='0'] .refs"), "C1 C12 C16 C17 C19 C24 C25");
  assert.match(await page.textContent(".seg"), /Top · \d+.*Bottom · \d+/s);
  await page.hover(".g-row[data-g='0']");
  const lit = await page.$$eval(".pcb .fp.hl", (e) => e.map((x) => x.dataset.ref).sort());
  assert.deepEqual(lit, ["C1", "C12", "C16", "C17", "C19", "C24", "C25"].filter((r) => lit.includes(r)));
  assert.ok(lit.length > 0);
  assert.ok(await page.$eval(".pcb", (e) => e.classList.contains("dim")));
  assert.ok((await page.$$eval(".labels text", (e) => e.map((t) => t.textContent))).includes(lit[0]));
  assert.equal(await page.$$eval(".labels .ring", (e) => e.length), lit.length);   // to find it on a big board
  assert.equal(await page.textContent(".g-row[data-g='0'] .fpname"), "C_0402");
  if (shots) await page.screenshot({ path: join(shots, "parts.png") });
  await page.close();
});

await test("parts: a click on the board finds its line; Show in KiCad; placed is kept", async () => {
  const page = await openParts();
  const ref = await page.$eval(".pcb .fp.here[data-ref^='U']", (e) => e.dataset.ref);
  await page.$eval(`.pcb .fp[data-ref='${ref}'] .cu`, (e) => e.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  const row = await page.$eval(".g-row.hl", (e) => e.querySelector(".refs").textContent);
  assert.ok(row.split(" ").includes(ref));
  await page.click(".g-row.hl .show-parts");
  await page.waitForFunction(() => /Selected \d+ items in KiCad/.test(document.querySelector(".bom-panel .said").textContent));
  const call = (await page.evaluate(() => window.calls)).at(-1);
  assert.equal(call[0], "show_footprints");
  assert.ok(call[1].ids.length >= 1 && call[1].ids.every((id) => /^[0-9a-f-]{36}$/.test(id)));
  await page.check(".g-row[data-g='0'] input[type='checkbox']");
  assert.match(await page.textContent(".placed-count"), /^Placed 7 of \d+$/);
  await page.reload();
  await page.waitForSelector("#app > *", { state: "attached" });
  await page.click(".nav [data-view='parts']");
  await page.waitForSelector(".pcb");
  assert.match(await page.textContent(".placed-count"), /^Placed 7 of/);            // kept on this computer
  assert.ok(await page.$eval(".g-row[data-g='0']", (e) => e.classList.contains("placed")));
  await page.click("[data-act='unplace']");
  assert.match(await page.textContent(".placed-count"), /^Placed 0 of/);
  await page.close();
});

await test("parts: the bottom, mirrored; finding a part; the strip", async () => {
  let page = await openParts();
  await page.click("[data-side='B']");
  assert.match(await page.getAttribute(".pcb", "aria-label"), /bottom \(mirrored\)/);
  assert.match(await page.$eval(".pcb > g", (e) => e.getAttribute("transform")), /scale\(-1 1\)/);
  await page.fill("#parts-filter", "100nF");
  assert.equal(await page.$$eval(".g-row:not([hidden])", (e) => e.length), 1);
  await page.fill("#parts-filter", "u2");
  assert.equal(await page.$$eval(".g-row:not([hidden]) .refs", (e) => e.map((x) => x.textContent).join()), "U2");
  if (shots) await page.screenshot({ path: join(shots, "parts-bottom.png") });
  await page.close();
  page = await openParts(400, 1000);
  assert.equal(await page.isVisible(".nav"), false);
  assert.ok(await page.isVisible(".pcb"));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (shots) await page.screenshot({ path: join(shots, "parts-side.png"), fullPage: true });
  await page.close();
});

await test("versions in the strip: Save at hand, and the whole section", async () => {
  const page = await open(base, 400, 1000);
  await page.click(".side-tabs [data-view='versions']");
  assert.ok(await page.isVisible(".versions [data-act='send'], .versions [data-act='github']"));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (shots) await page.screenshot({ path: join(shots, "versions-side.png"), fullPage: true });
  await page.click(".side-tabs [data-view='status']");
  assert.equal(await page.textContent(".side-save"), "Save version · 3 files");
  await page.click(".side-save");
  assert.equal(await page.isVisible(".modal-card"), true);
  if (shots) await page.screenshot({ path: join(shots, "side-save.png"), fullPage: true });
  await page.close();
});

await test("files changed on both sides: the engine waits, the app asks, and does not ask twice", async () => {
  const conflict = { version: 1, state: "conflict", headline: "Some files were changed on both sides.", checked_at: "2026-12-22T10:00:00+01:00",
    detail: "Keep one side of each file to go on.", indicators: fixture("status-tidy.json").indicators, items: [],
    versions: { git: true, repo: true, head: "744cb38", branch: "main", default: "main", remote: true, changed: [],
                conflicts: [{ path: "hw/riego.kicad_pcb", what: "Board" }] } };
  const page = await open({ ...base, status: conflict });
  assert.equal(await page.textContent(".head .headline"), "Some files were changed on both sides.");
  assert.equal(await page.$(".problem"), null);                                 // a question, not a failure
  await page.check("input[name='side-0'][value='theirs']");
  await page.click("[data-act='conflict-go']");
  await page.waitForSelector(".modal", { state: "detached" });                  // settled, though the check goes on
  await page.evaluate((s) => window.pushState(s), { ...base, status: conflict, checking: true });
  assert.equal(await page.$(".modal"), null);
  await page.evaluate((s) => window.pushState(s), { ...base, status: { ...conflict, checked_at: "2026-12-22T11:00:00+01:00" } });
  assert.ok(await page.$(".modal"));                                            // another update, another question
  await page.close();
});

await test("an order of an earlier design says so", async () => {
  const order = { ...fixture("order-done.json"), design: "aaaa" };
  const status = { ...fixture("status-tidy.json"), design: "aaaa" };
  const page = await open({ ...base, status, order });
  assert.equal(await page.$(".order-old"), null);
  assert.match(await page.textContent(".order-card"), /Prepared 27 Nov, \d\d:52, in 3 min/);      // not today: the day too
  await page.evaluate((s) => window.pushState(s), { ...base, status: { ...status, design: "bbbb" }, order });
  assert.match(await page.textContent(".order-old"), /The board has changed since this was prepared/);
  assert.doesNotMatch(await page.textContent(".order-card"), /Fab package ready/);
  if (shots) await page.screenshot({ path: join(shots, "order-old.png") });
  await page.close();
});

await test("a wrong folder is said beside the button, and the open project stays", async () => {
  const page = await open(base);
  await page.evaluate(() => { window.CHOOSE_ERROR = "There is no KiCad project (.kicad_pro file) in C:/photos."; });
  await page.click(".nav [data-act='choose']");
  await page.waitForSelector(".choose-note");
  assert.equal(await page.textContent(".head .headline"), "No errors. Six small things left to tidy up.");
  await page.close();
});

await test("files outside the board are counted apart, and don't ask to be saved", async () => {
  const versions = { git: true, repo: true, head: "744cb38", head_message: "Power", branch: "main", default: "main", remote: true,
                     changed: [], others: 3, conflicts: [], ahead: 0, behind: 0 };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  await page.click(".nav [data-view='versions']");
  assert.match(await page.textContent(".versions-line"), /^The board is saved as a version/);
  assert.match(await page.textContent(".others"), /^3 files outside the board changed too/);
  assert.equal(await page.$("[data-act='save']"), null);
  await page.close();
});

await test("why the order stopped stays after the check that follows it", async () => {
  const page = await open({ ...base, order_problem: "Preparing the order stopped." });
  assert.match(await page.textContent(".order-card"), /Preparing the order stopped\./);
  assert.equal(await page.$(".problem"), null);
  await page.close();
});

await test("who changed what on GitHub, and what both have changed", async () => {
  const versions = { ...fixture("status-tidy.json").versions, git: true, repo: true, head: "744cb38", changed: [], branch: "main",
    default: "main", remote: true, ahead: 0, behind: 3, conflicts: [], incoming: [
      { path: "hw/riego.kicad_pcb", what: "Board", who: ["Ana", "Luis"], both: true },
      { path: "hw/riego.kicad_pro", what: "Project settings", who: ["Ana"], both: false }] };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  assert.match(await page.textContent(".both p"), /^Ana and Luis also changed the board on GitHub\. .*only one side will stay/);
  await page.click(".nav [data-view='versions']");
  assert.equal(await page.textContent(".incoming"), "Ana changed the project settings on GitHub.");
  assert.match(await page.textContent(".github-line"), /^3 new versions on GitHub: Update brings them here/);
  assert.ok(await page.$eval(".versions [data-act='update']", (b) => b.classList.contains("strong")));
  await page.click(".nav [data-view='status']");
  if (shots) await page.screenshot({ path: join(shots, "incoming.png"), fullPage: true });
  await page.evaluate(() => { window.VERSION_ERROR = "Save a version first, then Update."; });
  await page.click(".both [data-act='update']");
  await page.waitForSelector(".both-said");                                     // the answer beside the button
  assert.equal(await page.textContent(".both-said"), "Save a version first, then Update.");
  if (shots) await page.screenshot({ path: join(shots, "incoming-said.png") });
  await page.setViewportSize({ width: 400, height: 860 });
  assert.ok(await page.isVisible(".both [data-act='update']"));                 // also in the strip beside KiCad
  if (shots) await page.screenshot({ path: join(shots, "incoming-side.png") });
  await page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"),
    versions: { ...versions, incoming: [{ path: "a", what: "Board", who: ["You"], both: true }], changed: [{ path: "a", what: "Board" }] } } });
  assert.match(await page.textContent(".both p"), /^You also changed the board from another computer.*so save a version and press Update/);
  await page.close();
});

await test("KiCad has the files open: close it, try again, or go on after a crash", async () => {
  const versions = { ...fixture("status-tidy.json").versions, git: true, repo: true, head: "744cb38", changed: [], branch: "main",
                     default: "main", remote: true, ahead: 0, behind: 1, conflicts: [] };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  await page.click(".nav [data-view='versions']");
  await page.evaluate(() => { window.VERSION_ERROR = "kicad-open:board and the schematic"; });
  await page.click("[data-act='update']");
  await page.waitForSelector("#close-title");
  assert.equal(await page.textContent("#close-title"), "Close the board and the schematic in KiCad first");
  assert.equal(await page.$(".versions-said"), null);                          // asked, not an error
  if (shots) await page.screenshot({ path: join(shots, "close-kicad.png") });
  await page.click("[data-act='close-retry']");                                 // still open: asked again
  await page.waitForSelector("#close-title");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["update_project", { anyway: false }]);
  await page.evaluate(() => { window.VERSION_ERROR = ""; });
  await page.click("[data-act='close-anyway']");
  await page.waitForSelector("#close-title", { state: "detached" });
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["update_project", { anyway: true }]);
  await page.close();
});

const CHANGES = { state: "done", what: "saved", name: "riego", refilled: ["Inner copper 1", "Bottom copper"], pages: [
  { kind: "sch", page: "Power", title: "Power sheet", state: "same", box: [0, 0, 297, 210], areas: [[50, 50, 10, 5], [200, 150, 4, 4]],
    same: '<path class="s" stroke-width="0.2" d="M 10 10 L 280 10"/>', gone: '<path class="s" stroke-width="0.2" d="M 50 50 L 60 55"/>',
    new: '<path class="s" stroke-width="0.2" d="M 200 150 L 204 154"/>' },
  { kind: "pcb", page: "F_Cu", title: "Top copper", state: "same", box: [40, 40, 60, 40], areas: [[45, 45, 4, 4]], outline: "",
    same: "", gone: '<circle class="f" cx="46" cy="46" r="1"/>', new: '<circle class="f" cx="48" cy="48" r="1"/>' }] };

await test("see what changed: pages, both versions, zoom, and back", async () => {
  const versions = { ...fixture("status-tidy.json").versions, git: true, repo: true, head: "744cb38", branch: "main", default: "main",
    changed: [{ path: "hw/riego.kicad_pcb", what: "Board", how: "changed" }] };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  await page.evaluate((c) => { window.CHANGES = c; window.CHANGES_WAIT = new Promise((go) => { window.go = go; }); }, CHANGES);
  await page.click(".nav [data-view='versions']");
  await page.click(".versions [data-see='saved']");
  assert.match(await page.textContent("#changes [role='status']"), /Drawing both versions/);
  await page.evaluate(() => window.go());
  await page.waitForSelector(".sheet");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["see_changes", { what: "saved" }]);
  assert.deepEqual(await page.$$eval(".changes-pages button", (b) => b.map((x) => x.textContent.replace(/\s+/g, " ").trim())),
                   ["Power sheet 2 places", "Top copper 1 place"]);
  assert.match(await page.textContent(".changes-refilled"), /filled the copper again on 2 more layers/);
  if (shots) await page.screenshot({ path: join(shots, "changes.png") });
  const box = () => page.getAttribute(".sheet", "viewBox").then((v) => v.split(" ").map(Number));
  const all = await box();
  assert.ok(all[0] < 50 && all[0] + all[2] > 204);                              // every change in sight
  await page.click("[data-ch='next']");
  assert.ok((await box())[2] < all[2]);
  await page.click("[data-ch='page']");
  assert.deepEqual(await box(), [0, 0, 297, 210]);
  await page.hover(".sheet");
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => +document.querySelector(".sheet").getAttribute("viewBox").split(" ")[2] < 297);
  const [x] = await box();
  await page.mouse.down(); await page.mouse.move(700, 400); await page.mouse.move(760, 400); await page.mouse.up();
  assert.notEqual((await box())[0], x);                                         // dragged
  await page.click("[data-ch-show='before']");
  assert.equal(await page.isVisible(".sheet .new path"), false);
  await page.click("[data-ch-page='1']");
  assert.ok(await page.isVisible("[data-ch-page='1'][aria-current]"));
  await page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"), versions } });
  assert.ok(await page.isVisible(".sheet"));                                    // a check ending doesn't close it
  await page.keyboard.press("Escape");
  assert.ok(await page.isHidden("#changes"));
  await page.close();
});

await test("copper in both versions is painted as the same, not as added", async () => {
  const versions = { ...fixture("status-tidy.json").versions, git: true, repo: true, head: "744cb38", branch: "main", default: "main",
    changed: [{ path: "hw/riego.kicad_pcb", what: "Board", how: "changed" }] };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  await page.evaluate((c) => { window.CHANGES = c; }, { state: "done", pages: [
    { kind: "pcb", page: "F_Cu", title: "Top copper", state: "same", box: [0, 0, 60, 40], areas: [[0, 0, 60, 40]], outline: "", same: "",
      gone: '<path class="f" d="M 10 10 40 10 40 30 10 30 Z"/>', new: '<path class="f" d="M 20 10 50 10 50 30 20 30 Z"/>' }] });
  await page.click(".nav [data-view='versions']");
  await page.click(".versions [data-see='saved']");
  await page.waitForSelector(".sheet");
  const at = await page.evaluate(() => [15, 30, 45].map((x) => {
    const p = new DOMPoint(x, 20).matrixTransform(document.querySelector(".sheet").getScreenCTM());
    return { x: Math.round(p.x), y: Math.round(p.y) };
  }));
  const colours = [];
  for (const { x, y } of at) {
    const dot = (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64");
    colours.push(await page.evaluate(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = document.createElement("canvas"), draw = canvas.getContext("2d");
      draw.drawImage(image, 0, 0);
      return [...draw.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
    }, dot));
  }
  assert.deepEqual(colours, ["211,50,42", "207,214,209", "11,143,75"]);          // removed, the same, added
  await page.close();
});

await test("put it on GitHub: the repository, its address, and the checks", async () => {
  const versions = { ...fixture("status-tidy.json").versions, git: true, repo: true, head: "744cb38", branch: "main", default: "main",
    changed: [], remote: false, github: "", checks: false };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  const calls = () => page.evaluate(() => window.calls.slice(1));
  await page.click(".nav [data-view='versions']");
  assert.equal(await page.locator("[data-act='send']").count(), 0);
  await page.click("[data-act='github']");
  await page.click("[data-act='github-new']");
  await page.waitForFunction(() => document.activeElement.id === "github-address");
  await page.keyboard.type("ana/riego");
  await page.uncheck("#github-checks");
  await page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"), versions } }); // a check ends
  assert.equal(await page.inputValue("#github-address"), "ana/riego");           // what was typed stays
  assert.equal(await page.isChecked("#github-checks"), false);
  if (shots) await page.screenshot({ path: join(shots, "github.png") });
  await page.evaluate(() => { window.VERSION_ERROR = "That repository is not empty."; });
  await page.click("[data-act='github-go']");
  assert.equal(await page.textContent(".modal [role='alert']"), "That repository is not empty.");
  await page.evaluate(() => { window.VERSION_ERROR = null; });
  await page.check("#github-checks");
  await page.press("#github-address", "Enter");
  await page.waitForSelector(".modal", { state: "detached" });
  assert.match(await page.textContent(".versions-said"), /done: connect_github/);
  assert.deepEqual((await calls()).filter(([n]) => /github|new_repository/.test(n)).map(([n, a]) => [n, a.address, a.checks]),
                   [["new_repository", undefined, undefined], ["connect_github", "ana/riego", false], ["connect_github", "ana/riego", true]]);
  // on GitHub already, without the checks: they are offered, but not from a change
  const there = { ...versions, remote: true, github: "https://github.com/ana/riego" };
  await page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"), versions: there } });
  assert.equal(await page.locator("[data-act='github']").count(), 0);
  await page.click("[data-act='checks']");
  assert.deepEqual((await calls()).at(-1)[0], "add_checks");
  for (const v of [{ ...there, branch: "usb" }, { ...there, checks: true }]) {
    await page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"), versions: v } });
    assert.equal(await page.locator("[data-act='checks']").count(), 0);
  }
  await page.close();
});

await test("both sides of a conflict can be seen before choosing; what goes wrong is said", async () => {
  const versions = { ...fixture("status-tidy.json").versions, git: true, repo: true, head: "744cb38", changed: [], branch: "main", default: "main",
    remote: true, behind: 1, conflicts: [{ path: "hw/riego.kicad_pcb", what: "Board" }],
    incoming: [{ path: "hw/riego.kicad_pcb", what: "Board", who: ["Ana"], both: true }] };
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  await page.evaluate((c) => { window.CHANGES = c; }, CHANGES);
  await page.check("input[name='side-0'][value='theirs']");
  await page.click(".modal [data-see='conflict']");
  await page.waitForSelector(".sheet");
  assert.equal(await page.textContent("#changes-title"), "Yours and Ana's");
  assert.match(await page.textContent(".changes-key"), /Only in yours\s+Only in Ana's/);
  await page.keyboard.press("Escape");                                          // back to the choice, still made
  assert.ok(await page.isChecked("input[name='side-0'][value='theirs']"));
  await page.evaluate(() => { window.CHANGES = { state: "failed", message: "KiCad was not found.", pages: [] }; });
  await page.click(".modal [data-see='conflict']");
  await page.waitForSelector("#changes [role='alert']");
  assert.equal(await page.textContent("#changes [role='alert']"), "KiCad was not found.");
  await page.click("[data-ch='close']");
  await page.evaluate(() => { window.CHANGES = { state: "done", pages: [], refilled: ["Top copper"] }; });
  await page.click(".modal [data-see='conflict']");
  await page.waitForSelector(".changes-say:not([role])");
  assert.match(await page.textContent(".changes-refilled"), /again on 1 layer:/);
  await page.close();
});

await test("with the keyboard: a check ending keeps the place, and a dialog keeps Tab inside", async () => {
  const page = await open({ ...base, features: { show_in_kicad: true } });
  const at = () => page.evaluate(() => { const e = document.activeElement; return e.dataset.act || e.dataset.id || e.id || e.tagName; });
  await page.focus(".row[data-id='r3'] .show");
  await page.evaluate((s) => window.pushState(s), { ...base, features: { show_in_kicad: true } });
  assert.equal(await at(), "r3");
  await page.focus("[data-act='check']");
  await page.keyboard.press("Enter");                                           // disabled while it checks
  await page.evaluate((s) => window.pushState(s), { ...base, checking: false });
  assert.equal(await at(), "check");                                            // and back when it ends
  await page.focus(".nav-save");
  await page.keyboard.press("Enter");
  assert.equal(await at(), "save-message");
  const seen = new Set();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    assert.ok(await page.evaluate(() => !!document.activeElement.closest(".modal")));
    seen.add(await at());
  }
  assert.ok(seen.has("save-cancel") && seen.has("save-go") && seen.has("save-message"));
  await page.keyboard.press("Shift+Tab");
  assert.ok(await page.evaluate(() => !!document.activeElement.closest(".modal")));
  await page.keyboard.press("Escape");
  assert.equal(await at(), "save");                                             // back to what opened it
  await page.keyboard.press("Enter");
  await page.keyboard.type("Moved the USB connector");
  await page.click("[data-act='save-go']");
  await page.waitForSelector(".modal", { state: "detached" });
  assert.equal(await at(), "H1");                                               // its button is gone: the title
  assert.equal(await page.textContent(".versions-said"), "Version saved.");
  await page.close();
});

await test("two rows with the same title show their detail in the strip", async () => {
  const status = fixture("status-tidy.json");
  Object.assign(status.items[1], { title: "A power net has no source", detail: "On the Connectors sheet." });
  Object.assign(status.items[2], { title: "A power net has no source", detail: "On the Power sheet." });
  const page = await open({ ...base, status }, 400, 1000);
  assert.deepEqual(await page.$$eval(".row-detail", (e) => e.filter((x) => x.checkVisibility()).map((x) => x.textContent)),
                   ["On the Connectors sheet.", "On the Power sheet."]);
  await page.close();
});

await test("a folder with several projects: they are offered, and one opens", async () => {
  for (const [width, project] of [[1280, null], [400, PROJECT]]) {
    const page = await open({ ...base, project, status: project ? base.status : null }, width);
    await page.evaluate(() => {
      window.CHOOSE_ERROR = 'several:{"folder":"KiCad","projects":[{"name":"luz","folder":"Luz de noche"},{"name":"riego","folder":"Riego"}]}';
      window.NEXT_PROJECT = { dir: "C:/KiCad/Riego", work: "C:/KiCad/Riego", name: "riego" };
    });
    if (width > 500) await page.click("[data-act='choose']");
    else await page.evaluate(() => document.querySelector("[data-act='choose']").click());
    assert.equal(await page.textContent(".modal h2"), "Which project?");
    assert.deepEqual(await page.$$eval(".offered strong", (e) => e.map((x) => x.textContent)), ["luz", "riego"]);
    if (shots) await page.screenshot({ path: join(shots, `several-${width}.png`) });
    await page.keyboard.press("Escape");
    assert.equal(await page.$(".modal"), null);
    await page.evaluate(() => document.querySelector("[data-act='choose']").click());
    await page.click(".offered li:nth-child(2) button");
    assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["choose_offered", { index: 1 }]);
    assert.equal(await page.$(".modal"), null);
    await page.close();
  }
});

await test("saving with the keyboard, and while a check runs", async () => {
  const page = await open(base);
  await page.click(".nav-save");
  await page.fill("#save-message", "One line");
  await page.keyboard.press("Enter");                                            // in the note, a new line
  assert.equal(await page.inputValue("#save-message"), "One line\n");
  await page.evaluate(() => { window.SAVE_ERRORS = ["identity: Who is saving?"]; });
  await page.keyboard.press("Control+Enter");
  await page.waitForSelector("#save-name");
  await page.fill("#save-name", "Ana");
  await page.fill("#save-email", "ana@example.com");
  // the app waits for the check before it saves: said on the button
  await page.evaluate((s) => {
    window.pushState({ ...s, checking: true });
    const real = window.KH_MOCK.invoke;
    window.KH_MOCK.invoke = async (name, args) => { await new Promise((r) => { window.letGo = r; }); return real(name, args); };
  }, base);
  await page.press("#save-email", "Enter");
  assert.equal((await page.textContent("[data-act='save-go']")).trim(), "Waiting for the check to finish…");
  await page.keyboard.press("Escape");                                           // under way: it stays
  assert.ok(await page.$(".modal"));
  await page.evaluate((s) => window.pushState(s), base);
  assert.equal((await page.textContent("[data-act='save-go']")).trim(), "Saving…");
  const before = await page.locator(".order-card").boundingBox();
  await page.evaluate(() => window.letGo());
  await page.waitForSelector(".modal", { state: "detached" });
  // the answer is over the page: nothing moves under the pointer, and it goes away by itself
  assert.equal(await page.textContent(".versions-said"), "Version saved.");
  assert.deepEqual(await page.locator(".order-card").boundingBox(), before);
  if (shots) await page.screenshot({ path: join(shots, "said.png") });
  await page.waitForSelector(".versions-said", { state: "detached", timeout: 9000 });
  await page.close();
});

await test("a part no shop has is said, not counted as in stock", async () => {
  const order = fixture("order-done.json");
  order.cost.unpriced = ["J1"];
  order.short = [];
  const page = await open({ ...base, order });
  const text = (await page.textContent(".order-card")).replace(/\s+/g, " ");
  assert.match(text, /One part was not found in the shops J1: not in these prices\. Look for it yourself/);
  assert.match(text, /The rest are in stock for 100 boards\./);
  assert.doesNotMatch(text, /Every part/);
  await page.setViewportSize({ width: 400, height: 1000 });
  assert.equal(await page.textContent(".side-order-line"), "Parts of one board: $53.74 · J1 not found · fab package ready");
  await page.close();
});

await test("on GitHub: a way there, and no Send with nothing to send", async () => {
  const versions = { ...fixture("status-tidy.json").versions, branch: "main", default: "main", changed: [], conflicts: [], remote: true,
                     github: "https://github.com/ana/luz", checks: true, upstream: "origin/main", ahead: 0, behind: 0 };
  const push = (v) => page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"), versions: { ...versions, ...v } } });
  const page = await open(base);
  await page.click(".nav [data-view='versions']");
  await push({});
  assert.equal(await page.locator("[data-act='send']").count(), 0);
  await page.click("[data-act='open-github']");
  assert.equal((await page.evaluate(() => window.calls)).at(-1)[0], "open_github");
  await push({ ahead: 1 });
  assert.equal(await page.locator("[data-act='send']").count(), 1);
  await push({ upstream: "" });                                                  // never sent
  assert.equal(await page.locator("[data-act='send']").count(), 1);
  await page.close();
});

await test("earlier versions: what changed since, and going back to one", async () => {
  const history = [["f1".repeat(20), "Part numbers", "Ana"], ["e2".repeat(20), "Added R2 on CC2", "Ana"], ["d3".repeat(20), "First version", "Luis"]]
    .concat([1, 2, 3, 4].map((n) => [`c${n}`.repeat(20), `Older ${n}`, "Ana"]))
    .map(([id, message, who], i) => ({ id, message, who, date: `2026-12-${20 - i}T10:00:00+01:00`, what: ["Board", "Schematic"] }));
  const versions = { ...fixture("status-tidy.json").versions, branch: "main", default: "main", conflicts: [], history, changed: [] };
  const push = (v) => page.evaluate((s) => window.pushState(s), { ...base, status: { ...fixture("status-tidy.json"), versions: { ...versions, ...v } } });
  const page = await open({ ...base, status: { ...fixture("status-tidy.json"), versions } });
  await page.click(".nav [data-view='versions']");
  assert.equal(await page.locator(".history li").count(), 5);
  await page.click("[data-act='all-versions']");
  assert.equal(await page.locator(".history li").count(), 7);
  assert.match(await page.textContent(".history li:nth-child(1)"), /This is what you have now/);
  assert.equal(await page.locator(".history li:nth-child(1) button").count(), 0);
  assert.match(await page.textContent(".history li:nth-child(3)"), /18 Dec, .* · Luis · Board, Schematic/);
  if (shots) await page.screenshot({ path: join(shots, "history.png"), fullPage: true });
  await page.click(".history li:nth-child(2) [data-see]");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["see_changes", { what: "since:" + "e2".repeat(20) }]);
  assert.equal(await page.textContent(".changes h1, .changes h2"), 'What has changed since "Added R2 on CC2"');
  await page.keyboard.press("Escape");
  await page.click(".history li:nth-child(2) [data-back]");
  assert.match(await page.textContent(".modal"), /Nothing is lost: the later versions stay in the list/);
  await page.keyboard.press("Escape");
  assert.equal(await page.$(".modal"), null);
  await push({ changed: [{ path: "a.kicad_pcb", what: "Board", how: "changed" }] }); // not saved: the last one can be gone back to
  await page.click(".history li:nth-child(1) [data-back]");
  assert.match(await page.textContent(".modal"), /what you have not saved yet is saved first/);
  if (shots) await page.screenshot({ path: join(shots, "go-back.png") });
  await page.evaluate(() => { window.VERSION_ERROR = "kicad-open:board"; });
  await page.click("[data-act='back-go']");
  assert.match(await page.textContent(".modal h2"), /Close the board in KiCad first/);
  await page.evaluate(() => { window.VERSION_ERROR = null; });
  await page.click("[data-act='close-retry']");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["go_back_to", { id: "f1".repeat(20), anyway: false }]);
  await push({ history: history.slice(0, 1) });                                  // just one, and it is this one
  assert.equal(await page.locator(".history").count(), 0);
  await page.close();
});

// --- in Spanish -----------------------------------------------------------------------------

/** The ones of `texts` that would stay in English in the Spanish page, whole or a part. */
async function untranslated(texts) {
  const page = await open({ ...base, project: null });
  const left = await page.evaluate((all) => { setLanguage("es"); return all.filter((t) => tr(t) === t || /\b(the|is|are|of|and|or|to|have|not|with|its|too|another|places?|part|board)\b/i.test(tr(t).replace(/\(\w+: .*\)/, ""))); }, texts);
  await page.close();
  return left;
}

/** Every sentence the engine's tables can make, with each kind of thing in them. */
const ENGINE_SAYS = `
import json, status as s, making, changes
kinds = ["footprint", "pad", "name", "value", "field", "silk", "courtyard", "drawing", "edge", "track", "via", "zone", "board text", "power symbol", "other"]
items = [{"kind": k, "ref": r, "net": n, "pad": p, "layer": "F.SilkS"} for k in kinds for r, n, p in (("U1", "", "1"), ("", "GND", ""), ("", "", ""))]
said = set()
def add(*texts): said.update(t for t in texts if t)
for table in (s.DRC, s.ERC):
    for make in table.values():
        for m in (None, (0.15, 0.1), (0.15, 0.2), (0.15, 0.0)):
            for a in items:
                add(*make([a, items[3]], m))
                if m is None: add(*make([a], m))
                add(*make([items[0], a], m))
for make in s.MANY.values():
    for m in ((0.15, 0.1), (0.15, 0.2)): add(make(12, [items[0]], m))
for e in (0, 1, 2, 14):
    for o in (0, 1, 2, 14): add(s.headline(e, o), s.headline(e, o, False))
bom = {"R1": {"Value": "10k"}, "C1": {"Value": "100nF", "MPN": "x"}, "U1": {"Value": "TBD", "MPN": "x"}}
many = {**{f"R{i}": {"Value": "1k"} for i in range(9)}, **{f"C{i}": {"Value": "1n", "MPN": "x"} for i in range(9)}, **{f"U{i}": {"Value": "?", "MPN": "x"} for i in range(9)}}
found = {"U1": {"source": "file", "status": "broken", "why": "file not found"}}
for b in (bom, many):
    rows = s.part_rows(b, "Footprint,MPN|LCSC", s.BoardIndex()) + s.datasheet_rows(b, found, s.BoardIndex())
    for r in rows: add(r["title"], r["detail"], s._note("parts", [r]), s._note(r["area"], [r]))
add(*s.LABELS.values(), *s.FILE_KINDS.values(), *changes.LAYERS.values(), changes.layer_title("In1_Cu"), changes.sheet_title(""), changes.sheet_title("Power"))
add(s.cost_note(["LCSC"], ["Mouser"], [], []), s.cost_note([], ["A", "B", "C"], ["LCSC", "JLCPCB"], ["J1", "J2"]), s.cost_note(["A", "B", "C"], [], ["D"], list("ABCDEFGH")))
print(json.dumps(sorted(said)))
`;

await test("in Spanish: the switch, the sentences and what people wrote", async () => {
  const page = await open({ ...base, project: null, status: null });
  await page.click("[data-language='es']");
  assert.equal(await page.textContent("h1"), "Elige tu proyecto de KiCad y yo le echo un ojo.");
  assert.equal(await page.getAttribute("html", "lang"), "es");
  if (shots) await page.screenshot({ path: join(shots, "spanish-welcome.png") });
  await page.click("[data-act='choose']");
  assert.deepEqual((await page.evaluate(() => window.calls)).at(-1), ["choose_project", { title: "Elige la carpeta de tu proyecto de KiCad" }]);
  const history = [["a1", "Back to: Before going back to: Board"], ["b2", "Board"]].map(([id, message], i) =>
    ({ id: id.repeat(20), message, who: "Ana", date: `2026-12-${20 - i}T10:00:00+01:00`, what: ["Board"] }));
  const status = fixture("status-tidy.json");
  status.versions = { ...status.versions, branch: "main", default: "main", conflicts: [], history, changed: [] };
  await page.evaluate((s) => window.pushState(s), { ...base, features: { show_in_kicad: true }, status, order: fixture("order-done.json") });
  assert.equal(await page.textContent(".head .headline"), "Sin errores. Quedan seis detalles por pulir.");
  assert.deepEqual(await page.$$eval(".nav .section", (e) => e.map((b) => b.firstChild.data)), ["Estado", "Piezas", "Versiones"]);
  if (shots) await page.screenshot({ path: join(shots, "spanish.png"), fullPage: true });
  await page.click("[data-how] >> nth=0");
  assert.match(await page.textContent(".guide"), /llévalo con M a un sitio vacío/);
  await page.click(".nav [data-view='versions']");
  assert.deepEqual(await page.$$eval(".history strong", (e) => e.map((b) => b.textContent)), ["Vuelta a: Antes de volver a: Board", "Board"]); // their own words
  assert.match(await page.textContent(".history li:nth-child(2)"), /19 dic, .* Placa/);
  if (shots) await page.screenshot({ path: join(shots, "spanish-versions.png"), fullPage: true });
  await page.click(".nav [data-language='en']");
  assert.equal(await page.textContent("h1"), "Versions");
  assert.equal(await page.evaluate(() => localStorage.getItem("kh-language")), "en");
  const es = (text) => page.evaluate((t) => { setLanguage("es"); return tr(t); }, text);
  assert.equal(await es("The hole of pad 1 of J2 is too small"), "El agujero del pad 1 de J2 es demasiado pequeño");
  assert.equal(await es("A GND track is too close to the board edge"), "Una pista de GND está demasiado cerca del borde de la placa");
  assert.equal(await es("Luis and Inés also changed the board and the schematic on GitHub."), "Luis e Inés también han cambiado la placa y el esquema en GitHub.");
  assert.equal(await es("Something nobody has translated"), "Something nobody has translated");
  await page.close();
});

await test("in Spanish: it fits, in the window and beside KiCad", async () => {
  for (const [name, width] of [["window", 1280], ["narrow", 760], ["beside", 400]]) {
    const status = fixture("status-example.json");
    status.versions = { ...fixture("status-tidy.json").versions, history: [{ id: "a1".repeat(20), message: "Board", who: "Ana", date: "2026-12-20T10:00:00+01:00", what: ["Board"] },
      { id: "b2".repeat(20), message: "First version", who: "Ana", date: "2026-12-19T10:00:00+01:00", what: ["Board", "Project settings"] }] };
    const page = await open({ ...base, side: width === 400, features: { show_in_kicad: true }, status, order: fixture("order-done.json") }, width, 800, "es-ES");
    for (const view of ["status", "parts", "versions"]) {
      const tab = page.locator(`[data-view='${view}']:visible`).first();
      if (await tab.count()) await tab.click();
      else assert.equal(view, "status", name); // the strip opens in it
      const wide = await page.evaluate(() => {
        const cut = [...document.querySelectorAll("button, h1, h2, .token-label, .pill")].filter((b) => b.checkVisibility() && (b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).display !== "inline"));
        return [document.documentElement.scrollWidth > innerWidth, cut.map((b) => b.textContent.trim())];
      });
      assert.deepEqual(wide, [false, []], `${name}, ${view}`);
      if (shots) await page.screenshot({ path: join(shots, `spanish-${name}-${view}.png`), fullPage: true });
    }
    await page.close();
  }
});

await test("the language is the system's, until another one is chosen", async () => {
  const page = await open({ ...base, project: null }, 1280, 900, "es-MX");
  assert.match(await page.textContent("h1"), /^Elige tu proyecto/);
  assert.equal(await page.textContent("[data-language]"), "English");
  await page.click("[data-language]");
  await page.reload();
  assert.match(await page.textContent("h1"), /^Pick your KiCad project/);
  await page.close();
  const other = await open({ ...base, project: null }, 1280, 900, "fr-FR");
  assert.match(await other.textContent("h1"), /^Pick your KiCad project/);
  await other.close();
});

await test("in Spanish: every sentence of the engine", async () => {
  const python = process.platform === "win32" ? "python" : "python3";
  const said = JSON.parse(execFileSync(python, ["-c", ENGINE_SAYS], { cwd: join(here, "../../scripts"), encoding: "utf8", maxBuffer: 1 << 26 }));
  assert.ok(said.length > 400, `${said.length}`);
  assert.deepEqual(await untranslated(said), []);
});

await test("in Spanish: every sentence of the app's core", async () => {
  const rust = readFileSync(join(here, "../src-tauri/src/main.rs"), "utf8").split("#[cfg(test)]")[0];
  const said = [...rust.matchAll(/\/\/[^\n]*|r"[^"]*"|r#"[^]*?"#|'(?:\\.|[^'\\])'|"((?:[^"\\]|\\[^])*)"/g)].map((m) => m[1]).filter(Boolean)
    .map((s) => s.replace(/\\\r?\n\s*/g, "").replace(/\\"/g, '"'))
    .filter((s) => /^(\{[^}]*\} )?[A-Z].*[a-z] .*[.:})]$/s.test(s) && !/\\n|^(Back to|Before going back to): /.test(s)) // the names of versions
    .map((s) => s.replace(/\{(REOPEN|also|combined|with)\}/g, "").replace("{n}", "3 new versions").replace(/\{[^}]*\}/g, "XX").trim());
  assert.ok(said.length > 60, `${said.length}`);
  assert.deepEqual(await untranslated(said), []);
});

await test("in Spanish: how to fix each thing", async () => {
  const page = await open(base);
  const steps = await page.evaluate(() => Object.values(GUIDES).flatMap((g) => g.steps));
  await page.close();
  assert.deepEqual(await untranslated(steps), []);
});

asked = part - 1; // in every part, with what it has shown
await test("in Spanish: every text these tests have shown", async () => {
  // names, what people wrote, and the pieces of the guides, translated whole before
  const steps = await (async () => { const p = await open(base); const s = await p.evaluate(() => Object.values(GUIDES).flatMap((g) => g.steps)); await p.close(); return s.join(" ").replace(/[*]/g, ""); })();
  const theirs = /^([A-Z]+\d+\b.*|[\w.:/-]+|\W*\w{1,3}\W*|\$[\d.]+|Row \d|Luz de noche|Moved the USB.*|Older \d|Added R2.*|Part numbers|First version|done: .*|<img.*|\d+ [A-Z][a-z]{2}, [\d:]+( · \w+)?( ·)?|.*\.kicad_\w+)$/;
  const left = (await untranslated([...SHOWN])).filter((t) => !theirs.test(t) && !steps.includes(t));
  assert.deepEqual(left, []);
});

await browser.close();
if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
