/** How to fix each thing of the list: the steps in KiCad and a drawing of before and after.
    [X] is a key, *File → Board Setup* a menu, with the names KiCad 10 gives them. */

const NOT_A_PROBLEM = "Is it fine as it is? In KiCad, *Inspect → {0}*, right-click it and *Exclude this violation*: it won't come back.";
const DRC_FINE = NOT_A_PROBLEM.replace("{0}", "Design Rules Checker");
const ERC_FINE = NOT_A_PROBLEM.replace("{0}", "Electrical Rules Checker");

const GUIDES = {
  apart: { art: "apart", steps: ["Click the one that has room around it and move it away with [M].",
    "If it is a track, drag it with [D] instead: it stays joined at both ends.", "Press [B] to fill the copper zones again."] },
  edge: { art: "edge", steps: ["Move it away from the edge of the board with [M].",
    "If it has to be there, a connector for example, make the board a little bigger: move that line of the *Edge.Cuts* layer.", "Press [B] to fill the copper zones again."] },
  join: { art: "join", steps: ["On the board, look for the thin line between the two: it is the connection still to draw.",
    "Press [X], click one end and follow the line to the other. [V] goes through to the other side of the board.",
    "If it is ground, draw a copper zone over it and press [B] to fill it."] },
  short: { art: "short", steps: ["Delete the piece of track where the two touch, with [Del].", "Draw it again with [X], round the other one or on the other side of the board ([V])."] },
  overlap: { art: "overlap", steps: ["Move one of the parts with [M] until the outlines around them no longer touch. [R] turns it.",
    "Move its tracks with it, or draw them again.", DRC_FINE] },
  silk: { art: "silk", steps: ["Click the text or the drawing, not the part, and move it with [M] to an empty place.",
    "Is there no room? Make it smaller: press [E] and change its size.", "If it is of no use to you, press [E] and untick *Visible*. The board works the same without it."] },
  text: { art: "silk", steps: ["Click it and press [E].", "Make its height and its line thickness at least what the row says.", "To change many at once: *Edit → Edit Text & Graphics Properties*."] },
  width: { art: "width", steps: ["Click the track and press [U]: it takes the whole of it.", "Press [E] and set a width within what the row says.",
    "To have the next ones right from the start: *File → Board Setup → Net Classes*."] },
  drill: { art: "drill", steps: ["Click it and press [E].", "Set its hole and its diameter within what the row says. A usual via is 0.3 mm of hole and 0.6 mm of diameter.",
    "If it is a pad of a part, choose another footprint for it: the hole is made for its legs."] },
  outline: { art: "outline", steps: ["Hide every layer but *Edge.Cuts*, to see just the outline.", "Look for the corner where two lines don't meet, and drag one end onto the other.",
    "Check that no line is drawn twice: click it, press [Del], and see if another one stays."] },
  loose: { art: "loose", steps: ["If it is a leftover, click it and press [Del].", "If it was going somewhere, draw the rest with [X].",
    "To clear them all at once: *Tools → Cleanup Tracks & Vias*."] },
  zone: { art: "loose", steps: ["Click the zone and press [E]: check that its net is the right one.", "Press [B] to fill it again.", "To join a loose piece to the rest, put a via on it ([V]) or give it more room."] },
  sync: { art: "sync", steps: ["In the board editor: *Tools → Update PCB from Schematic* ([F8]).", "Read the list of changes and press *Update PCB*.",
    "New parts stay on the pointer: click to leave them, then place them and draw their tracks."] },
  extra: { art: "sync", steps: ["If you no longer want it, click it on the board and press [Del].", "If you do, add it to the schematic, with the same name.",
    "Then, in the board editor: *Tools → Update PCB from Schematic* ([F8])."] },
  library: { art: "library", steps: ["Did you change it on purpose? Then leave it: it works as it is.", "If not, right-click the part and choose *Update Footprint* or *Update Symbol*.",
    "If KiCad says that it can't find the library: *Preferences → Manage Footprint Libraries* or *Manage Symbol Libraries*."] },
  footprint: { art: "library", steps: ["In the schematic, click the part and press [E].", "In *Footprint*, choose the one with the size and the number of pads of the part you will buy: it is in its datasheet.",
    "Then, in the board editor: *Tools → Update PCB from Schematic* ([F8])."] },
  pin: { art: "pin", steps: ["If the pin should go somewhere, press [W] and draw a wire from its end.", "If it is not used, press [Q] and click its end: that X says that you left it so on purpose.",
    "Not sure? Its datasheet says what to do with the pins not used."] },
  power: { art: "power", steps: ["Does the power come in through a connector or a battery? Then the board is fine, KiCad just can't tell.",
    "Press [P], look for *PWR_FLAG* and put it on that wire. Ground usually needs another one.", "If nothing feeds that wire, the part gets no power: join it to its supply."] },
  outputs: { art: "short", steps: ["Look at the wire that joins the two: one of them is probably on the wrong one.", "Two outputs pushing the same wire can burn: join them only if their datasheets say so.",
    "If the wires are right, it is just how the pin is described in its symbol.", ERC_FINE] },
  wire: { art: "loose", steps: ["If it is a leftover, click it and press [Del].", "If it was going somewhere, press [W] and draw it up to the end of the pin: the little circle goes away.",
    "A label has to touch the wire: move it with [M] onto it."] },
  names: { art: "number", field: "VCC", was: "Vcc", steps: ["Click one of the two and press [E].", "Write the same name in both if they are the same wire, capitals included, or different ones if they are not."] },
  annotate: { art: "number", field: "R1", was: "R?", steps: ["In the schematic: *Tools → Annotate Schematic*.", "Press *Annotate*: each part gets a number of its own.",
    "Then, in the board editor: *Tools → Update PCB from Schematic* ([F8])."] },
  grid: { art: "grid", steps: ["Select it all with [Ctrl]+[A], right-click and choose *Align Items to Grid*.", "Look over the wires: each must still end on its pin.",
    "Keep the grid at 50 mils while you draw schematics: it is the one of KiCad's symbols."] },
  unit: { art: "library", steps: ["This part comes in several pieces, and one is not in the schematic. Often it is the one with its power pins.",
    "Press [A], look for the same part, and place the unit that is missing.", "If you don't need it, tie its inputs as its datasheet says."] },
  number: { art: "number", steps: ["Look for the part in jlcpcb.com/parts or lcsc.com. The number beginning with C is its LCSC code.",
    "In the schematic, click the part, press [E], and with *+* add a field called LCSC with that code. Or one called MPN with the maker's number.",
    "For many at once: *Tools → Bulk Edit Symbol Fields*, a table of all of them."] },
  field: { art: "number", field: "10k", steps: ["In the schematic, click the part and press [E].", "Fill in the field that the row says. If it is not there, add it with *+*.",
    "For many at once: *Tools → Bulk Edit Symbol Fields*, a table of all of them."] },
  voltage: { art: "number", field: "100nF 50V", was: "100nF", steps: ["See the highest voltage of the wires that it joins, and choose twice that or more: for 5 V, one of 10 V or 16 V.",
    "In the schematic, click it, press [E] and write it in the value: 100nF 50V."] },
  datasheet: { art: "number", field: "…/R.pdf", steps: ["Open the part's page in the shop and copy the link to its PDF.", "In the schematic, click the part, press [E] and paste it in *Datasheet*.",
    "Save the schematic: the list is checked again by itself."] },
};

const GUIDE_OF = {};
for (const [guide, kinds] of Object.entries({
  apart: "clearance hole_clearance hole_to_hole courtyard_clearance solder_mask_bridge solder_mask_sliver copper_sliver diff_pair_gap_out_of_range",
  edge: "copper_edge_clearance edge_clearance",
  join: "unconnected_items",
  short: "shorting_items tracks_crossing",
  overlap: "courtyards_overlap npth_inside_courtyard pth_inside_courtyard",
  silk: "silk_overlap silk_clearance silk_over_copper silk_over_via silk_edge_clearance silk_board_edge_clearance text_on_edge_cuts",
  text: "text_height text_thickness",
  width: "track_width connection_width",
  drill: "drill_out_of_range microvia_drill_out_of_range via_diameter annular_width",
  outline: "invalid_outline",
  loose: "track_dangling via_dangling track_not_centered_on_via track_segment_length track_angle holes_co_located",
  zone: "isolated_copper starved_thermal zones_intersect",
  sync: "missing_footprint net_conflict footprint_symbol_mismatch footprint_symbol_field_mismatch",
  extra: "extra_footprint duplicate_footprints",
  library: "lib_footprint_issues lib_footprint_mismatch lib_symbol_issues lib_symbol_mismatch",
  footprint: "footprint_filters_mismatch footprint_filter footprint_link_issues footprint_type_mismatch missing_courtyard malformed_courtyard through_hole_pad_without_hole padstack_invalid different_unit_footprint",
  pin: "pin_not_connected pin_not_driven no_connect_connected no_connect_dangling",
  power: "power_pin_not_driven ground_pin_not_ground",
  outputs: "pin_to_pin",
  wire: "wire_dangling unconnected_wire_endpoint label_dangling isolated_pin_label single_global_label label_multiple_wires four_way_junction",
  names: "similar_labels similar_power similar_label_and_power same_local_global_label multiple_net_names hier_label_mismatch duplicate_sheet_names",
  annotate: "unannotated duplicate_reference",
  grid: "endpoint_off_grid",
  unit: "missing_unit missing_input_pin missing_power_pin missing_bidi_pin",
  number: "no_part_number",
  field: "missing_value missing_package missing_manufacturer unit_value_mismatch",
  voltage: "missing_voltage",
  datasheet: "no_datasheet broken_datasheet",
})) for (const kind of kinds.split(" ")) GUIDE_OF[kind] = guide;

const guideOf = (item) => GUIDES[GUIDE_OF[item.kind] || (/^missing_/.test(item.kind || "") && item.area === "parts" ? "field" : "")] || null;

// --- the drawings: how it is, an arrow, how it should be --------------------------------------
// Copper is .g-cu, the print .g-ink, what is wrong .g-bad and what is right .g-ok (app.css).

const pads = (x, y, gap = 26) => `<rect class="g-cu" x="${x}" y="${y}" width="16" height="22" rx="3"/><rect class="g-cu" x="${x + gap}" y="${y}" width="16" height="22" rx="3"/>`;
const box = (x, y, w, h, cls = "g-line") => `<rect class="${cls}" x="${x}" y="${y}" width="${w}" height="${h}" rx="3"/>`;
const path = (d, cls = "g-track") => `<path class="${cls}" d="${d}"/>`;
const ring = (x, y, r = 11) => `<circle class="g-bad" cx="${x}" cy="${y}" r="${r}"/>`;
const word = (x, y, text, cls = "g-ink") => `<text class="${cls}" x="${x}" y="${y}">${text}</text>`;
const part = (x, y) => box(x, y, 40, 30) + `<rect class="g-cu" x="${x + 5}" y="${y + 7}" width="10" height="16" rx="2"/><rect class="g-cu" x="${x + 25}" y="${y + 7}" width="10" height="16" rx="2"/>`;
const chip = (x, y) => box(x, y, 40, 44) + path(`M${x + 40} ${y + 12}h14M${x + 40} ${y + 32}h14`, "g-wire");
const sheet = (x, text) => box(x, 18, 46, 54) + word(x + 23, 50, text, "g-ink g-mid");

const ART = {
  apart: [path("M22 45H62") + path("M74 10V80") + ring(68, 45), path("M22 45H56") + path("M82 10V80")],
  edge: [path("M88 6V84", "g-line") + path("M12 45H70") + `<circle class="g-cu" cx="76" cy="45" r="9"/>` + ring(85, 45),
    path("M88 6V84", "g-line") + path("M12 45H50") + `<circle class="g-cu" cx="56" cy="45" r="9"/>`],
  join: [pads(10, 34, 64) + path("M20 45L80 45", "g-rats"), pads(10, 34, 64) + path("M20 45H80")],
  short: [path("M12 66L84 24") + path("M12 24L84 66", "g-track g-other") + ring(48, 45, 13), path("M12 66H84") + path("M12 24H84", "g-track g-other")],
  overlap: [part(14, 20) + part(42, 38) + ring(48, 44, 13), part(4, 30) + part(52, 30)],
  silk: [pads(28, 30) + word(49, 47, "R1", "g-ink g-mid") + ring(49, 41, 17), pads(28, 42) + word(49, 30, "R1", "g-ink g-mid")],
  width: [path("M10 45H86", "g-track g-thin"), path("M10 45H86", "g-track g-thick")],
  drill: [`<circle class="g-ring g-thin" cx="48" cy="45" r="20"/>` + ring(48, 45, 28), `<circle class="g-ring" cx="48" cy="45" r="20"/>`],
  outline: [path("M80 34V12H16V78H80V52", "g-line") + ring(80, 43), path("M80 34V12H16V78H80V34", "g-line")],
  loose: [pads(8, 34, 62) + path("M16 45H48") + ring(50, 45), pads(8, 34, 62) + path("M16 45H78")],
  sync: [sheet(0, "R1") + sheet(50, "?"), sheet(0, "R1") + sheet(50, "R1")],
  library: [part(28, 30) + ring(48, 45, 24), part(28, 30) + path("M74 44l6 7 12-15", "g-good")],
  pin: [chip(18, 22) + ring(74, 34, 8) + ring(74, 54, 8), chip(18, 22) + path("M72 34H92", "g-wire") + path("M68 50l8 8m0-8l-8 8", "g-good")],
  power: [chip(14, 22) + path("M68 34V14", "g-wire") + word(46, 16, "5V") + ring(68, 34, 8),
    chip(14, 22) + path("M68 34V14", "g-wire") + word(46, 16, "5V") + path("M68 34H88V26l-7-6 7-6 7 6-7 6", "g-good")],
  grid: [[16, 32, 48, 64, 80].map((x) => [20, 36, 52, 68].map((y) => `<circle class="g-dot" cx="${x}" cy="${y}" r="1.4"/>`).join("")).join("") + path("M16 41H57", "g-wire") + ring(57, 41, 9),
    [16, 32, 48, 64, 80].map((x) => [20, 36, 52, 68].map((y) => `<circle class="g-dot" cx="${x}" cy="${y}" r="1.4"/>`).join("")).join("") + path("M16 36H64", "g-wire") + `<circle class="g-ok" cx="64" cy="36" r="4"/>`],
  number: [part(28, 14) + box(5, 56, 86, 20, "g-field g-empty") + word(48, 71, "{was}", "g-ink g-mid"),
    part(28, 14) + box(5, 56, 86, 20, "g-field") + word(48, 71, "{field}", "g-ink g-mid")],
};

function guideArt({ art, field = "C15850", was = "" }) {
  const [wrong, right] = ART[art].map((s) => s.replace("{field}", field).replace("{was}", was));
  return `<svg class="guide-art" viewBox="0 0 240 90" aria-hidden="true"><g>${wrong}</g>
    <path class="g-arrow" d="M108 45h20m-7-7l7 7-7 7"/><g transform="translate(140 0)">${right}</g></svg>`;
}

/** A step's own marks: [X] a key, *…* a menu. The rest is text. */
const stepHtml = (text) => esc(tr(text)).replace(/\[([^\]]+)\]/g, "<kbd>$1</kbd>").replace(/\*([^*]+)\*/g, "<b>$1</b>");

function guideHtml(item) {
  const guide = guideOf(item);
  return `<div class="guide" id="guide-${esc(item.id)}">${guideArt(guide)}
    <ol>${guide.steps.map((s) => `<li>${stepHtml(s)}</li>`).join("")}</ol></div>`;
}
