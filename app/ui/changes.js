// "See what changed": two versions of the schematic and the board, one on top of the other.
// The engine compares them (`kicad_hub.py changes`, scripts/changes.py) and gives each page
// as pieces of SVG: in both, only before, only after. It has its own element, outside #app,
// so a check ending does not redraw it under the user's zoom.
"use strict";

const changesBox = document.getElementById("changes");
let changes = null; // {what, who, busy, error, pages, page, show, box, place}
let changesFrom = null; // where the keyboard was

function changesText() {
  const who = changes.who;
  if (changes.what === "conflict") return { title: who ? `Yours and ${who}'s` : "Yours and the one on GitHub", before: "Yours", after: who ? `${who}'s` : "On GitHub",
    gone: "Only in yours", new: who ? `Only in ${who}'s` : "Only on GitHub" };
  if (changes.what === "incoming") return { title: who ? `What ${who} changed on GitHub` : "What changed on GitHub", before: "Before", after: "On GitHub" };
  if (changes.what.startsWith("since:")) return { title: `What has changed since "${changes.who}"`, before: "Then", after: "Now" };
  return { title: "What you changed since the last saved version", before: "Last version", after: "Now" };
}

async function openChanges(what, who) {
  const mine = changes = { what, who: who && who !== "You" ? who : "", busy: true, pages: [], page: 0, show: "both", box: null, place: -1 };
  changesFrom = whereFocus(document.getElementById("app"));
  renderChanges();
  try {
    const r = await core.invoke("see_changes", { what });
    if (changes !== mine) return; // closed meanwhile
    mine.pages = (r && r.pages) || [];
    mine.refilled = (r && r.refilled) || [];
    if (!r || r.state !== "done") mine.error = (r && r.message) || "The two versions could not be drawn.";
  } catch (e) {
    if (changes !== mine) return;
    mine.error = String(e && e.message ? e.message : e);
  }
  mine.busy = false;
  if (mine.pages.length) mine.box = fitChanges(mine.pages[0]);
  renderChanges();
}

function closeChanges() {
  changes = null;
  renderChanges();
  if (changesFrom) goTo(document.getElementById("app"), changesFrom);
}

/** The part of the page with every change, with some air around it. */
function fitChanges(page) {
  if (!page.areas.length) return page.box;
  const x0 = Math.min(...page.areas.map((a) => a[0])), y0 = Math.min(...page.areas.map((a) => a[1]));
  const x1 = Math.max(...page.areas.map((a) => a[0] + a[2])), y1 = Math.max(...page.areas.map((a) => a[1] + a[3]));
  return around([x0, y0, x1 - x0, y1 - y0], page);
}

function around([x, y, w, h], page) {
  const least = Math.max(page.box[2], page.box[3]) / (page.kind === "sch" ? 7 : 8); // not a lone corner filling the window
  const nw = Math.max(w * 1.3, least), nh = Math.max(h * 1.3, least * 0.7);
  return [x + w / 2 - nw / 2, y + h / 2 - nh / 2, nw, nh];
}

/** The vias and round pads, drawn again as a ring over the rest: one more on a copper zone
    is copper over copper, and its frame looked empty. */
const rounds = (drawing) => (drawing.match(/<circle class="f"[^>]*>/g) || []).join("").replace(/class="f"/g, 'class="ring"');

function changesDrawing(page) {
  const [x, y, w, h] = page.box;
  const line = Math.max(w, h) / 1400;
  return `<svg class="sheet ${esc(page.kind)}" data-show="${changes.show}" viewBox="${changes.box.join(" ")}" role="img"
      aria-label="${esc(page.title)}: ${plural(page.areas.length, "place")} changed">
    <defs><mask id="ch-mask" maskUnits="userSpaceOnUse" x="${x}" y="${y}" width="${w}" height="${h}"><use href="#ch-gone" color="#fff"/></mask></defs>
    ${page.outline ? `<g class="same">${page.outline}</g>` : ""}
    <g class="gone"><g id="ch-gone">${page.gone}</g></g>
    <g class="new"><g id="ch-new">${page.new}</g></g>
    <g class="same overlap" mask="url(#ch-mask)"><use href="#ch-new"/></g>
    <g class="same">${page.same}</g>
    ${page.kind === "pcb" ? `<g class="gone rings">${rounds(page.gone)}</g><g class="new rings">${rounds(page.new)}</g>` : ""}
    <g class="places" stroke-width="${line * 1.5}">${page.areas.map((a) =>
      `<rect x="${a[0]}" y="${a[1]}" width="${a[2]}" height="${a[3]}" rx="${line * 4}"/>`).join("")}</g>
  </svg>`;
}

/** KiCad draws the edge of a copper zone a little differently each time it fills it. */
function refilledNote() {
  const n = (changes.refilled || []).length;
  return n ? `<p class="changes-refilled">KiCad also filled the copper again on ${plural(n, changes.pages.length ? "more layer" : "layer")}: no edge moved more than 0.05 mm, so there is nothing to see there.</p>` : "";
}

function renderChanges() {
  changesBox.hidden = !changes;
  document.getElementById("app").inert = !!changes;
  if (!changes) { changesBox.innerHTML = ""; return; }
  const text = changesText(), page = changes.pages[changes.page];
  let body;
  if (changes.busy) body = `<p class="changes-say" role="status">Drawing both versions with KiCad… The first time takes some seconds.</p>`;
  else if (changes.error) body = `<p class="changes-say" role="alert">${esc(changes.error)}</p>`;
  else if (!page) body = `<p class="changes-say">Nothing drawn is different. If the files changed, it was in what a drawing doesn't show: rules, net classes, properties of a part…</p>${refilledNote()}`;
  else {
    body = `<div class="changes-body"><nav class="changes-pages" aria-label="Changed pages">${changes.pages.map((p, i) =>
      `<button type="button" data-ch-page="${i}" ${i === changes.page ? 'aria-current="page"' : ""}><strong>${esc(p.title)}</strong>
        <span>${p.state === "new" ? "new" : p.state === "gone" ? "removed" : plural(p.areas.length, "place")}</span></button>`).join("")}${refilledNote()}</nav>
      <div class="changes-stage">${changesDrawing(page)}
        <div class="changes-tools">
          <div class="seg" role="group" aria-label="Version shown">${[["both", "Both"], ["before", text.before], ["after", text.after]].map(([k, l]) =>
            `<button type="button" data-ch-show="${k}" aria-pressed="${changes.show === k}">${esc(l)}</button>`).join("")}</div>
          ${page.areas.length > 1 ? `<button type="button" class="pill" data-ch="next">Next place</button>` : ""}
          <button type="button" class="pill" data-ch="fit">All the changes</button>
          <button type="button" class="pill" data-ch="page">${page.kind === "sch" ? "Whole sheet" : "Whole board"}</button>
          <span class="changes-not">Not in the drawing: ${page.kind === "sch" ? "properties of the parts that are hidden." : "the board's thickness, its rules and net names."}</span>
        </div></div></div>`;
  }
  changesBox.innerHTML = `<div class="changes-head"><h2 id="changes-title">${esc(text.title)}</h2>
      ${page ? `<p class="changes-key"><span class="key-gone">${esc(text.gone || "Removed")}</span>
        <span class="key-new">${esc(text.new || "Added")}</span><span class="key-same">The same</span></p>` : ""}
      <button type="button" class="pill" data-ch="close">Close</button></div>${body}`;
  translate(changesBox);
  changesBox.querySelector("[data-ch='close']").focus({ preventScroll: true });
}

function showBox(box) {
  changes.box = box;
  const svg = changesBox.querySelector(".sheet");
  if (svg) svg.setAttribute("viewBox", box.join(" "));
}

changesBox.addEventListener("click", (ev) => {
  const el = ev.target.closest("button");
  if (!el || !changes) return;
  const page = changes.pages[changes.page];
  if (el.dataset.ch === "close") closeChanges();
  else if (el.dataset.ch === "fit") showBox(fitChanges(page));
  else if (el.dataset.ch === "page") showBox(page.box);
  else if (el.dataset.ch === "next") {
    changes.place = (changes.place + 1) % page.areas.length;
    showBox(around(page.areas[changes.place], page));
  } else if (el.dataset.chShow || el.dataset.chPage) {
    if (el.dataset.chShow) changes.show = el.dataset.chShow;
    else Object.assign(changes, { page: Number(el.dataset.chPage), place: -1, box: fitChanges(changes.pages[Number(el.dataset.chPage)]) });
    const again = el.dataset.chShow ? `[data-ch-show="${el.dataset.chShow}"]` : `[data-ch-page="${el.dataset.chPage}"]`;
    renderChanges();
    changesBox.querySelector(again).focus();
  }
});

/** Where a point of the window is on the page: the drawing is centred, never stretched. */
function onPage(svg, ev) {
  const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(svg.getScreenCTM().inverse());
  return [p.x, p.y];
}

changesBox.addEventListener("wheel", (ev) => {
  const svg = ev.target.closest(".sheet");
  if (!svg) return;
  ev.preventDefault();
  const page = changes.pages[changes.page], [px, py] = onPage(svg, ev), [x, y, w, h] = changes.box;
  const most = Math.max(page.box[2] / w, page.box[3] / h) * 1.5, least = Math.max(page.box[2], page.box[3]) / 400 / Math.max(w, h);
  const f = Math.min(most, Math.max(least, Math.exp(Math.sign(ev.deltaY) * Math.min(Math.abs(ev.deltaY), 100) / 400)));
  showBox([px - (px - x) * f, py - (py - y) * f, w * f, h * f]);
}, { passive: false });

changesBox.addEventListener("pointerdown", (ev) => {
  const svg = ev.target.closest(".sheet");
  if (!svg || ev.button) return;
  const from = onPage(svg, ev);
  svg.setPointerCapture(ev.pointerId);
  const move = (e) => {
    const at = onPage(svg, e), [x, y, w, h] = changes.box;
    showBox([x + from[0] - at[0], y + from[1] - at[1], w, h]);
  };
  svg.addEventListener("pointermove", move);
  const stop = () => svg.removeEventListener("pointermove", move);
  svg.addEventListener("pointerup", stop, { once: true });
  svg.addEventListener("pointercancel", stop, { once: true });
});

// Before the page's own Escape, which would also close the dialog under this one
document.addEventListener("keydown", (ev) => {
  if (!changes || ev.key !== "Escape") return;
  ev.stopImmediatePropagation();
  closeChanges();
}, true);
