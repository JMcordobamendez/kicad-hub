#!/usr/bin/env python3
"""What making the board costs, about: the bare boards, placing the parts and the parts.

    estimate(board, sourcing, prices) -> dict or None

From the fab's published prices (fab-profiles/jlcpcb/prices.json: each with its page and the
day it was read), the board file (size, layers, sides, joints) and the parts' prices that
sourcing.py found. It is an estimate for the smallest usual order, to know if this is thirty
or three hundred before opening the fab's quote, which is the real price. What the fab does
not publish (bigger boards, shipping, taxes) is said, never guessed.
"""
import datetime
import json
import os

import board_file
from board_file import child, children, value, words

PRICES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "fab-profiles", "jlcpcb", "prices.json")
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
          "November", "December")


def load_prices(path=PRICES):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def joints(board):
    """What is to be soldered on one board: {"smd", "hand", "sides", "refs"}. As the fab
    counts it: the parts marked SMD go through the oven, the through-hole ones by hand."""
    smd = hand = 0
    sides, refs = set(), set()
    for fp in board.footprints:
        attr = child(fp, "attr")
        kinds = words(attr) if attr is not None else set()
        if not kinds & {"smd", "through_hole"} or kinds & {"dnp", "exclude_from_pos_files", "exclude_from_bom"}:
            continue
        pads = sum(1 for p in children(fp, "pad") if len(p) > 2 and str(p[2]) in ("smd", "thru_hole"))
        if "through_hole" in kinds:
            hand += pads
        else:
            smd += pads
        sides.add("bottom" if str(value(fp, "layer", "")).startswith("B.") else "top")
        refs |= {str(p[2]) for p in children(fp, "property") if len(p) > 2 and str(p[1]) == "Reference"}
    return {"smd": smd, "hand": hand, "sides": len(sides), "refs": refs}


def _fits(size, limits):
    (a, b), (x, y) = sorted(size), sorted(limits)
    return a <= x and b <= y


def estimate(board, sourcing, prices):
    """None when there is nothing to estimate from: no outline, no parts to place, no prices
    of the parts in the fab's currency."""
    size = board.outline_size()
    n = prices["bare"]["boards"]
    build = next(iter((sourcing or {}).get("builds") or []), None)
    if not size or not build or sourcing.get("currency") != prices["currency"]:
        return None
    parts = (build.get("totals") or {}).get(str(n))
    solder = joints(board)
    if parts is None or not solder["refs"]:
        return None
    fab, layers = prices["fab"], board.copper_layers
    bare = prices["bare"]["from"] if _fits(size, prices["bare"]["max_mm"]) and layers <= prices["bare"]["max_layers"] else None
    lines = [x for x in sourcing.get("lines", []) if (x.get("refs") or {}).get(build.get("name"))]
    theirs = [(x, next((o for o in x.get("offers", []) if o.get("supplier") == fab), None)) for x in lines]
    asked = any(s.get("name") == fab and s.get("status") == "ok" for s in sourcing.get("suppliers", []))
    missing = sorted({r for x, o in theirs if o is None for r in x["refs"][build["name"]]} & solder["refs"]) if asked else []
    extended = sum(1 for _, o in theirs if o and "extended part" in (o.get("note") or ""))

    eco, std = prices["economic"], prices["standard"]
    (low, high) = eco["thickness_mm"]
    simple = (solder["sides"] <= eco["sides"] and n <= eco["max_boards"] and layers in eco["layers"]
              and low - 0.01 <= board.thickness <= high + 0.01 and _fits(size, eco["max_mm"]) and _fits(eco["min_mm"], size))
    if simple:
        placing = eco["setup"] + eco["stencil"] + extended * eco["extended_part"]
    else:
        side = min(solder["sides"], 2) - 1
        placing = std["setup"][side] + std["stencil"][side] + len(lines) * std["part"]
    placing += n * (solder["smd"] * prices["smd_joint"] + solder["hand"] * prices["hand_joint"])
    placing += prices["hand_order"] if solder["hand"] else 0

    notes = []
    if bare is None:
        notes.append(f"{fab} does not publish the price of a board like this one ({size[0]:.0f} × {size[1]:.0f} mm, "
                     f"{layers} layers): its quote says it, and it goes on top.")
    if not simple:
        why = "Parts on both sides" if solder["sides"] > 1 else "This board"
        notes.append(f"{why} need{'' if solder['sides'] > 1 else 's'} {fab}'s standard assembly, which is dearer.")
        if not _fits(std["min_mm"], size):
            notes.append(f"For it, boards smaller than {std['min_mm'][0]} × {std['min_mm'][1]} mm go several on a panel.")
    if missing:
        shown = ", ".join(missing[:6]) + (f" and {len(missing) - 6} more" if len(missing) > 6 else "")
        notes.append(f"{fab} does not have {shown}: you would solder {'it' if len(missing) == 1 else 'them'} yourself.")
    day = datetime.date.fromisoformat(prices["read_on"])
    return {"boards": n, "symbol": "$", "fab": fab, "bare": bare, "placing": round(placing, 2), "parts": round(parts, 2),
            "total": round((bare or 0) + placing + parts, 2), "by_hand": round((bare or 0) + parts, 2),
            "open": bare is None or not simple or bool(build.get("unpriced") or build.get("unpriceable")),
            "notes": notes, "date": f"{day.day} {MONTHS[day.month - 1]} {day.year}"}


def of_order(pcb, reports):
    """`estimate` for `run`: None when anything it needs is not there."""
    try:
        with open(os.path.join(reports, "sourcing.json"), encoding="utf-8") as f:
            sourcing = json.load(f)
        return estimate(board_file.Board.load(pcb), sourcing, load_prices())
    except (OSError, ValueError, KeyError, TypeError, AttributeError, IndexError):
        return None
