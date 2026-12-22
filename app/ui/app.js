// kicad-hub desktop app: the page. It shows the state the app's core sends (Rust,
// src-tauri/src/main.rs): the project being watched and the last status.json the engine
// wrote (`kicad_hub.py status`). It never runs anything itself: every action is a command.
//
// Outside the app (tests, a browser) a stand-in core can be given as window.KH_MOCK =
// {invoke(name, args) -> Promise, listen(event, handler)}.
"use strict";

const THEMES = {
  green: { name: "Classic green", mask: "#12382b", pad: "#e2a52b" },
  blue: { name: "Deep blue", mask: "#14324a", pad: "#e8893a" },
  purple: { name: "Purple", mask: "#3a1f4d", pad: "#e2a52b" },
  red: { name: "Red", mask: "#5e1a17", pad: "#e2a52b" },
  black: { name: "Matte black", mask: "#0a0a09", pad: "#e2a52b" },
};
const AREA_LABEL = { schematic: "Schematic", board: "Board", sync: "In sync", parts: "Parts", datasheets: "Datasheets" };

const core = (() => {
  const t = window.__TAURI__;
  if (t && t.core && t.event) return { invoke: t.core.invoke, listen: t.event.listen };
  if (window.KH_MOCK) return window.KH_MOCK;
  return null;
})();

let state = null;
let notice = null; // {ok, message, id}: the answer of the last Show in KiCad
let orderNote = ""; // why Prepare the order or Show the fab package could not start
let saving = null; // the Save version dialog: {message, name, email, who, error, busy}
let naming = null; // the Start a change dialog: {name, error}
let joining = null; // the Put it on GitHub dialog: {address, checks, error, busy}
let versionsNote = null; // {ok, message, at}: the answer of the last version action, and the section it was asked from
let versionsBusy = false;
let closing = null; // KiCad has the project open: {what, name, args} of the action waiting for it
let sides = {}; // path -> "mine" or "theirs": nothing chosen beforehand, one of the two is given up
let sidesChosen = null; // the check (checked_at) whose conflicts were just settled: don't ask again
let chooseNote = ""; // why the folder just picked can't be opened
let fixing = null; // the row whose steps are open
let goingBack = null; // the version of the list asked to go back to: {id, message, date}
let allVersions = false; // the whole list, not the last ones
let offered = null; // {folder, projects: [{name, folder}]}: the folder picked holds several, to choose one
let view = "status"; // the section shown: "status", "parts" or "versions"
let themesOpen = false; // the theme picker, behind its button

function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const CHECK = '<svg role="img" aria-label="OK" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" ' +
  'stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const EXPAND = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
  'stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>';

// --- pieces ---------------------------------------------------------------------------------

function pad(ind) {
  const what = { ok: "fine", todo: `${ind.count} to tidy`, error: plural(ind.count, "error"), off: "not checked" }[ind.state];
  const inner = ind.state === "ok" ? CHECK : ind.state === "off" ? "–" : esc(ind.count);
  return `<span class="pad ${esc(ind.state)}" role="img" aria-label="${esc(ind.label)}: ${esc(what)}">${inner}</span>`;
}

function summary(status) {
  const inds = status && status.indicators ? status.indicators
    : Object.entries(AREA_LABEL).map(([id, label]) => ({ id, label, state: "off", count: 0, note: "not checked yet" }));
  return `<div class="summary" aria-label="Check summary">${inds.map((i) => `
    <div class="ind" data-area="${esc(i.id)}">${pad(i)}<span class="ind-label">${esc(i.label)}</span>
      <span class="ind-note">${esc(i.note)}</span></div>`).join("")}</div>`;
}

function themePicker(where) {
  const current = state.theme in THEMES ? state.theme : "green";
  const dot = (t) => `<span class="swatch-dot" style="background:${t.mask};border-color:${t.pad}"></span>`;
  const swatches = `<div class="swatches">${Object.entries(THEMES).map(([key, t]) => `
      <button type="button" class="swatch" data-theme="${key}" aria-label="${esc(t.name)} theme" title="${esc(t.name)}"
        aria-pressed="${key === current}">${dot(t)}</button>`).join("")}</div>`;
  const other = language === "es" ? ["en", "English"] : ["es", "Español"];
  const speak = `<button type="button" class="theme-button" data-language="${other[0]}" lang="${other[0]}" translate="no">${other[1]}</button>`;
  if (where === "welcome") return `<div class="themes"><span class="themes-label">Theme · <strong>${esc(THEMES[current].name)}</strong></span>${swatches}${speak}</div>`;
  return `<div class="themes"><button type="button" class="theme-button" data-act="themes" aria-expanded="${themesOpen}">
    ${dot(THEMES[current])}Theme</button>${speak}${themesOpen ? swatches : ""}</div>`;
}

function clock(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

/** "18:52" today, "27 Nov, 18:52" any other day. */
function moment(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const day = d.toDateString() === new Date().toDateString() ? "" : d.toLocaleDateString(locale(), { day: "numeric", month: "short" }) + ", ";
  return day + clock(iso);
}

/** The board or the schematic changed after the order was prepared: its price and its fab
    package are of another design. */
function orderIsOld() {
  const o = state.order, s = state.status;
  return !!(o && s && o.design && s.design && o.design !== s.design);
}

function whenLine(status, side) {
  if (state.checking) return status && status.state === "done" ? "Checking again…" : "Checking your project…";
  if (!status) return "";
  const secs = Math.round(status.seconds || 0);
  const at = clock(status.checked_at);
  let text = at ? `Checked at ${at}, in ${secs} ${secs === 1 ? "second" : "seconds"}.` : "";
  if (side) text += " It checks again when you save.";
  return text.trim();
}

function headline(status) {
  if (state.problem) return "Something went wrong.";
  if (!status) return state.checking ? "Checking your project…" : "Not checked yet.";
  return status.headline;
}

function meta(status) {
  const p = state.project || {};
  return [p.name || (status && status.project), status && status.branch, status && status.commit]
    .filter(Boolean).map(esc).join(" · ");
}

function rowsCards(status) {
  const items = (status && status.items) || [];
  const canShow = state.features && state.features.show_in_kicad;
  let body;
  if (!state.problem && status && status.state === "conflict") {
    body = `<p class="empty">${state.checking ? "Checking with the files you kept…" : esc(status.detail)}</p>`;
  } else if (state.problem || (status && status.state === "failed")) {
    body = `<p class="foot-note">What went wrong:</p>
      <pre class="problem">${esc(state.problem || status.detail || "")}</pre>
      <p class="foot-note">All the engine's messages are in .kicad-hub/app.log, in the project's folder.</p>`;
  } else if (!status) {
    body = `<p class="empty">The list appears after the first check.</p>`;
  } else if (!items.length) {
    body = `<p class="empty">Nothing to tidy up.</p>`;
  } else {
    const stop = items.filter((i) => i.blocking), rest = items.filter((i) => !i.blocking);
    const foot = canShow ? `<p class="foot-note side-only">Tap one and KiCad selects it on the board.</p>` : "";
    return `<div class="lists">
      ${stop.length ? listCard("stop", "Fix before ordering", "The board can't be ordered with these.", rows(stop, items, canShow) + foot) : ""}
      ${rest.length ? listCard("tidy", "To tidy up", stop.length ? "These don't stop the order." : "None of this stops you ordering the board.",
        rows(rest, items, canShow) + (stop.length ? "" : foot)) : ""}</div>`;
  }
  return `<div class="lists">${listCard("tidy", "To tidy up", "", body)}</div>`;
}

function listCard(id, title, note, body) {
  return `<section class="card list-${id}" aria-labelledby="${id}"><div class="card-head"><h2 id="${id}">${title}</h2>
    ${note ? `<span class="muted">${note}</span>` : ""}</div>${body}</section>`;
}

function rows(some, all, canShow) {
  return `<ul class="rows">${some.map((it) => {
    const show = canShow && ((it.select || []).length || (it.footprints || []).length);
    const button = show ? `<button type="button" class="pill soft show" data-id="${esc(it.id)}">Show in KiCad</button>` : "";
    const said = notice && notice.id === it.id
      ? `<span class="said ${notice.ok ? "good" : "bad"}" role="status">${esc(notice.message)}</span>` : "";
    const twin = all.some((o) => o !== it && o.title === it.title); // only its detail tells it from the other
    return `<li class="row${it.blocking ? " blocking" : ""}${show ? " can-show" : ""}${twin ? " twin" : ""}" data-id="${esc(it.id)}">
      <span class="row-main"><span class="chip">${esc(it.ref || AREA_LABEL[it.area] || "")}</span>
      <span class="row-text"><span class="row-title">${esc(it.title)}</span>
        ${it.detail ? `<span class="row-detail">${esc(it.detail)}</span>` : ""}${guideOf(it) ? `<button type="button" class="how" data-how="${esc(it.id)}" aria-expanded="${fixing === it.id}"
          ${fixing === it.id ? `aria-controls="guide-${esc(it.id)}"` : ""}>How to fix it</button>` : ""}${said}</span></span>${button}${fixing === it.id && guideOf(it) ? guideHtml(it) : ""}</li>`;
  }).join("")}</ul>`;
}

// --- the order --------------------------------------------------------------------------------

const STEPS = [ // the engine's steps (`kicad_hub.py run`), in plain words
  ["ERC / DRC", "Checking the design"], ["BOM", "Listing the parts"], ["Datasheets", "Opening the datasheet links"],
  ["Cost and stock", "Getting prices and stock"], ["Fab package", "Making the fab package"],
  ["Requirements", "Checking the requirements"], ["Report", "Writing the report"],
];

function stepText(step) {
  const i = STEPS.findIndex(([key]) => (step || "").startsWith(key));
  return i < 0 ? "Starting…" : `${STEPS[i][1]}… (step ${i + 1} of ${STEPS.length})`;
}

function money(cost, value) {
  return cost.symbol + Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function words(n) {
  return ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"][n] || String(n);
}

/** Having it made by a fab, about: the engine's estimate from the published prices. */
function makingPart(m) {
  const about = (value) => `${m.open ? "from" : "about"} ${money(m, value)}`;
  const line = (what, price) => `<div class="short-row"><span>${what}</span><span>${price}</span></div>`;
  return `<div class="making" role="group" aria-labelledby="making"><h3 id="making">Having it made: ${m.boards} boards</h3>
    <div class="prices"><div class="price"><span class="amount">${esc(about(m.total))}</span><span class="what">with the parts soldered</span></div>
      <div class="price"><span class="amount">${esc(about(m.by_hand))}</span><span class="what">if you solder them</span></div></div>
    <div class="short">${line(`${m.boards} bare boards`, m.bare === null ? "ask for the price" : `from ${esc(money(m, m.bare))}`)}
      ${line("Soldering the parts at the fab", esc(money(m, m.placing)))}${line(`The parts for ${m.boards} boards`, esc(money(m, m.parts)))}</div>
    ${m.notes.map((n) => `<p class="tag-note">${esc(n)}</p>`).join("")}
    <p class="tag-note">An estimate with ${esc(m.fab)}'s published prices of ${esc(m.date)}. Shipping and taxes are not in it, and can be more than the boards.</p>
    <button type="button" class="pill tag-pill" data-act="quote">See the real price at ${esc(m.fab)}</button></div>`;
}

/** Why the order could not start, or why it stopped. */
const orderTrouble = () => orderNote || (!state.ordering && state.order_problem) || "";

function orderCard() {
  const o = state.order;
  const busy = !!state.ordering;
  const cost = o && o.cost;
  let body = "";
  if (cost && cost.batches.length) {
    const [first, ...more] = cost.batches;
    body += `<div class="prices">
      <div class="price big"><span class="amount">${esc(money(cost, first.each))}</span>
        <span class="what">${first.boards === 1 ? "the parts of one board" : `each, if you order ${first.boards}`}</span></div>
      ${more.map((b) => `<div class="price"><span class="amount">${esc(money(cost, b.each))}</span>
        <span class="what">each, if you order ${b.boards}</span></div>`).join("")}</div>
      <p class="tag-note">${esc(cost.note)}</p>`;
    const short = o.short || [], unknown = cost.unpriced || [];
    if (unknown.length) { // or "every part is in stock" would be read as all of them
      const one = unknown.length === 1, names = unknown.length > 6 ? `${unknown.slice(0, 6).join(", ")} and ${unknown.length - 6} more` : listed(unknown);
      body += `<div class="short unknown"><span class="short-head">${one ? "One part was" : `${plural(unknown.length, "part")} were`} not found in the shops</span>
        <span><strong>${esc(names)}</strong>: not in these prices. Look for ${one ? "it" : "them"} yourself before you order the board.</span></div>`;
    }
    if (short.length) {
      const head = `For ${o.short_for} boards, ${words(short.length)} ${short.length === 1 ? "part is" : "parts are"} short on stock`;
      body += `<div class="short"><span class="short-head">${esc(head)}</span>
        ${short.map((x) => `<div class="short-row"><span><strong>${esc(x.refs)}</strong>
          <span class="mono">${esc(x.mpn)}</span></span><span class="tag-muted">${esc(x.text)}</span></div>`).join("")}</div>`;
    } else if (o.short_for) {
      body += `<p class="tag-note">${unknown.length ? "The rest are" : "Every part is"} in stock for ${esc(o.short_for)} boards.</p>`;
    }
    if (o.making) body += makingPart(o.making);
  } else if (o && !busy) {
    body += `<p class="tag-note">No prices this time: the suppliers did not answer.</p>`;
  }
  if (o && o.package && !busy) {
    const warns = o.package.warnings || [];
    body += `<div class="package"><span><strong>${orderIsOld() ? "Earlier fab package." : "Fab package ready."}</strong> <span class="mono">${esc(o.package.name)}</span></span>
      <button type="button" class="pill tag-pill" data-act="package">Show the fab package</button>
      ${warns.length ? `<div class="check-first"><strong>Check before ordering:</strong>
        <ul>${warns.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>` : ""}</div>`;
  }
  if (o && o.datasheets && !busy) {
    const d = o.datasheets;
    const bits = [];
    if (d.broken.length) bits.push(`${d.broken.length} datasheet ${d.broken.length === 1 ? "link is" : "links are"} broken (${d.broken.join(", ")}): they are in the list`);
    if (d.not_checked) bits.push(`${d.not_checked} ${d.not_checked === 1 ? "link" : "links"} could not be checked (slow or blocking sites; not counted as problems)`);
    if (bits.length) body += `<p class="tag-note">${esc(bits.join(". "))}.</p>`;
  }
  const old = !busy && orderIsOld();
  if (old) {
    body = `<p class="order-old" role="status"><strong>The board has changed since this was prepared.</strong>
      Prepare it again before you order: these prices and this fab package are of the earlier design.</p>` + body;
  }
  const when = o && o.checked_at && !busy ? `Prepared ${moment(o.checked_at)}, in ${Math.max(1, Math.round((o.seconds || 0) / 60))} min.` : "";
  const button = busy
    ? `<button type="button" class="pill primary" disabled>Preparing…</button><p class="tag-note working" role="status">${esc(stepText(state.ordering))}</p>`
    : `<button type="button" class="pill primary" data-act="order" ${state.checking ? "disabled" : ""}>${o ? "Prepare again" : "Prepare the order"}</button>
       <p class="tag-note">${esc(when || "One to three minutes: it opens the datasheet links, gets prices and stock, and makes the Gerbers and the shopping list.")}</p>`;
  return `<section class="order-card" aria-labelledby="cost"><h2 id="cost">What it costs</h2>
    ${!o && !busy ? `<p class="tag-note">Prices, stock and the fab package are not ready yet.</p>` : ""}
    ${body}${orderTrouble() ? `<p class="tag-note said bad">${esc(orderTrouble())}</p>` : ""}${button}</section>`;
}

function sideOrder() {
  const o = state.order;
  const busy = !!state.ordering;
  const cost = o && o.cost && o.cost.batches.length ? o.cost : null;
  const line = busy ? stepText(state.ordering)
    : cost ? `${cost.batches[0].boards === 1 ? "Parts of one board" : `Parts, each of ${cost.batches[0].boards}`}: ${money(cost, cost.batches[0].each)}`
      + ((cost.unpriced || []).length ? ` · ${cost.unpriced.length === 1 ? `${cost.unpriced[0]} not found` : `${cost.unpriced.length} parts not found`}` : "")
      + (o.short && o.short.length ? ` · ${o.short.length} short on stock` : "") + (orderIsOld() ? " · board changed since: prepare again" : o.package ? " · fab package ready" : "")
    : "";
  return `<div class="side-order side-only">
    <button type="button" class="pill primary" data-act="order" ${busy || state.checking ? "disabled" : ""}>
      ${busy ? "Preparing…" : o ? "Prepare again" : "Prepare the order"}</button>
    ${line ? `<span class="side-order-line" role="status">${esc(line)}</span>` : ""}
    ${orderTrouble() ? `<span class="said bad">${esc(orderTrouble())}</span>` : ""}</div>`;
}

// --- versions ---------------------------------------------------------------------------------

function plural(n, one, many) { return `${n} ${n === 1 ? one : many || one + "s"}`; }

function versionsInfo() {
  return (state.status && state.status.versions) || null;
}

/** The answer of the last version action, in the section it was asked from. */
function versionsSaid() {
  if (!versionsNote || versionsNote.at !== view) return "";
  return `<p class="said versions-said ${versionsNote.ok ? "good" : "bad"}" role="status">${esc(saidText())}</p>`;
}

/** Good news goes away by itself, after the time to read it; what went wrong stays. */
function say(ok, message, busy = false) {
  const note = versionsNote = { ok, message, busy, at: view };
  if (ok && !busy) {
    setTimeout(() => { if (versionsNote === note) { versionsNote = null; render(); } }, 5000 + message.length * 50);
  }
}

/** The app waits for the check under way before it touches the versions. */
const WAITING = "Waiting for the check to finish…";
const saidText = () => (versionsNote.busy && state.checking ? WAITING : versionsNote.message);

function versionsCard(id, title, body, buttons = "") {
  return `<section class="card versions-card" aria-labelledby="${id}"><div class="versions-text"><h2 id="${id}">${title}</h2>${body}</div>
    ${buttons ? `<div class="versions-buttons">${buttons}</div>` : ""}</section>`;
}

const actButton = (act, label, strong) =>
  `<button type="button" class="pill${strong ? " strong" : ""}" data-act="${act}" ${versionsBusy ? "disabled" : ""}>${label}</button>`;

function versionsMain() {
  const v = versionsInfo();
  const head = `<header class="parts-head"><div><p class="meta">${meta(state.status)}</p><h1 class="parts-title">Versions</h1>
    <p class="muted">Each one keeps the board as it was, with a note of what you changed.</p></div></header>`;
  let cards;
  if (!v) cards = versionsCard("v-here", "On this computer", `<span class="muted">${state.checking ? "Looking at your versions…" : "Your versions appear after the first check."}</span>`);
  else if (!v.git) cards = versionsCard("v-here", "On this computer", `<span class="versions-line">Saving versions needs Git: install Git for Windows (git-scm.com), then open the app again.</span>`);
  else if (!v.repo) {
    cards = versionsCard("v-here", "On this computer", `<span class="versions-line">This folder doesn't keep versions yet. Keep one each time the board is worth going back to.</span>`,
      actButton("keep", "Start keeping versions", true));
  } else cards = hereCard(v) + (!v.head ? "" : onChange(v) ? changeCard(v) + githubCard(v) : githubCard(v) + changeCard(v)) + historyCard(v);
  return `${head}${bothBanner()}${bothSaid() ? "" : versionsSaid()}<div class="versions">${cards}</div>`;
}

function hereCard(v) {
  const n = (v.changed || []).length;
  const others = v.others ? `<span class="muted others">${plural(v.others, "file")} outside the board changed too (firmware, documents…): not saved from here.</span>` : "";
  if (!n) {
    const text = v.head ? `${v.others ? "The board" : "Everything"} is saved as a version (${v.head}: ${versionName(v.head_message)}).` : "Nothing to save yet.";
    return versionsCard("v-here", "On this computer", `<span class="versions-line">${esc(text)}</span>${others}`);
  }
  const text = v.head ? `You have changed ${words(n)} ${n === 1 ? "file" : "files"} since the last saved version (${v.head}).`
    : `${plural(n, "file")} to save as the first version.`;
  const chips = `<div class="file-chips">${v.changed.slice(0, 8).map((f) =>
    `<span class="file-chip" title="${esc(f.path)}">${esc(f.what)}${f.how !== "changed" ? ` · ${esc(f.how)}` : ""}</span>`).join("")}
    ${n > 8 ? `<span class="file-chip">+${n - 8}</span>` : ""}</div>`;
  return versionsCard("v-here", "On this computer", `<span class="versions-line">${esc(text)}</span>${chips}${others}`,
    `${v.head ? seeChanges("saved", v.changed) : ""}${actButton("save", "Save version", true)}`);
}

const SOME = 5;

/** The versions kept, each to look at or to go back to. The first is the board as saved now:
    going back to it is undoing what has not been saved. */
function historyCard(v) {
  const list = v.history || [];
  const dirty = (v.changed || []).length > 0;
  if (list.length < 2 && !(list.length && dirty)) return "";
  const alone = new Set(list.map((h) => h.who)).size < 2;
  const row = (h, i) => {
    const now = i === 0 && !dirty;
    return `<li><div class="version-text"><strong translate="no">${esc(versionName(h.message))}</strong>
        <span class="muted">${esc(moment(h.date))}${alone ? "" : ` · ${esc(h.who)}`} · <span>${esc(h.what.slice(0, 3).join(", "))}${h.what.length > 3 ? "…" : ""}</span></span></div>
      ${now ? `<span class="version-now">This is what you have now</span>`
        : `<div class="version-buttons"><button type="button" class="pill" data-see="since:${esc(h.id)}" data-who="${esc(versionName(h.message))}">See what changed since</button>
        <button type="button" class="pill" data-back="${esc(h.id)}" ${versionsBusy ? "disabled" : ""}>Go back to this one</button></div>`}</li>`;
  };
  return `<section class="card history" aria-labelledby="v-history"><h2 id="v-history">Earlier versions</h2>
    <ol>${list.slice(0, allVersions ? list.length : SOME).map(row).join("")}</ol>
    ${list.length > SOME && !allVersions ? `<button type="button" class="pill" data-act="all-versions">Show all ${list.length}</button>` : ""}</section>`;
}

function backDialog() {
  if (!goingBack) return "";
  const dirty = ((versionsInfo() || {}).changed || []).length > 0;
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="back-title"><div class="modal-card">
    <h2 id="back-title">Go back to this version?</h2>
    <p><strong translate="no">${esc(versionName(goingBack.message))}</strong> <span class="muted">${esc(moment(goingBack.date))}</span></p>
    <p>The schematic, the board and their libraries will be as they were then.</p>
    <p class="muted">Nothing is lost: ${dirty ? "what you have not saved yet is saved first as a version, and the later ones stay in the list" : "the later versions stay in the list"}, so you can also come back.</p>
    <div class="modal-buttons"><button type="button" class="pill" data-act="back-cancel">Cancel</button>
      <button type="button" class="pill primary" data-act="back-go">Go back to it</button></div>
  </div></div>`;
}

const onChange = (v) => !!v.branch && v.branch !== v.default;

/** A change is a branch, said without the word: its steps in the order they are taken. */
function changeCard(v) {
  const main = esc(v.default || "main");
  if (!onChange(v)) {
    return versionsCard("v-change", "Changes for review", `<span class="where versions-line">You are on ${esc(v.branch || v.default || "main")}.</span>
      <span class="muted">For something others should look at first, start a change: your versions go apart, and join ${main} once accepted.</span>`,
      actButton("change", "Start a change"));
  }
  const wait = v.ahead ? ` ${plural(v.ahead, "version")} not sent for review yet.` : "";
  const next = !v.remote ? `Nobody else can see it until the project is on GitHub: go back to ${main} and put it there.`
    : `Send it for review. When it is fine, accept it on GitHub and come back to ${main}.`;
  return versionsCard("v-change", "Changes for review", `<span class="where versions-line">You are on the change "${esc(v.branch)}".${wait}</span>
    <span class="muted">${next}</span>`,
    (v.remote ? actButton("send", "Send for review", v.ahead) : "") + (v.github ? actButton("accept", "Accept change") : "")
      + actButton("main", `Back to ${main}`) + actButton("change", "Start another change"));
}

function githubCard(v) {
  if (!v.remote) {
    return versionsCard("v-github", "On GitHub", `<span class="versions-line">Not there yet: your versions are only on this computer.</span>
      <span class="muted">On GitHub they are safe if this computer breaks, and others can see the board and review your changes.</span>`,
      onChange(v) ? "" : actButton("github", "Put it on GitHub"));
  }
  const unsent = !onChange(v) && v.ahead ? `${plural(v.ahead, "version")} of yours not sent yet.` : "";
  const news = v.behind ? `${plural(v.behind, "new version")} on GitHub: Update brings ${v.behind === 1 ? "it" : "them"} here.` : "";
  const rest = incomingLines(v);
  return versionsCard("v-github", "On GitHub", `<span class="github-line versions-line">${esc([news, unsent].filter(Boolean).join(" ") || (onChange(v) ? "Nothing new from others." : "Nothing new to bring or to send."))}</span>
    ${rest.rest ? `<span class="incoming">${esc(rest.rest)}</span>` : ""}`,
    (rest.rest && !rest.both ? seeChanges("incoming", v.incoming, "See it") : "") + actButton("update", "Update", v.behind)
      + (onChange(v) || (v.upstream && !v.ahead) ? "" : actButton("send", "Send to GitHub", v.ahead && !v.behind))
      + (v.github ? actButton("open-github", "Open on GitHub") : "")
      + (v.github && v.checks === false && !onChange(v) ? actButton("checks", "Check it on GitHub too") : ""));
}

const DRAWN_FILE = /\.kicad_(sch|pcb)$/;

/** The button that opens changes.js's drawing, when a schematic or a board is among the files. */
function seeChanges(what, files, label = "See what changed") {
  if (!(files || []).some((f) => DRAWN_FILE.test(f.path))) return "";
  const who = listed([...new Set(files.filter((f) => DRAWN_FILE.test(f.path)).flatMap((f) => f.who || []))].sort());
  return `<button type="button" class="pill" data-see="${what}" data-who="${esc(who)}">${label}</button>`;
}

function listed(names) {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The board's files changed on GitHub and not here yet, by whom; first the ones also
    changed here, of which only one side can stay. */
function incomingLines(v) {
  const files = (v.incoming || []).map((f) => ({ ...f, what: "the " + (/^\d|^[A-Z]{2}/.test(f.what) ? f.what : f.what[0].toLowerCase() + f.what.slice(1)) }));
  const say = (some, also) => {
    if (!some.length) return "";
    const who = listed([...new Set(some.flatMap((f) => f.who))]) || "Someone";
    const what = listed(some.length > 3 ? [...some.slice(0, 2).map((f) => f.what), `${some.length - 2} files more`] : some.map((f) => f.what));
    const from = who === "You" ? "from another computer" : "on GitHub";
    return also ? `${who} also changed ${what} ${from}. KiCad files can't be combined: only one side will stay, so ${(v.changed || []).length ? "save a version and " : ""}press Update before you go on.`
      : `${who} changed ${what} ${from}.`;
  };
  return { both: say(files.filter((f) => f.both), true), rest: say(files.filter((f) => !f.both), false) };
}

function bothText() {
  const v = versionsInfo();
  return v && !(v.conflicts || []).length ? incomingLines(v).both : "";
}

const bothSaid = () => !!(bothText() && versionsNote && versionsNote.at === view);

/** Under the headline, in both layouts: it can't wait in another section. */
function bothBanner() {
  const v = versionsInfo(), both = bothText();
  if (!both) return "";
  const said = bothSaid() ? `<span class="both-said" role="status">${esc(saidText())}</span>` : "";
  return `<section class="both" aria-label="Changed on both sides"><p role="status">${esc(both)}</p>
    ${seeChanges("incoming", v.incoming, "See it")}
    <button type="button" class="pill" data-act="update" ${versionsBusy ? "disabled" : ""}>Update</button>${said}</section>`;
}

/** Update and the like write files that KiCad has open: it would not notice, and its next
    save would put the old ones back. */
function closeDialog() {
  if (!closing) return "";
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="close-title"><div class="modal-card">
    <h2 id="close-title">Close the ${esc(closing.what)} in KiCad first</h2>
    <p>New versions of these files are about to be written. KiCad doesn't notice when its open files change: the next
      time you save there, the old ones would come back and what others did would be lost.</p>
    <p class="muted">Close the ${closing.what.includes(" and ") ? "editors' windows" : "editor's window"} (if KiCad asks, save, and then
      save a version here), then try again.</p>
    <div class="modal-buttons"><button type="button" class="pill" data-act="close-cancel">Cancel</button>
      <button type="button" class="pill" data-act="close-anyway">KiCad is already closed</button>
      <button type="button" class="pill primary" data-act="close-retry">Try again</button></div>
  </div></div>`;
}

function changeDialog() {
  if (!naming) return "";
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="change-title"><div class="modal-card">
    <h2 id="change-title">Start a change</h2>
    <p class="muted">A change is a separate line of versions: work on it, send it for review, and it joins
      ${esc((versionsInfo() || {}).default || "main")} once accepted. Unsaved work comes along.</p>
    <label class="field"><span>What is the change?</span>
      <input id="change-name" value="${esc(naming.name || "")}" placeholder="e.g. Move the USB connector"></label>
    ${naming.error ? `<p class="said bad" role="alert">${esc(naming.error)}</p>` : ""}
    <div class="modal-buttons"><button type="button" class="pill" data-act="change-cancel" ${naming.busy ? "disabled" : ""}>Cancel</button>
      <button type="button" class="pill primary" data-act="change-go" ${naming.busy ? "disabled" : ""}>${naming.busy ? (state.checking ? WAITING : "Starting…") : "Start the change"}</button></div>
  </div></div>`;
}

/** The repository is created on GitHub's own page, signed in there: the app keeps no token. */
function githubDialog() {
  if (!joining) return "";
  const busy = joining.busy ? "disabled" : "";
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="github-title"><div class="modal-card">
    <h2 id="github-title">Put it on GitHub</h2>
    <p class="muted">GitHub keeps a copy of every version, and others can see the board and review your changes. It needs a
      GitHub account, which is free.</p>
    <ol class="steps"><li><p>Create the repository on GitHub, in your browser. The name and "private" are filled in:
          leave the rest as it is and press "Create repository".</p>
        <button type="button" class="pill" data-act="github-new" ${busy}>Create it on GitHub</button></li>
      <li><label class="field"><span>Copy that page's address and paste it here</span>
        <input id="github-address" value="${esc(joining.address || "")}" placeholder="https://github.com/ana/riego" spellcheck="false" autocomplete="off"></label></li></ol>
    <label class="tick"><input type="checkbox" id="github-checks" ${joining.checks ? "checked" : ""}>
      <span>Check the board on GitHub too, each time you send it: errors, parts, prices and the files for the factory</span></label>
    ${joining.error ? `<p class="said bad" role="alert">${esc(joining.error)}</p>` : ""}
    <div class="modal-buttons"><button type="button" class="pill" data-act="github-cancel" ${busy}>Cancel</button>
      <button type="button" class="pill primary" data-act="github-go" ${busy}>${joining.busy ? (state.checking ? WAITING : "Sending…") : "Put it on GitHub"}</button></div>
    ${joining.busy ? `<p class="muted" role="status">If GitHub asks you to sign in, a window or your browser opens.</p>` : ""}
  </div></div>`;
}

/** "Ana's", "Ana and Luis's", or "the one from GitHub". */
function theirName(v, path) {
  const who = ((v.incoming || []).find((f) => f.path === path) || { who: [] }).who;
  return !who.length || who.includes("You") ? "the one from GitHub" : `${listed(who)}'s`;
}

function conflictDialog() {
  const v = versionsInfo();
  const files = (v && v.conflicts) || [];
  if (!files.length || sidesChosen === state.status.checked_at) return "";
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="conflict-title"><div class="modal-card">
    <h2 id="conflict-title">Changed on both sides</h2>
    <p class="muted">These files were changed here and on GitHub. KiCad files can't be combined, so choose one side of
      each. The other is not lost (it stays among the project's versions), but its changes have to be made again.</p>
    <ul class="conflicts">${files.map((f, i) => { const who = theirName(v, f.path); return `<li><strong>${esc(f.what)}</strong>
      <span class="mono">${esc(f.path.split("/").pop())}</span>
      <span class="sides"><label><input type="radio" name="side-${i}" value="mine" data-path="${esc(f.path)}" ${sides[f.path] === "mine" ? "checked" : ""}> Keep mine</label>
      <label><input type="radio" name="side-${i}" value="theirs" data-path="${esc(f.path)}" ${sides[f.path] === "theirs" ? "checked" : ""}> Keep ${esc(who)}</label></span></li>`; }).join("")}</ul>
    ${versionsNote && !versionsNote.ok ? `<p class="said bad" role="alert">${esc(versionsNote.message)}</p>` : ""}
    <div class="modal-buttons">${seeChanges("conflict", files.map((f) => ({ ...f, who: ((v.incoming || []).find((i) => i.path === f.path) || {}).who })), "See both")}
      <button type="button" class="pill" data-act="conflict-abort" ${versionsBusy ? "disabled" : ""}>Cancel the update</button>
      <button type="button" class="pill primary" data-act="conflict-go" ${versionsBusy || files.some((f) => !sides[f.path]) ? "disabled" : ""}>Keep these</button></div>
  </div></div>`;
}

async function versionAct(name, args) {
  closing = null;
  versionsBusy = true;
  say(true, { send_review: "Sending…", update_project: "Updating…", back_to_main: "Switching…", go_back_to: "Going back…" }[name] || "Working…", true);
  render();
  try {
    const r = await core.invoke(name, args || {});
    versionsNote = null;
    if (r && r.message) say(!!r.ok, r.message);
  } catch (e) {
    const message = String(e && e.message ? e.message : e);
    if (message.startsWith("kicad-open:")) {
      closing = { what: message.slice("kicad-open:".length), name, args: args || {} };
      versionsNote = null;
    } else say(false, message);
  }
  versionsBusy = false;
  render();
}

function keepSides(args) {
  const asked = state.status.checked_at;
  return versionAct("keep_sides", args).then(() => {
    if (versionsNote && versionsNote.ok) { sidesChosen = asked; sides = {}; render(); } // until the check catches up
  });
}

function navSave() { // in view from every section, however long the list; in Versions there is its own
  const v = versionsInfo();
  if (view === "versions" || !v || !v.repo || !(v.changed || []).length) return "";
  return `<button type="button" class="pill nav-save" data-act="save">Save version · ${plural(v.changed.length, "file")}</button>`;
}

function sideSave() {
  const v = versionsInfo();
  if (!v || !v.repo || !(v.changed || []).length) return "";
  return `<button type="button" class="pill side-save" data-act="save">Save version · ${plural(v.changed.length, "file")}</button>`;
}

function bomSince(v) {
  const b = v.bom;
  if (!b) return "";
  const bits = [];
  if (b.added.length) bits.push(`${b.added.length} added (${b.added.slice(0, 6).join(", ")}${b.added.length > 6 ? "…" : ""})`);
  if (b.removed.length) bits.push(`${b.removed.length} removed (${b.removed.slice(0, 6).join(", ")}${b.removed.length > 6 ? "…" : ""})`);
  if (b.changed.length) bits.push(`${b.changed.length} changed (${b.changed.slice(0, 6).join(", ")}${b.changed.length > 6 ? "…" : ""})`);
  return bits.length ? `Parts: ${bits.join(", ")}.` : "No parts added, removed or changed.";
}

function saveDialog() {
  if (!saving) return "";
  const v = versionsInfo() || {};
  const first = saving.first;
  const files = (v.changed || []).map((f) => `<li title="${esc(f.path)}"><strong>${esc(f.what)}</strong>
    <span class="muted">${esc(f.how)} · <span class="mono">${esc(f.path.split("/").pop())}</span></span></li>`).join("");
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="save-title"><div class="modal-card">
    <h2 id="save-title">${first ? "Start keeping versions" : "Save this version"}</h2>
    ${first ? `<p class="muted">The folder becomes a Git repository with the current files as its first version.</p>`
      : `<div class="save-what"><ul>${files}</ul>${v.bom ? `<p>${esc(bomSince(v))}</p>` : ""}${v.head ? seeChanges("saved", v.changed) : ""}</div>
      <label class="field"><span>What did you change?</span>
        <textarea id="save-message" rows="2" placeholder="e.g. Moved the USB connector and fixed the power LED">${esc(saving.message || "")}</textarea></label>`}
    ${saving.who ? `<p class="muted">Git writes a name and an e-mail in each version. Asked once, kept in this project.</p>
      <label class="field"><span>Your name</span><input id="save-name" value="${esc(saving.name || "")}" autocomplete="name"></label>
      <label class="field"><span>Your e-mail</span><input id="save-email" type="email" value="${esc(saving.email || "")}" autocomplete="email"></label>` : ""}
    ${saving.error ? `<p class="said bad" role="alert">${esc(saving.error)}</p>` : ""}
    <div class="modal-buttons"><button type="button" class="pill" data-act="save-cancel" ${saving.busy ? "disabled" : ""}>Cancel</button>
      <button type="button" class="pill primary" data-act="save-go" ${saving.busy ? "disabled" : ""}>
        ${saving.busy ? (state.checking && !first ? WAITING : "Saving…") : first ? "Start keeping versions" : "Save version"}</button></div>
  </div></div>`;
}

async function saveGo() {
  const val = (id) => { const el = document.getElementById(id); return el ? el.value : undefined; };
  saving = { ...saving, message: val("save-message") ?? saving.message, name: val("save-name") ?? saving.name,
             email: val("save-email") ?? saving.email, busy: true, error: "" };
  render();
  const args = { name: saving.who ? saving.name : null, email: saving.who ? saving.email : null };
  try {
    const next = saving.first ? await core.invoke("keep_versions", args)
      : await core.invoke("save_version", { message: saving.message || "", ...args });
    saving = null;
    if (next && typeof next === "object") state = next;
    say(true, "Version saved.");
  } catch (e) {
    const text = String(e && e.message ? e.message : e);
    const who = text.startsWith("identity:");
    saving = { ...saving, busy: false, who: saving.who || who, error: who ? "" : text };
  }
  render();
  const focus = document.getElementById(saving && saving.who && !saving.name ? "save-name" : "save-message");
  if (focus) focus.focus();
}

// --- parts: the BOM on the board ---------------------------------------------------------------

let board = null; // board-view.json of the last check: {bbox, edges, footprints, bom}
let boardFor = undefined; // the check (checked_at) it was read after
let partsSide = "F";
let partsHover = null; // index of the BOM line under the pointer
let partsPinned = null; // index of the BOM line clicked
let partsFilter = "";
let placed = new Set(); // BOM lines ticked as placed (hand assembly), per project, on this computer

const groupKey = (g) => g.refs.join(",");

function placedStore() {
  return "kh-placed:" + ((state.project && state.project.dir) || "");
}

function loadPlaced() {
  try { return new Set(JSON.parse(localStorage.getItem(placedStore()) || "[]")); } catch (e) { return new Set(); }
}

function savePlaced() {
  try { localStorage.setItem(placedStore(), JSON.stringify([...placed])); } catch (e) { /* not kept: fine */ }
}

async function loadBoard() {
  const key = (state.status && state.status.checked_at) || null;
  if (boardFor === key) return;
  boardFor = key;
  const line = () => (board && partsPinned !== null && board.bom[partsPinned] ? JSON.stringify(board.bom[partsPinned].refs) : "");
  const pinned = line();
  try { board = await core.invoke("get_board"); } catch (e) { board = null; }
  if (pinned && line() !== pinned) { // the list moved: follow the line pinned, or let it go
    const i = board ? board.bom.findIndex((g) => JSON.stringify(g.refs) === pinned) : -1;
    partsPinned = i < 0 ? null : i;
  }
  partsHover = null;
  placed = loadPlaced();
  render();
}

function sideCount(side) {
  const fitted = new Set((board.bom || []).filter((g) => !g.dnp).flatMap((g) => g.refs));
  return board.footprints.filter((f) => f.side === side && fitted.has(f.ref)).length;
}

/** "C_0805_2012Metric_Pad1.18x1.45mm_HandSolder" -> "C_0805": what one says of a footprint. */
const shortFootprint = (name) => String(name || "").replace(/_\d+Metric.*$/, "");

/** Long names break after "_" or "-", never in the middle of a word. */
const breakable = (name) => esc(name).replace(/([_-])(?=\w)/g, "$1<wbr>");

function partsMain() {
  if (core) loadBoard();
  const head = `<header class="parts-head"><div><h1 class="parts-title">Where each part goes</h1>
    <p class="muted">Point at a line and its parts light up on the board. Click a part on the board to find its line.</p></div></header>`;
  if (!board) {
    return head + `<section class="card"><p class="empty">${state.checking ? "Drawing the board…" :
      "The board appears after the first check of a project with a board."}</p></section>`;
  }
  const groups = board.bom || [];
  const fitted = groups.filter((g) => !g.dnp);
  const total = fitted.reduce((n, g) => n + g.qty, 0);
  const done = fitted.filter((g) => placed.has(groupKey(g))).reduce((n, g) => n + g.qty, 0);
  const controls = `<div class="parts-controls">
    <div class="seg" role="group" aria-label="Side of the board">
      <button type="button" data-side="F" aria-pressed="${partsSide === "F"}">Top · ${sideCount("F")}</button>
      <button type="button" data-side="B" aria-pressed="${partsSide === "B"}">Bottom · ${sideCount("B")}</button></div>
    <input type="search" id="parts-filter" placeholder="Find a part: R5, 10k, USB…" value="${esc(partsFilter)}" aria-label="Find a part">
    <span class="placed-count">${total ? `Placed ${done} of ${total}` : ""}</span>
    ${done ? `<button type="button" class="pill soft" data-act="unplace">Start again</button>` : ""}</div>`;
  const row = (g, i) => `<tr class="g-row${g.dnp ? " dnp" : ""}${placed.has(groupKey(g)) ? " placed" : ""}" data-g="${i}">
      <td>${g.dnp ? "" : `<input type="checkbox" data-place="${i}" aria-label="${esc(g.refs.join(", "))} placed" ${placed.has(groupKey(g)) ? "checked" : ""}>`}</td>
      <td class="refs" translate="no">${esc(g.refs.join(" "))}</td>
      <td class="val" translate="no">${breakable(g.value)}${g.footprint ? `<span class="fpname" title="${esc(g.footprint)}">${breakable(shortFootprint(g.footprint))}</span>` : ""}</td>
      <td class="qty">${g.qty}</td>
      <td><button type="button" class="pill soft show-parts" data-g="${i}" aria-label="Show ${esc(g.refs.join(", "))} in KiCad">KiCad</button></td></tr>`;
  const lines = groups.map((g, i) => [g, i]);
  const table = `<table class="bom-table"><thead><tr><th><span class="sr">Placed</span></th><th>Parts</th>
      <th>Value · footprint</th><th class="qty">Qty</th><th></th></tr></thead><tbody>
      ${lines.filter(([g]) => !g.dnp).map(([g, i]) => row(g, i)).join("")}
      ${groups.some((g) => g.dnp) ? `<tr class="sep"><td colspan="5">Not fitted</td></tr>` +
        lines.filter(([g]) => g.dnp).map(([g, i]) => row(g, i)).join("") : ""}</tbody></table>`;
  const said = partsNote ? `<p class="said ${partsNote.ok ? "good" : "bad"}" role="status">${esc(partsNote.message)}</p>` : "";
  const [x0, y0, x1, y1] = board.bbox;
  return head + controls + `<div class="parts${(x1 - x0) / (y1 - y0) > 1.6 ? " wide" : ""}"><div class="board-panel">${boardSvg()}</div>
    <div class="bom-panel">${said}${table}</div></div>`;
}

let partsNote = null;

function padSvg(p) {
  const cls = `cu${p.hole ? " hole" : ""}${p.n === "1" || p.n === "A1" ? " pin1" : ""}`; // not "pad": the indicators' class
  if (p.shape === "circle") return `<circle class="${cls}" cx="${p.x}" cy="${p.y}" r="${p.w / 2}"/>`;
  const m = Math.min(p.w, p.h);
  const rx = p.shape === "oval" ? m / 2 : p.shape === "roundrect" ? m * (p.rr || 0.25) : 0;
  return `<rect class="${cls}" x="${p.x - p.w / 2}" y="${p.y - p.h / 2}" width="${p.w}" height="${p.h}" rx="${rx}"` +
    (p.a ? ` transform="rotate(${-p.a} ${p.x} ${p.y})"` : "") + "/>";
}

function boardSvg() {
  const [x0, y0, x1, y1] = board.bbox;
  const w = x1 - x0, h = y1 - y0, m = Math.max(w, h) * 0.04;
  const flip = partsSide === "B" ? ` transform="translate(${x0 + x1} 0) scale(-1 1)"` : "";
  const fps = board.footprints.map((f) => {
    const here = f.side === partsSide;
    const pads = f.pads.filter((p) => here || p.both);
    if (!pads.length && !here) return "";
    return `<g class="fp ${here ? "here" : "away"}" data-ref="${esc(f.ref)}"><title>${esc(f.ref)} · ${esc(f.value)}</title>
      ${here ? f.court.map((d) => `<path class="court" d="${d}"/>`).join("") : ""}${pads.map(padSvg).join("")}</g>`;
  }).join("");
  return `<svg class="pcb" viewBox="${x0 - m} ${y0 - m} ${w + 2 * m} ${h + 2 * m}" role="img"
    aria-label="The board seen from the ${partsSide === "B" ? "bottom (mirrored)" : "top"}">
    <g${flip}><path class="pcb-shape" d="${board.edges.join(" ")}" fill-rule="evenodd"/>${fps}</g>
    <g class="labels"></g></svg>`;
}

/** Light up the parts of the BOM line under the pointer (or clicked), mark those placed. */
function applyParts() {
  const svg = document.querySelector(".pcb");
  if (!svg || !board) return;
  const g = partsHover !== null ? board.bom[partsHover] : partsPinned !== null ? board.bom[partsPinned] : null;
  const lit = new Set(g ? g.refs : []);
  const done = new Set(board.bom.filter((b) => placed.has(groupKey(b))).flatMap((b) => b.refs));
  svg.classList.toggle("dim", lit.size > 0);
  svg.querySelectorAll(".fp").forEach((el) => {
    el.classList.toggle("hl", lit.has(el.dataset.ref));
    el.classList.toggle("done", done.has(el.dataset.ref));
  });
  document.querySelectorAll(".g-row").forEach((el) => {
    el.classList.toggle("hl", partsHover === +el.dataset.g || partsPinned === +el.dataset.g);
  });
  // labels, outside the mirrored group so they read the right way round
  const [x0, , x1] = board.bbox;
  const size = Math.max(x1 - x0, board.bbox[3] - board.bbox[1]) * 0.028;
  svg.querySelector(".labels").innerHTML = board.footprints.filter((f) => lit.has(f.ref) && f.side === partsSide)
    .map((f) => {
      const cx = (f.bbox[0] + f.bbox[2]) / 2, cy = (f.bbox[1] + f.bbox[3]) / 2;
      const x = partsSide === "B" ? x0 + x1 - cx : cx;
      // a ring to find it on a big board, and its name over it, not on it (under it at the top edge)
      const ring = Math.max(Math.hypot(f.bbox[2] - f.bbox[0], f.bbox[3] - f.bbox[1]) / 2, size * 0.6) + size * 0.25;
      const above = cy - ring - size * 0.6;
      const y = above - size / 2 > board.bbox[1] - size ? above : cy + ring + size * 0.6;
      return `<circle class="ring" cx="${x}" cy="${cy}" r="${ring}" stroke-width="${size * 0.14}"/>` +
        `<text x="${x}" y="${y}" font-size="${size}">${esc(f.ref)}</text>`;
    }).join("");
  const filter = partsFilter.trim().toLowerCase();
  document.querySelectorAll(".g-row").forEach((el) => {
    const b = board.bom[+el.dataset.g];
    const text = [b.refs.join(" "), b.value, b.footprint, b.mpn, b.lcsc].join(" ").toLowerCase();
    el.hidden = !!filter && !filter.split(/\s+/).every((w) => text.includes(w) || b.refs.some((r) => r.toLowerCase() === w));
  });
}

function partsSideOf(g) {
  const sides = new Set(board.footprints.filter((f) => g.refs.includes(f.ref)).map((f) => f.side));
  return sides.has(partsSide) || !sides.size ? partsSide : [...sides][0];
}

document.addEventListener("mouseover", (ev) => {
  if (view !== "parts" || !board) return;
  const row = ev.target.closest(".g-row");
  const fp = ev.target.closest(".fp");
  const next = row ? +row.dataset.g : fp ? board.bom.findIndex((b) => b.refs.includes(fp.dataset.ref)) : null;
  const value = next === -1 ? null : next;
  if (value !== partsHover) { partsHover = value; applyParts(); }
});

document.addEventListener("click", (ev) => {
  if (view !== "parts" || !board) return;
  if (ev.target.closest("input, button")) return;
  const row = ev.target.closest(".g-row");
  const fp = ev.target.closest(".fp");
  if (row) {
    const i = +row.dataset.g;
    partsPinned = partsPinned === i ? null : i;
    const side = partsSideOf(board.bom[i]);
    if (side !== partsSide) { partsSide = side; render(); }
    applyParts();
  } else if (fp) {
    const i = board.bom.findIndex((b) => b.refs.includes(fp.dataset.ref));
    if (i < 0) return;
    partsPinned = i;
    applyParts();
    const el = document.querySelector(`.g-row[data-g="${i}"]`);
    if (el) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
});

document.addEventListener("change", (ev) => {
  const box = ev.target.closest("[data-place]");
  if (!box || !board) return;
  const key = groupKey(board.bom[+box.dataset.place]);
  if (box.checked) placed.add(key); else placed.delete(key);
  savePlaced();
  render();
});

document.addEventListener("input", (ev) => {
  if (ev.target.id !== "parts-filter") return;
  partsFilter = ev.target.value;
  applyParts();
});

// --- screens --------------------------------------------------------------------------------

function welcome() {
  return `<div class="welcome"><div class="welcome-card">
    <span class="brand"><span class="brand-pad"></span><span class="brand-name">kicad-hub</span></span>
    <h1>Pick your KiCad project and I'll keep an eye on it.</h1>
    <p>Choose the folder with your project's .kicad_pro file. Each time you save in KiCad, it gets checked
      again, and this window says in plain words what is left before you can order the board.</p>
    <button type="button" class="pill primary" data-act="choose">Choose project folder</button>
    ${state.problem || chooseNote ? `<p class="choose-note" role="alert">${esc(chooseNote || state.problem)}</p>` : ""}
    ${themePicker("welcome")}
  </div></div>`;
}

function project() {
  const s = state.status;
  return `
  <nav class="nav full-only" aria-label="Sections">
    <span class="brand"><span class="brand-pad"></span><span class="brand-name">kicad-hub</span></span>
    <div class="sections">${sectionButtons("section")}</div>
    <div class="nav-bottom">
      ${themePicker("nav")}
      <p class="watching"><span class="dot"></span><span>Watching your project folder. Each time you save in KiCad,
        it gets checked again.</span></p>
      ${navSave()}
      <button type="button" class="pill on-mask" data-act="side">Beside KiCad</button>
      <button type="button" class="pill on-mask" data-act="choose">Another project</button>
      ${chooseNote ? `<p class="choose-note" role="alert">${esc(chooseNote)}</p>` : ""}
    </div>
  </nav>
  <main class="main">
    <div class="side-tabs side-only" role="group" aria-label="Sections">${sectionButtons("tab")}</div>
    ${view === "parts" ? partsMain() : view === "versions" ? versionsMain() : statusMain(s)}
  </main>`;
}

/** What waits in Versions, said on its button: news from others first. */
function versionsBadge() {
  const v = versionsInfo();
  if (!v || !v.repo) return "";
  const text = v.behind ? `${v.behind} new` : v.ahead && v.remote ? `${v.ahead} to send` : "";
  return text && `<span class="badge">${text}</span>`;
}

function sectionButtons(cls) {
  return [["status", "Status"], ["parts", "Parts"], ["versions", "Versions"]].map(([key, label]) =>
    `<button type="button" class="${cls}" data-view="${key}" ${view === key ? 'aria-current="page"' : ""}>${label}${key === "versions" ? versionsBadge() : ""}</button>`).join("");
}

function statusMain(s) {
  return `
    <header class="side-head side-only">
      <div class="side-top"><span class="meta">${meta(s)}</span>
        <button type="button" class="round" data-act="full" aria-label="Open the full window">${EXPAND}</button></div>
      <h1 class="headline">${esc(headline(s))}</h1>
      <span class="when">${esc(whenLine(s, true))}</span>
    </header>
    <header class="head full-only">
      <div class="head-text">
        <p class="meta">${meta(s)}</p>
        <h1 class="headline">${esc(headline(s))}</h1>
        <div class="when"><span class="muted">${esc(whenLine(s, false))}</span>
          <button type="button" class="pill" data-act="check" ${state.checking ? "disabled" : ""}>Check now</button></div>
      </div>
      ${summary(s)}
    </header>
    ${bothBanner()}${bothSaid() ? "" : versionsSaid()}
    <div class="side-only">${summary(s)}</div>
    <div class="columns">${rowsCards(s)}<div class="full-only order-col">${orderCard()}</div></div>
    ${sideOrder()}
    <div class="side-only side-versions">${sideSave()}</div>
    <div class="side-foot side-only">${themePicker("side")}</div>`;
}

// --- the keyboard ----------------------------------------------------------------------------
// Every render makes the page again, and a check ends every time KiCad saves: without this,
// whoever moves with the keyboard would be sent back to the start each time.

const MARKS = ["data-act", "data-view", "data-theme", "data-id", "data-g", "data-place", "data-side", "data-see", "data-offered", "data-back", "data-how", "name", "value"];
let lastFocus = null; // where the keyboard was, while its button is disabled or gone
let dialogFrom = null; // what opened the dialog, to go back to it

const dialogName = (root) => { const d = root.querySelector(".modal"); return d ? d.getAttribute("aria-labelledby") : ""; };

/** How to find the focused element again once the page is made anew. */
function whereFocus(root) {
  const el = document.activeElement;
  if (!el || el === document.body || !root.contains(el)) return lastFocus;
  const sel = el.id ? `#${CSS.escape(el.id)}` : el.tagName.toLowerCase() + MARKS.filter((m) => el.hasAttribute(m) && !(m === "value" && el.type !== "radio"))
    .map((m) => `[${m}="${CSS.escape(el.getAttribute(m))}"]`).join("");
  const from = "selectionStart" in el ? [el.selectionStart, el.selectionEnd] : null;
  return { sel, at: [...root.querySelectorAll(sel)].indexOf(el), from };
}

function goTo(root, where) {
  const all = [...root.querySelectorAll(where.sel)];
  const el = all[where.at] || all[0];
  if (!el) return false;
  if (el.tagName === "H1") el.tabIndex = -1;
  el.focus({ preventScroll: true });
  if (where.from && where.from[0] !== null && el === document.activeElement && el.value) el.setSelectionRange(...where.from);
  return el === document.activeElement;
}

function putFocus(root, here, dialogBefore) {
  if (document.activeElement && document.activeElement !== document.body) return; // in See what changed, over the page
  const dialog = dialogName(root);
  if (dialog && dialog !== dialogBefore) {
    if (!dialogBefore) dialogFrom = here;
    const first = root.querySelector(".modal input, .modal textarea") || root.querySelector(".modal button");
    if (first) first.focus();
    return;
  }
  if (!dialog && dialogBefore) { here = dialogFrom; dialogFrom = null; }
  if (!here || goTo(root, here)) { lastFocus = null; return; }
  const title = [...root.querySelectorAll("h1")].findIndex((h) => h.checkVisibility());
  lastFocus = root.querySelector(here.sel) || dialog ? here : null; // disabled for now: back to it later
  if (!lastFocus && title >= 0) goTo(root, { sel: "h1", at: title }); // gone: the section's title
}

const inReach = (box) => [...box.querySelectorAll("button, input, textarea, a[href]")].filter((el) => !el.disabled && el.checkVisibility());

document.addEventListener("keydown", (ev) => { // Tab goes round inside a dialog, never behind it
  if (ev.key !== "Tab") return;
  const box = document.querySelector("#changes:not([hidden])") || document.querySelector(".modal");
  if (!box) return;
  const all = inReach(box), at = all.indexOf(document.activeElement);
  if (!all.length) return;
  if (at < 0 || at === (ev.shiftKey ? 0 : all.length - 1)) {
    ev.preventDefault();
    all[ev.shiftKey ? all.length - 1 : 0].focus();
  }
}, true);

document.addEventListener("pointerdown", () => { lastFocus = null; }, true);

function render() {
  const root = document.getElementById("app");
  if (!core) {
    root.innerHTML = `<div class="welcome"><div class="welcome-card"><h1>Open kicad-hub from its app.</h1>
      <p>This page is the inside of the kicad-hub desktop app.</p></div></div>`;
    return;
  }
  if (!state) return;
  document.documentElement.dataset.theme = state.theme in THEMES ? state.theme : "green";
  root.classList.toggle("checking", !!state.checking);
  if (saving) { // keep what was typed: a check ending re-renders the page under the dialog
    for (const [id, key] of [["save-message", "message"], ["save-name", "name"], ["save-email", "email"]]) {
      const el = document.getElementById(id);
      if (el) saving[key] = el.value;
    }
  }
  if (naming) { const el = document.getElementById("change-name"); if (el) naming.name = el.value; }
  if (joining) readJoining();
  const here = whereFocus(root), dialogBefore = dialogName(root);
  root.innerHTML = state.project ? project() + saveDialog() + changeDialog() + githubDialog() + backDialog() + (closeDialog() || conflictDialog()) : welcome();
  if (offered) root.innerHTML += offeredDialog();
  translate(root);
  for (const el of root.querySelectorAll(".nav, .main, .welcome")) el.inert = !!dialogName(root); // under a dialog, not reachable
  putFocus(root, here, dialogBefore);
  if (view === "parts") applyParts();
}

// --- actions --------------------------------------------------------------------------------

async function chooseProject(index) { // of the ones offered, else in the system's dialog
  chooseNote = "";
  offered = null;
  try {
    const before = state.project && state.project.dir;
    state = await (index === undefined ? core.invoke("choose_project", { title: tr("Choose your KiCad project folder") }) : core.invoke("choose_offered", { index }));
    if (state.project && state.project.dir !== before) { // nothing said about the other project stays
      notice = null; orderNote = ""; versionsNote = null; partsNote = null; partsPinned = null; partsHover = null; partsFilter = "";
      allVersions = false; goingBack = null;
      board = null; boardFor = undefined;
    }
  } catch (e) {
    const text = String(e && e.message ? e.message : e);
    if (text.startsWith("several:")) offered = JSON.parse(text.slice("several:".length));
    else chooseNote = text;
  }
  render();
}

function offeredDialog() {
  if (!offered) return "";
  const alike = new Set(offered.projects.map((p) => p.name)).size < offered.projects.length;
  return `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="offered-title"><div class="modal-card">
    <h2 id="offered-title">Which project?</h2>
    <p class="muted">There are ${words(offered.projects.length)} in "${esc(offered.folder)}".</p>
    <ul class="offered">${offered.projects.map((p, i) => `<li><button type="button" data-offered="${i}" translate="no"><strong>${esc(alike ? p.folder : p.name)}</strong>
      <span class="muted">${esc(alike ? p.name : p.folder)}</span></button></li>`).join("")}</ul>
    <div class="modal-buttons"><button type="button" class="pill" data-act="offered-cancel">Cancel</button>
      <button type="button" class="pill" data-act="choose">Another folder</button></div>
  </div></div>`;
}

async function act(name, args) {
  try {
    const next = await core.invoke(name, args || {});
    if (next && typeof next === "object") { state = next; render(); }
  } catch (e) {
    state = Object.assign({}, state, { problem: String(e && e.message ? e.message : e) });
    render();
  }
}

document.addEventListener("click", (ev) => {
  const el = ev.target.closest("button");
  if (!el || !core) return;
  if (el.dataset.theme) {
    state = Object.assign({}, state, { theme: el.dataset.theme }); // at once, before the core answers
    render();
    act("set_theme", { theme: el.dataset.theme });
  } else if (el.dataset.see) openChanges(el.dataset.see, el.dataset.who);
  else if (el.dataset.language) {
    setLanguage(el.dataset.language);
    render();
    const again = [...document.querySelectorAll("[data-language]")].find((b) => b.checkVisibility());
    if (again) again.focus(); // it says the other language now
  } else if (el.dataset.how) { fixing = fixing === el.dataset.how ? null : el.dataset.how; render(); }
  else if (el.dataset.back) { goingBack = (versionsInfo().history || []).find((h) => h.id === el.dataset.back) || null; render(); }
  else if (el.dataset.act === "back-cancel") { goingBack = null; render(); }
  else if (el.dataset.act === "back-go") { const { id } = goingBack; goingBack = null; versionAct("go_back_to", { id }); }
  else if (el.dataset.act === "all-versions") { allVersions = true; render(); }
  else if (el.dataset.offered) chooseProject(+el.dataset.offered);
  else if (el.dataset.act === "offered-cancel") { offered = null; render(); }
  else if (el.dataset.act === "open-github") versionAct("open_github");
  else if (el.dataset.act === "choose") chooseProject();
  else if (el.dataset.act === "check") act("check_now");
  else if (el.dataset.view) {
    view = el.dataset.view;
    partsHover = null;
    if (!versionsBusy) versionsNote = null;
    else versionsNote.at = view; // still going: it is said where the user is
    render();
    window.scrollTo(0, 0);
  }
  else if (el.dataset.act === "themes") { themesOpen = !themesOpen; render(); }
  else if (el.dataset.side) { partsSide = el.dataset.side; render(); }
  else if (el.dataset.act === "unplace") { placed = new Set(); savePlaced(); render(); }
  else if (el.classList.contains("show-parts")) showParts(+el.dataset.g);
  else if (el.dataset.act === "order") orderAct("prepare_order");
  else if (el.dataset.act === "save" || el.dataset.act === "keep") {
    saving = { first: el.dataset.act === "keep", message: "" };
    render();
    const box = document.getElementById("save-message");
    if (box) box.focus();
  } else if (el.dataset.act === "save-cancel") { saving = null; render(); }
  else if (el.dataset.act === "save-go") saveGo();
  else if (el.dataset.act === "change") {
    naming = { name: "" };
    render();
    document.getElementById("change-name").focus();
  } else if (el.dataset.act === "change-cancel") { naming = null; render(); }
  else if (el.dataset.act === "change-go") changeGo();
  else if (el.dataset.act === "github") {
    joining = { address: "", checks: true };
    render();
    document.querySelector("[data-act='github-new']").focus();
  } else if (el.dataset.act === "github-cancel") { joining = null; render(); }
  else if (el.dataset.act === "github-new") newRepository();
  else if (el.dataset.act === "github-go") githubGo();
  else if (el.dataset.act === "checks") versionAct("add_checks");
  else if (el.dataset.act === "send") versionAct("send_review");
  else if (el.dataset.act === "update") versionAct("update_project");
  else if (el.dataset.act === "main") versionAct("back_to_main");
  else if (el.dataset.act === "accept") versionAct("open_review").then(() => {
    if (versionsNote === null) {
      say(true, "GitHub opens in your browser: merge the change there once its checks are green, then come back and press Back to main.");
      render();
    }
  });
  else if (el.dataset.act === "conflict-go" || el.dataset.act === "conflict-abort") {
    const keep = Object.fromEntries((versionsInfo().conflicts || []).filter((f) => sides[f.path]).map((f) => [f.path, sides[f.path]]));
    keepSides({ keep, abort: el.dataset.act === "conflict-abort" });
  }
  else if (el.dataset.act === "close-cancel") { closing = null; render(); }
  else if (el.dataset.act === "close-retry" || el.dataset.act === "close-anyway") {
    const { name, args } = closing;
    const again = { ...args, anyway: el.dataset.act === "close-anyway" };
    if (name === "keep_sides") keepSides(again); else versionAct(name, again);
  }
  else if (el.dataset.act === "package") orderAct("open_package");
  else if (el.dataset.act === "quote") orderAct("open_quote");
  else if (el.dataset.act === "side") act("set_mode", { mode: "side" });
  else if (el.dataset.act === "full") act("set_mode", { mode: "full" });
  else if (el.classList.contains("show")) showInKiCad(el.dataset.id);
});

// In the strip the whole row is the button (there is no room for one).
document.addEventListener("click", (ev) => {
  if (ev.target.closest("button, .guide") || !core) return;
  const row = ev.target.closest(".row.can-show");
  if (row && window.matchMedia("(max-width: 719px)").matches) showInKiCad(row.dataset.id);
});

document.addEventListener("change", (ev) => {
  if (!ev.target.closest(".conflicts")) return;
  sides[ev.target.dataset.path] = ev.target.value;
  const go = document.querySelector("[data-act='conflict-go']");
  go.disabled = versionsBusy || (versionsInfo().conflicts || []).some((f) => !sides[f.path]);
});

async function showParts(i) {
  const g = board.bom[i];
  const ids = board.footprints.filter((f) => g.refs.includes(f.ref) && f.uuid).map((f) => f.uuid);
  partsNote = { ok: true, message: "Asking KiCad…" };
  render();
  try {
    const r = await core.invoke("show_footprints", { ids });
    partsNote = { ok: !!r.ok, message: r.message };
  } catch (e) {
    partsNote = { ok: false, message: String(e && e.message ? e.message : e) };
  }
  render();
}

async function orderAct(name) {
  orderNote = "";
  try {
    const next = await core.invoke(name, {});
    if (next && typeof next === "object") state = next;
  } catch (e) {
    orderNote = String(e && e.message ? e.message : e);
  }
  render();
}

async function showInKiCad(id) {
  notice = { ok: true, message: "Asking KiCad…", id };
  render();
  try {
    const r = await core.invoke("show_in_kicad", { id });
    notice = { ok: !!r.ok, message: r.message, id };
  } catch (e) {
    notice = { ok: false, message: String(e && e.message ? e.message : e), id };
  }
  render();
}

(async function start() {
  render();
  if (!core) return;
  await core.listen("state", (event) => { state = event.payload; render(); });
  await act("get_state");
})();

async function changeGo() {
  const name = document.getElementById("change-name").value;
  naming = { name, busy: true };
  render();
  try {
    const r = await core.invoke("new_change", { name });
    naming = null;
    say(true, r.message);
  } catch (e) {
    naming = { name, error: String(e && e.message ? e.message : e) };
  }
  render();
}

function readJoining() {
  const address = document.getElementById("github-address"), checks = document.getElementById("github-checks");
  if (address) Object.assign(joining, { address: address.value, checks: checks.checked });
}

async function newRepository() {
  readJoining();
  joining.error = "";
  try {
    await core.invoke("new_repository", {});
  } catch (e) {
    if (joining) joining.error = String(e && e.message ? e.message : e);
  }
  render();
  const box = document.getElementById("github-address");
  if (box) box.focus();
}

async function githubGo() {
  readJoining();
  Object.assign(joining, { busy: true, error: "" });
  render();
  try {
    const r = await core.invoke("connect_github", { address: joining.address, checks: joining.checks });
    joining = null;
    say(true, r.message);
  } catch (e) {
    Object.assign(joining, { busy: false, error: String(e && e.message ? e.message : e) });
  }
  render();
}

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && joining && !joining.busy) { joining = null; render(); }
  // preventDefault: the dialog closes, the focus goes back to the button that opened it, and this same Enter would press it
  if (ev.key === "Enter" && joining && !joining.busy && ev.target.id === "github-address") { ev.preventDefault(); githubGo(); }
  if (ev.key === "Escape" && (saving || naming || closing || offered || goingBack) && !(saving || naming || {}).busy) {
    saving = null; naming = null; closing = null; offered = null; goingBack = null;
    render();
  }
  // in the note, Enter is a new line and Ctrl+Enter saves
  if (ev.key === "Enter" && saving && !saving.busy && (["save-name", "save-email"].includes(ev.target.id)
      || (ev.target.id === "save-message" && (ev.ctrlKey || ev.metaKey)))) { ev.preventDefault(); saveGo(); }
  if (ev.key === "Enter" && naming && !naming.busy && ev.target.id === "change-name") { ev.preventDefault(); changeGo(); }
});
