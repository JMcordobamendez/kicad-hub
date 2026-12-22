/** The page in the language of whoever uses it. The page, the engine and the app's core speak
    English; here each text is changed for its translation (es.js) as the page is made, by
    exact sentence or by pattern (the one with most words of its own first). One without a translation stays in English: never an error. */

const LANGUAGES = { en: null, es: SPANISH };
let language = (() => {
  let kept = null;
  try { kept = localStorage.getItem("kh-language"); } catch (e) { /* not kept: the system's */ }
  if (kept in LANGUAGES) return kept;
  return /^es\b/i.test(navigator.language || "") ? "es" : "en";
})();

function setLanguage(next) {
  language = next;
  try { localStorage.setItem("kh-language", next); } catch (e) { /* not kept: fine */ }
}

/** For the dates: the day before the month in both. */
const locale = () => (language === "en" ? "en-GB" : language);

const HOLES = { n: "([\\d.,]+)", o: "(\\S+)", x: "(.+?)", k: "(.+?)", l: "(.+?)", m: "(.+? and .+?)", w: "(\\w+)", a: "(Schematic|Board|In sync|Parts|Datasheets)" };

/** [["{k} and {k} overlap", "$1 y $2 se solapan"], …] -> a function from English to it, or null. */
function translator({ phrases, and, contract }) {
  const exact = new Map(), patterns = [], known = new Map();
  for (const [from, to] of phrases) {
    if (!/\{[noxklmwa]\}/.test(from)) { exact.set(from, to); continue; }
    const holes = [];
    const source = from.split(/(\{[noxklmwa]\})/).map((bit) => {
      const hole = /^\{(.)\}$/.exec(bit);
      if (!hole) return bit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      holes.push(hole[1]);
      return HOLES[hole[1]];
    }).join("");
    patterns.push({ regex: new RegExp(`^${source}$`, "s"), to, holes, fixed: from.replace(/\{m\}/g, " and ").replace(/\{.\}/g, "").length });
  }
  patterns.sort((a, b) => b.fixed - a.fixed); // the one that says most first: "A hole of {k} is…" before "{k} is…"
  const upper = (s) => s[0].toUpperCase() + s.slice(1);
  /** {x} as it is; {k} translated when it has one; {l} a list of names, "A, B and C". */
  const fill = (hole, text) => (hole === "l" || hole === "m" ? and(text.split(/, | and /).map((t) => find(t) || t)) 
    : "xno".includes(hole) ? versionName(text) : find(hole === "w" ? text.toLowerCase() : text) || text);

  const SENTENCES = /(?<=[.?!…]) (?=[A-Z"(\d])/;

  function whole(text) {
    if (exact.has(text)) return exact.get(text);
    const each = parts(text, SENTENCES, " ", true);
    if (each !== null) return each;
    const beside = parts(text, " · ", " · ", false);
    if (beside !== null) return beside;
    for (const { regex, to, holes } of patterns) {
      const m = regex.exec(text);
      if (m) return contract(to.replace(/\$(\d)/g, (_, i, at) => {
        const piece = fill(holes[i - 1], m[i]);
        return at && /^(An?|The|Pad) /.test(m[i]) ? piece[0].toLowerCase() + piece.slice(1) : piece; // no longer first
      }));
    }
    return null;
  }

  function parts(text, at, join, all) { // several things in one text: each on its own
    const bits = text.split(at);
    if (bits.length < 2) return null;
    const done = bits.map((b) => (/[A-Za-z]{2}/.test(b) ? find(b) : b));
    if (all ? done.some((d) => d === null) : done.every((d, i) => d === null || d === bits[i])) return null;
    return done.map((d, i) => d ?? bits[i]).join(join);
  }

  function look(text) {
    const same = whole(text);
    if (same !== null) return same;
    if (/^[A-Z]/.test(text)) { // "A GND track", at the start of a sentence, and "a GND track"
      const low = whole(text[0].toLowerCase() + text.slice(1));
      if (low !== null) return upper(low);
    }
    return parts(text, ", ", ", ", true);
  }

  function find(text) {
    if (!known.has(text)) known.set(text, look(text));
    return known.get(text);
  }
  return find;
}

const TRANSLATORS = Object.fromEntries(Object.entries(LANGUAGES).filter(([, t]) => t).map(([key, t]) => [key, translator(t)]));

/** The text in the language chosen, with the spaces around it; as it is when it has none. */
function tr(text) {
  const find = TRANSLATORS[language];
  if (!find || !/[A-Za-z]{2}/.test(text)) return text;
  const [, before, words, after] = /^(\s*(?:· )?)(.*?)((?: ·)?\s*)$/s.exec(text);
  return before + (find(words.replace(/\s+/g, " ")) || words) + after;
}

/** What people wrote (messages, names, values) and the names of files: never translated. */
const THEIRS = ".mono, .meta, textarea, [translate='no']";

function translate(root) {
  document.documentElement.lang = language;
  if (!TRANSLATORS[language]) return;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (!node.parentElement.closest(THEIRS)) {
      const text = tr(node.data);
      if (text !== node.data) node.data = text;
    }
  }
  for (const name of ["aria-label", "placeholder", "title"]) {
    for (const el of root.querySelectorAll(`[${name}]`)) {
      if (!el.closest("[translate='no']")) el.setAttribute(name, tr(el.getAttribute(name)));
    }
  }
}

/** A version's name is what somebody wrote, except the beginning that the app puts when going back. */
function versionName(name) {
  return String(name || "").replace(/^((Back to|Before going back to): )+/, (all) => all.replace(/[^:]+(?=: )/g, (part) => {
    const own = tr(part.trim());
    return part.startsWith(" ") ? ` ${own}` : own;
  }));
}
