#!/usr/bin/env python3
"""A drawing of the board for the desktop app's Parts view, with plain Python (no KiCad).

    board_view.py <board.kicad_pcb> <bom-parts.csv> <out.json>

Writes what a page needs to draw the board and point at each part, like an interactive
BOM: the outline (Edge.Cuts) as SVG paths, every footprint with its side, its pads (shape,
size, position and angle in board coordinates) and its courtyard, and the BOM grouped by
part (same value, footprint and part number), each group with its references.

Coordinates are KiCad's: millimetres, Y pointing down, angles counter-clockwise on screen.
"""
import csv
import json
import math
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # also with an embedded Python
import board_file  # noqa: E402
from board_file import child, children, point, value  # noqa: E402

ROUND = 3  # decimals kept: a micron


def r(x):
    return round(float(x), ROUND)


def at(node):
    """(x, y, angle) of a node's (at x y [angle])."""
    a = child(node, "at")
    if a is None:
        return 0.0, 0.0, 0.0
    nums = [x for x in a[1:] if isinstance(x, float)]
    return (nums + [0.0, 0.0, 0.0])[0], (nums + [0.0, 0.0])[1], (nums[2] if len(nums) > 2 else 0.0)


def to_board(x, y, ox, oy, angle):
    return board_file._to_board(x, y, ox, oy, angle)


# --- outline ------------------------------------------------------------------------------------

def _arc_svg(s, m, e):
    """An SVG arc command from s through m to e (KiCad's three-point arc)."""
    (x1, y1), (x2, y2), (x3, y3) = s, m, e
    d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2))
    if abs(d) < 1e-12:
        return f"L {r(x3)} {r(y3)}"
    ux = ((x1 ** 2 + y1 ** 2) * (y2 - y3) + (x2 ** 2 + y2 ** 2) * (y3 - y1) + (x3 ** 2 + y3 ** 2) * (y1 - y2)) / d
    uy = ((x1 ** 2 + y1 ** 2) * (x3 - x2) + (x2 ** 2 + y2 ** 2) * (x1 - x3) + (x3 ** 2 + y3 ** 2) * (x2 - x1)) / d
    rad = math.hypot(x1 - ux, y1 - uy)
    # sweep: the sign of the turn s -> m -> e (SVG's y points down, as KiCad's)
    cross = (x2 - x1) * (y3 - y2) - (y2 - y1) * (x3 - x2)
    sweep = 1 if cross > 0 else 0
    a1, a3 = math.atan2(y1 - uy, x1 - ux), math.atan2(y3 - uy, x3 - ux)
    a2 = math.atan2(y2 - uy, x2 - ux)
    span = (a3 - a1) % (2 * math.pi) if sweep else (a1 - a3) % (2 * math.pi)
    through = (a2 - a1) % (2 * math.pi) if sweep else (a1 - a2) % (2 * math.pi)
    large = 1 if span > math.pi else 0
    if through > span:  # m is not on the short way: the other way round
        large = 1 - large
    return f"A {r(rad)} {r(rad)} 0 {large} {sweep} {r(x3)} {r(y3)}"


def segments(shape, place=None):
    """[(start, end, svg-command-to-end)] of one drawing, in board coordinates; closed shapes
    (circles, rectangles, polygons) as one whole path: [(None, None, "M ... Z")]."""
    kind = str(shape[0])[3:]
    tf = place or (lambda x, y: (x, y))

    def p(name):
        q = point(shape, name)
        return tf(*q) if q else None

    if kind == "line":
        s, e = p("start"), p("end")
        return [(s, e, f"L {r(e[0])} {r(e[1])}")] if s and e else []
    if kind == "arc":
        s, m, e = p("start"), p("mid"), p("end")
        return [(s, e, _arc_svg(s, m, e))] if s and m and e else []
    if kind == "rect":
        s, e = point(shape, "start"), point(shape, "end")
        if not (s and e):
            return []
        corners = [tf(s[0], s[1]), tf(e[0], s[1]), tf(e[0], e[1]), tf(s[0], e[1])]
        return [(None, None, "M " + " L ".join(f"{r(x)} {r(y)}" for x, y in corners) + " Z")]
    if kind == "circle":
        c, e = p("center"), p("end")
        if not (c and e):
            return []
        rad = math.hypot(e[0] - c[0], e[1] - c[1])
        return [(None, None, f"M {r(c[0] - rad)} {r(c[1])} A {r(rad)} {r(rad)} 0 1 0 {r(c[0] + rad)} {r(c[1])} "
                             f"A {r(rad)} {r(rad)} 0 1 0 {r(c[0] - rad)} {r(c[1])} Z")]
    if kind in ("poly", "curve"):
        pts = child(shape, "pts")
        xy = [tf(float(q[1]), float(q[2])) for q in (children(pts, "xy") if pts else [])]
        if len(xy) < 2:
            return []
        return [(None, None, "M " + " L ".join(f"{r(x)} {r(y)}" for x, y in xy) + (" Z" if kind == "poly" else ""))]
    return []


def outline(board):
    """The Edge.Cuts drawings joined into closed paths where their ends meet (so the board
    can be filled), the rest as open paths."""
    pieces, whole = [], []
    for shape in board.tree[1:]:
        if isinstance(shape, list) and shape and str(shape[0]).startswith("gr_") and board_file._on_edge(shape):
            for s, e, cmd in segments(shape):
                (whole if s is None else pieces).append((s, e, cmd) if s is not None else cmd)
    for fp in board.footprints:
        ox, oy, angle = at(fp)
        place = (lambda ox, oy, a: lambda x, y: to_board(x, y, ox, oy, a))(ox, oy, angle)
        for shape in fp[1:]:
            if isinstance(shape, list) and shape and str(shape[0]).startswith("fp_") and board_file._on_edge(shape):
                for s, e, cmd in segments(shape, place):
                    (whole if s is None else pieces).append((s, e, cmd) if s is not None else cmd)
    return whole + chain(pieces)


def chain(pieces, tol=0.01):
    """Join line and arc pieces end to end into paths."""
    def near(a, b):
        return abs(a[0] - b[0]) <= tol and abs(a[1] - b[1]) <= tol

    left, paths = list(pieces), []
    while left:
        s, e, cmd = left.pop(0)
        path, start, end = [f"M {r(s[0])} {r(s[1])}", cmd], s, e
        grew = True
        while grew and not near(start, end):
            grew = False
            for i, (s2, e2, cmd2) in enumerate(left):
                if near(s2, end):
                    path.append(cmd2)
                    end = e2
                elif near(e2, end):  # the piece runs the other way: draw it back
                    path.append(reverse(s2, e2, cmd2))
                    end = s2
                else:
                    continue
                left.pop(i)
                grew = True
                break
        if near(start, end):
            path.append("Z")
        paths.append(" ".join(path))
    return paths


def reverse(s, e, cmd):
    """The same line or arc, drawn from e to s."""
    if cmd.startswith("A"):
        p = cmd.split()
        p[5] = "0" if p[5] == "1" else "1"  # the sweep flips
        p[6], p[7] = str(r(s[0])), str(r(s[1]))
        return " ".join(p)
    return f"L {r(s[0])} {r(s[1])}"


# --- footprints ---------------------------------------------------------------------------------

def pads_of(fp, ox, oy, angle):
    out = []
    for pad in children(fp, "pad"):
        if len(pad) < 4:
            continue
        number, kind, shape = str(pad[1]), str(pad[2]), str(pad[3])
        px, py, pa = at(pad)
        size = child(pad, "size")
        w, h = (float(size[1]), float(size[2])) if size is not None and len(size) > 2 else (0.5, 0.5)
        x, y = to_board(px, py, ox, oy, angle)
        layers = [str(x) for x in (child(pad, "layers") or [])[1:]]
        entry = {"n": number, "shape": shape, "x": r(x), "y": r(y), "w": r(w), "h": r(h), "a": r(pa)}
        if shape == "roundrect":
            entry["rr"] = r(value(pad, "roundrect_rratio", 0.25))
        if kind in ("thru_hole", "np_thru_hole") or any(lay.startswith("*") for lay in layers):
            entry["both"] = True
        if kind == "np_thru_hole":
            entry["hole"] = True
        out.append(entry)
    return out


def courtyard(fp, ox, oy, angle, layer):
    place = lambda x, y: to_board(x, y, ox, oy, angle)  # noqa: E731
    paths, pts = [], []
    for shape in fp[1:]:
        if not (isinstance(shape, list) and shape and str(shape[0]).startswith("fp_")):
            continue
        if str(value(shape, "layer", "")) != layer:
            continue
        pieces = segments(shape, place)
        paths += [cmd if s is None else None for s, e, cmd in pieces]
        pts += [q for s, e, _ in pieces if s is not None for q in (s, e)]
        lines = [(s, e, cmd) for s, e, cmd in pieces if s is not None]
        if lines:
            paths += chain(lines)
        for x, y in board_file._shape_points(shape):
            pts.append(place(x, y))
    return [p for p in paths if p], pts


def footprints(board):
    out = []
    for fp in board.footprints:
        ox, oy, angle = at(fp)
        side = "B" if str(value(fp, "layer", "F.Cu")).startswith("B.") else "F"
        props = {str(p[1]): str(p[2]) for p in children(fp, "property") if len(p) > 2}
        ref = props.get("Reference", "")
        attr = child(fp, "attr")
        flags = board_file.words(attr) if attr is not None else set()
        pads = pads_of(fp, ox, oy, angle)
        court, pts = courtyard(fp, ox, oy, angle, f"{side}.CrtYd")
        pts += [(p["x"] - p["w"] / 2, p["y"] - p["h"] / 2) for p in pads] + \
               [(p["x"] + p["w"] / 2, p["y"] + p["h"] / 2) for p in pads]
        if not pts:
            pts = [(ox, oy)]
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        out.append({"ref": ref, "value": props.get("Value", ""), "side": side, "x": r(ox), "y": r(oy), "a": r(angle),
                    "uuid": str(value(fp, "uuid", "") or ""),
                    "footprint": str(fp[1]).split(":")[-1] if len(fp) > 1 else "",
                    "bbox": [r(min(xs)), r(min(ys)), r(max(xs)), r(max(ys))],
                    "court": court, "pads": pads,
                    "dnp": "dnp" in flags, "board_only": "board_only" in flags,
                    "no_bom": "exclude_from_bom" in flags})
    return out


# --- the BOM, grouped ---------------------------------------------------------------------------

def ref_key(ref):
    m = re.match(r"([A-Za-z_#]*)(\d*)", ref)
    return (m.group(1), int(m.group(2) or 0), ref)


def blank(v):
    return (v or "").strip() in ("", "~")


ORDER = ["C", "R", "L", "D", "LED", "Q", "U", "IC", "Y", "X", "J", "P", "SW", "S", "F", "FB", "TP"]


def bom_groups(bom_csv):
    """Parts grouped by value, footprint and part number, fitted ones first, in the order an
    assembler works (capacitors, resistors, ... connectors)."""
    try:
        with open(bom_csv, newline="", encoding="utf-8-sig") as f:
            rows = [r_ for r_ in csv.DictReader(f) if r_.get("Reference")]
    except OSError:
        return []
    groups = {}
    for row in rows:
        dnp = not blank(row.get("DNP"))
        key = (dnp, (row.get("Value") or "").strip(), (row.get("Footprint") or "").strip(),
               (row.get("MPN") or "").strip(), (row.get("LCSC") or "").strip())
        groups.setdefault(key, []).append(row["Reference"])
    out = []
    for (dnp, val, fp, mpn, lcsc), refs in groups.items():
        refs = sorted(refs, key=ref_key)
        prefix = ref_key(refs[0])[0].upper()
        out.append({"refs": refs, "value": val, "footprint": fp.split(":")[-1], "mpn": mpn, "lcsc": lcsc,
                    "qty": len(refs), "dnp": dnp,
                    "_k": (dnp, ORDER.index(prefix) if prefix in ORDER else len(ORDER), prefix, ref_key(refs[0]))})
    out.sort(key=lambda g: g.pop("_k"))
    return out


def view(pcb, bom_csv):
    board = board_file.Board.load(pcb)
    fps = footprints(board)
    edges = outline(board)
    # the frame: the outline and every footprint (connectors often stick out over the edge)
    pts = [(x, y) for f in fps for x, y in ((f["bbox"][0], f["bbox"][1]), (f["bbox"][2], f["bbox"][3]))]
    pts += [(x, y) for x, y, _ in board.outline_points()]
    xs, ys = [p[0] for p in pts] or [0], [p[1] for p in pts] or [0]
    return {"version": 1, "bbox": [r(min(xs)), r(min(ys)), r(max(xs)), r(max(ys))], "edges": edges,
            "footprints": fps, "bom": bom_groups(bom_csv)}


def write(path, data):
    """Write the JSON compactly and in one go (a reader never sees half of it)."""
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    os.replace(tmp, path)


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 3:
        print(__doc__.strip().splitlines()[2].strip(), file=sys.stderr)
        return 2
    pcb, bom, out = argv
    data = view(pcb, bom)
    write(out, data)
    print(f"{len(data['footprints'])} footprints, {len(data['bom'])} BOM lines: {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
