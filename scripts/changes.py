#!/usr/bin/env python3
"""What changed between two versions of a design, drawn: for the desktop app, with plain Python.

`kicad-cli` exports each schematic sheet and board layer of both versions as SVG. Those are
flat lists of strokes and shapes, so they are compared piece by piece, not pixel by pixel
(visual_diff.py does that in CI, with PIL): what is in both, only before, only after. No
image tools needed, and it stays sharp at any zoom.

The markup that comes out is built here from numbers read from the SVG, never copied: the
page can insert it as it is.
"""
import collections
import math
import re
import xml.etree.ElementTree as ET

EXPORT = 1  # raise it when the way of exporting changes: the kept exports are made again
NUMBER = re.compile(r"-?\d*\.?\d+(?:[eE][-+]?\d+)?")
PATH_PARTS = re.compile(r"[MLHVCSQTAZmlhvcsqtaz]|" + NUMBER.pattern)
PATH_ONLY = re.compile(r"[MLHVCSQTAZmlhvcsqtaz\d.eE,+\-\s]*")
TRANSFORM = re.compile(r"^(?:\s*(?:translate|scale|rotate|matrix)\([-+\d.eE,\s]*\))+\s*$")
SHAPES = {"circle": ("cx", "cy", "r"), "ellipse": ("cx", "cy", "rx", "ry"), "line": ("x1", "y1", "x2", "y2"),
          "rect": ("x", "y", "width", "height", "rx"), "polyline": ("points",), "polygon": ("points",)}
MAX_AREAS = 60  # more boxes than this say nothing
FILL = 0.05  # mm: the edge of a copper zone moves less than this just by filling it again


def _style(text, inherited):
    style = dict(inherited)
    for part in (text or "").split(";"):
        key, sep, val = part.partition(":")
        if sep:
            style[key.strip()] = val.strip()
    return style


def _light(colour):
    """White and the pale fill of a symbol's body: they are the paper, not the drawing."""
    m = re.fullmatch(r"#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})", colour)
    return bool(m) and sum(int(c, 16) * w for c, w in zip(m.groups(), (0.3, 0.59, 0.11))) > 225


def _drawn(colour):
    return bool(colour) and colour != "none" and not _light(colour)


def _identity(transform):
    return not transform or re.sub(r"\s", "", transform) in ("translate(00)scale(11)", "translate(0,0)scale(1,1)")


def pieces(svg):
    """(box, [piece]) of an SVG from kicad-cli: box is (x, y, width, height); a piece is
    (shape, geometry, filled, stroke width, transform), equal when it is drawn the same."""
    root = ET.fromstring(svg)
    box = tuple(float(n) for n in NUMBER.findall(root.get("viewBox") or "0 0 0 0"))[:4]
    found = []

    def walk(node, style, transform):
        tag = node.tag.rsplit("}", 1)[-1] if isinstance(node.tag, str) else ""
        style = _style(node.get("style"), style)
        if not _identity(node.get("transform")):
            transform = f"{transform} {node.get('transform')}".strip()
        if tag in ("svg", "g"):
            for inner in node:
                walk(inner, style, transform)
            return
        if tag == "path":
            d = node.get("d") or ""
            geometry = " ".join(PATH_PARTS.findall(d)) if PATH_ONLY.fullmatch(d) else ""
        elif tag in SHAPES:
            geometry = tuple(" ".join(NUMBER.findall(node.get(a) or "0")) for a in SHAPES[tag])
        else:
            return  # titles, descriptions, KiCad's invisible text, pictures
        width = NUMBER.search(style.get("stroke-width", ""))
        filled = _drawn(style.get("fill", "#000000"))
        stroke = float(width.group()) if width and _drawn(style.get("stroke", "none")) else 0.0
        if geometry and (filled or stroke) and (not transform or TRANSFORM.match(transform)):
            found.append((tag, geometry, filled, stroke, transform))

    walk(root, {}, "")
    return box, found


def points(piece):
    """The corners of a piece, to know where on the page a change is."""
    tag, geometry = piece[0], piece[1]
    if tag == "path":
        out, command, numbers = set(), "", []
        for part in geometry.split() + ["Z"]:
            if not part.isalpha():
                numbers.append(float(part))
                continue
            step = 7 if command.upper() == "A" else 2  # an arc: two radii, three flags, its end
            for i in range(0, len(numbers) - step + 1, step):
                out.add((numbers[i + step - 2], numbers[i + step - 1]))
            command, numbers = part, []
        return out
    if tag in ("polyline", "polygon"):
        n = [float(x) for x in geometry[0].split()]
        return set(zip(n[::2], n[1::2]))
    n = [float(x) for x in geometry]
    if tag == "rect":
        return {(n[0], n[1]), (n[0] + n[2], n[1] + n[3])}
    if tag == "line":
        return {(n[0], n[1]), (n[2], n[3])}
    rx, ry = n[2], n[-1]
    return {(n[0] - rx, n[1] - ry), (n[0] + rx, n[1] + ry)}


def outline(piece):
    """The straight edges of a filled shape of the board (KiCad fills them as polygons, "M x y
    x y … Z"), or none when it is anything else."""
    tag, geometry, filled, _, transform = piece
    if tag != "path" or not filled or transform or not set(re.findall("[A-Za-z]", geometry)) <= {"M", "L", "Z"}:
        return []
    found = []
    for part in geometry.split("M")[1:]:
        n = [float(x) for x in part.split() if not x.isalpha()]
        corners = list(zip(n[::2], n[1::2]))
        found += zip(corners, corners[1:] + corners[:1])
    return found


class Edges:
    """The edges of some shapes, to ask which of them pass by a point."""

    def __init__(self, shapes, near):
        self.near, self.step, self.cells = near, 5 * near, collections.defaultdict(set)
        for i, edges in enumerate(shapes):
            for a, b in edges:
                n = int(math.dist(a, b) / self.step * 2) + 1
                for k in range(n + 1):
                    self.cells[self._cell(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)].add((i, a, b))

    def _cell(self, x, y):
        return int(x // self.step), int(y // self.step)

    def by(self, x, y):
        """The numbers of the shapes with an edge nearer than `near`."""
        cx, cy = self._cell(x, y)
        found = set()
        for cell in ((cx + i, cy + j) for i in (-1, 0, 1) for j in (-1, 0, 1)):
            for i, (ax, ay), (bx, by) in self.cells.get(cell, ()):
                if i in found:
                    continue
                dx, dy = bx - ax, by - ay
                length = dx * dx + dy * dy
                t = max(0.0, min(1.0, ((x - ax) * dx + (y - ay) * dy) / length)) if length else 0.0
                if math.hypot(x - ax - t * dx, y - ay - t * dy) <= self.near:
                    found.add(i)
        return found


def _size(corners):
    xs, ys = [p[0] for p in corners], [p[1] for p in corners]
    return len(corners), round(max(xs) - min(xs), 3), round(max(ys) - min(ys), 3)


def areas(gone, new, cell, near=0.0):
    """Where the changes are: [[x, y, width, height]], those within a `cell` or two of each
    other together. A copper zone is one large piece: only the corners that are not the same
    on both sides count. KiCad also draws the arcs of a zone with other corners each time it
    fills it: with `near`, a corner counts when the edge itself is further away than that."""
    before, after = [points(p) for p in gone], [points(p) for p in new]
    shapes = [[outline(p) if near else [] for p in side] for side in (gone, new)]
    marks = set()
    for some, others, edges, their_edges in ((before, after, *shapes), (after, before, *shapes[::-1])):
        theirs = set().union(*others)
        around = Edges(their_edges, near) if near else None
        sizes = {_size(q) for q, e in zip(others, their_edges) if e}
        for own, edge in zip(some, edges):
            moved = own - theirs
            # a shape of the same size with every corner elsewhere was moved, however little (a pad)
            if edge and not (moved == own and _size(own) in sizes):
                beside = {p: around.by(*p) for p in own}
                moved = {p for p in moved if not beside[p]}
                shared = collections.Counter(i for found in beside.values() for i in found)
                other_side = any(2 * n >= len(own) for n in shared.values())
            else:
                other_side = any(q - own and 2 * len(q & own) >= len(own) for q in others if len(own) > 2)
            if not moved and not other_side:
                moved = own  # not the other side of a shape that only grew: another width, or drawn over others
            marks |= moved
            if len(own) == 2 and moved:  # a track or a wire: one place, not one at each end
                (x0, y0), (x1, y1) = own
                steps = int(math.hypot(x1 - x0, y1 - y0) / cell) + 1
                marks |= {(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps) for i in range(steps + 1)}
    if not marks:
        return []
    cells = collections.defaultdict(list)
    for x, y in marks:
        cells[int(x // cell), int(y // cell)].append((x, y))
    out, left = [], set(cells)
    while left:
        group, queue = [], [left.pop()]
        while queue:
            cx, cy = queue.pop()
            group += cells[cx, cy]
            near = {(cx + i, cy + j) for i in (-1, 0, 1) for j in (-1, 0, 1)} & left
            left -= near
            queue += near
        xs, ys = [p[0] for p in group], [p[1] for p in group]
        m = cell / 2
        out.append([round(v, 2) for v in (min(xs) - m, min(ys) - m,
                                          max(xs) - min(xs) + 2 * m, max(ys) - min(ys) + 2 * m)])
    out.sort(key=lambda a: -a[2] * a[3])
    return out[:MAX_AREAS]


def markup(some):
    """SVG of the pieces, without colours: class "f" is filled, "s" is a stroke. Strokes of
    the same width go in one path, which makes it several times smaller."""
    strokes, out = collections.defaultdict(list), []
    for tag, geometry, filled, stroke, transform in some:
        if tag == "path" and not filled and not transform:
            strokes[stroke].append(geometry)
            continue
        kind = "f s" if filled and stroke else "f" if filled else "s"
        attrs = {"d": geometry} if tag == "path" else dict(zip(SHAPES[tag], geometry))
        if stroke:
            attrs["stroke-width"] = f"{stroke:g}"
        if transform:
            attrs["transform"] = transform
        out.append(f'<{tag} class="{kind}" ' + " ".join(f'{k}="{v}"' for k, v in attrs.items()) + "/>")
    out += [f'<path class="s" stroke-width="{w:g}" d="{" ".join(d)}"/>' for w, d in strokes.items()]
    return "".join(out)


def compare(before, after, cell=None, near=0.0):
    """A page of both versions (SVG text; None when it is not there): None when it is drawn
    the same, else {"box", "same", "gone", "new", "areas"}. `cell` and `near`: see areas()."""
    old_box, old = pieces(before) if before else (None, [])
    new_box, new = pieces(after) if after else (None, [])
    # Each piece once: KiCad draws some symbols twice, one over the other, in one version and
    # not in the next
    old, new = dict.fromkeys(old), dict.fromkeys(new)
    gone, come = [p for p in old if p not in new], [p for p in new if p not in old]
    if not gone and not come and before and after:
        return None
    box = new_box or old_box
    if old_box and new_box:  # a larger sheet of paper since
        box = (0.0, 0.0, max(old_box[2], new_box[2]), max(old_box[3], new_box[3]))
    return {"box": [round(v, 2) for v in box], "same": markup(p for p in old if p in new), "gone": markup(gone),
            "new": markup(come), "areas": areas(gone, come, cell or max(box[2], box[3], 1.0) / 100, near)}


LAYERS = {"F_Cu": "Top copper", "B_Cu": "Bottom copper", "F_Silkscreen": "Top printing", "B_Silkscreen": "Bottom printing",
          "Edge_Cuts": "Board outline", "F_Mask": "Top solder mask", "B_Mask": "Bottom solder mask"}


def layer_title(stem):
    inner = re.fullmatch(r"In(\d+)_Cu", stem)
    return LAYERS.get(stem) or (f"Inner copper {inner.group(1)}" if inner else stem.replace("_", " "))


def layer_order(stem):
    """From the top of the board to the bottom, then printing, outline and mask."""
    inner = re.fullmatch(r"In(\d+)_Cu", stem)
    order = ["F_Cu", "In", "B_Cu", "F_Silkscreen", "B_Silkscreen", "Edge_Cuts", "F_Mask", "B_Mask"]
    kind = "In" if inner else stem
    return order.index(kind) if kind in order else len(order), int(inner.group(1)) if inner else 0


def sheet_title(stem):
    return f"{stem.replace('_', ' ')} sheet" if stem else "Main sheet"


def board_box(edges, places):
    """The board (of both versions, and any change outside it) with a margin: a board is
    drawn on a sheet of paper several times larger."""
    corners = [xy for edge in edges for piece in edge for xy in points(piece)]
    if not corners:
        return None
    corners += [(x, y) for x, y, _, _ in places] + [(x + w, y + h) for x, y, w, h in places]
    xs, ys = [c[0] for c in corners], [c[1] for c in corners]
    m = max(max(xs) - min(xs), max(ys) - min(ys)) * 0.03
    return [round(v, 2) for v in (min(xs) - m, min(ys) - m, max(xs) - min(xs) + 2 * m, max(ys) - min(ys) + 2 * m)]


def pages(name, before, after):
    """(pages, refilled) from {"sch" | "pcb": {file stem: SVG text}} of each version. The
    pages that changed: schematic first, then the board. The solder mask only when nothing
    else of the board changed (it follows the pads), and each layer with the board's outline
    under it. Refilled: the titles of the layers where KiCad only filled the copper zones
    again and no edge moved as much as FILL. They are not pages: there is nothing to see."""
    out, refilled = [], []
    for kind in ("sch", "pcb"):
        old, new = before.get(kind) or {}, after.get(kind) or {}
        found, edges, cell = [], [], None
        if kind == "pcb":
            edges = [pieces(side[f"{name}-Edge_Cuts"])[1] for side in (new, old) if side.get(f"{name}-Edge_Cuts")]
            board = board_box(edges, [])
            cell = max(board[2:]) / 50 if board else None  # the paper is several times larger
        for file in list(new) + [f for f in old if f not in new]:
            page = compare(old.get(file), new.get(file), cell, FILL if kind == "pcb" else 0.0)
            if page is None or not (page["same"] or page["gone"] or page["new"]):
                continue
            stem = file[len(name):].lstrip("-") if file.startswith(name) else file
            page.update(kind=kind, page=stem, title=sheet_title(stem) if kind == "sch" else layer_title(stem),
                        state="same" if file in old and file in new else "new" if file in new else "gone")
            if page["areas"] or kind == "sch" or page["state"] != "same":
                found.append(page)
            else:
                refilled.append(page)
        if kind == "pcb":
            found = [p for p in found if not p["page"].endswith("_Mask")] or found
            found.sort(key=lambda p: layer_order(p["page"]))
            board = markup(edges[0]) if edges else ""
            for p in found:
                p["box"] = board_box(edges, p["areas"]) or p["box"]
                if p["page"] != "Edge_Cuts":
                    p["outline"] = board
        out += found
    return out, [p["title"] for p in sorted(refilled, key=lambda p: layer_order(p["page"]))]
