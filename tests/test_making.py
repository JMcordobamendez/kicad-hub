"""Tests of scripts/making.py: what having the board made costs, about."""
import copy
import datetime
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "scripts"))
import board_file as bf  # noqa: E402
import making  # noqa: E402

PRICES = {"fab": "JLCPCB", "read_on": "2026-12-22", "currency": "USD",
          "bare": {"boards": 5, "max_mm": [100, 100], "max_layers": 4, "from": 2.0},
          "economic": {"max_boards": 50, "sides": 1, "layers": [2, 4, 6], "thickness_mm": [0.8, 1.6],
                       "min_mm": [10, 10], "max_mm": [470, 500], "setup": 8.0, "stencil": 1.5, "extended_part": 3.0},
          "standard": {"min_mm": [70, 70], "setup": [25.0, 50.0], "stencil": [8.0, 16.0], "part": 1.5},
          "smd_joint": 0.01, "hand_joint": 0.1, "hand_order": 3.5}


def part(ref, kind="smd", pads=2, side="F", more=""):
    pad = "thru_hole" if kind == "through_hole" else "smd"
    return (f'(footprint "x" (layer "{side}.Cu") (at 5 5) (property "Reference" "{ref}") (attr {kind} {more})'
            + f'(pad "1" {pad} rect (at 0 0) (size 1 1))' * pads + ")")


def board(*parts, w=40, h=30):
    return bf.Board(bf.parse(
        '(kicad_pcb (general (thickness 1.6)) (layers (0 "F.Cu" signal) (2 "B.Cu" signal))'
        f'(gr_rect (start 0 0) (end {w} {h}) (stroke (width 0)) (layer "Edge.Cuts"))' + "".join(parts) + ")"))


def sourcing(**kinds):
    """R1="basic", U1="extended", J1=None: not in the fab's shop."""
    offers = {k: [{"supplier": "JLCPCB", "note": f"for JLCPCB assembly, {v} part"}] if v else [] for k, v in kinds.items()}
    return {"currency": "USD", "suppliers": [{"name": "JLCPCB", "status": "ok"}],
            "lines": [{"refs": {"default": [k]}, "offers": o} for k, o in offers.items()],
            "builds": [{"name": "default", "totals": {"1": 1.0, "5": 4.0}, "unpriced": [], "unpriceable": []}]}


class MakingTest(unittest.TestCase):
    def test_a_small_board_with_parts_on_one_side(self):
        b = board(part("R1"), part("U1", pads=8), part("J1", "through_hole", 4), part("R9", more="dnp"))
        m = making.estimate(b, sourcing(R1="basic", U1="extended", J1=None), PRICES)
        # 8 + 1.5 + one extended part 3 + five boards of 10 joints and 4 by hand + the hand order
        self.assertEqual(m["placing"], round(12.5 + 5 * (0.1 + 0.4) + 3.5, 2))
        self.assertEqual((m["boards"], m["bare"], m["parts"], m["by_hand"], m["total"]), (5, 2.0, 4.0, 6.0, 24.5))
        self.assertEqual(m["notes"], ["JLCPCB does not have J1: you would solder it yourself."])
        self.assertEqual((m["open"], m["date"]), (False, "22 December 2026"))

    def test_both_sides_is_the_dearer_assembly(self):
        m = making.estimate(board(part("R1"), part("R2", side="B")), sourcing(R1="basic", R2="basic"), PRICES)
        self.assertEqual(m["placing"], round(66 + 3 + 5 * 0.04, 2))
        self.assertTrue(m["open"])
        self.assertEqual(m["notes"], ["Parts on both sides need JLCPCB's standard assembly, which is dearer.",
                                      "For it, boards smaller than 70 × 70 mm go several on a panel."])

    def test_what_the_fab_does_not_publish_is_said(self):
        m = making.estimate(board(part("R1"), w=160, h=90), sourcing(R1="basic"), PRICES)
        self.assertIsNone(m["bare"])
        self.assertTrue(m["open"])
        self.assertIn("does not publish the price of a board like this one (160 × 90 mm, 2 layers)", m["notes"][0])

    def test_nothing_to_estimate_from(self):
        good = sourcing(R1="basic")
        self.assertIsNotNone(making.estimate(board(part("R1")), good, PRICES))
        self.assertIsNone(making.estimate(board(), good, PRICES))
        self.assertIsNone(making.estimate(board(part("R1")), None, PRICES))
        euros, other = dict(good, currency="EUR"), copy.deepcopy(good)
        del other["builds"][0]["totals"]["5"]
        self.assertIsNone(making.estimate(board(part("R1")), euros, PRICES))
        self.assertIsNone(making.estimate(board(part("R1")), other, PRICES))
        self.assertIsNone(making.of_order("nothing.kicad_pcb", "nowhere"))

    def test_the_prices_in_the_repository(self):
        p = making.load_prices()
        datetime.date.fromisoformat(p["read_on"])
        self.assertTrue(all(s.startswith("https://") for s in p["sources"]))
        m = making.estimate(board(part("R1")), sourcing(R1="basic"), p)
        self.assertEqual((m["placing"], m["total"]), (9.73, 15.73))


if __name__ == "__main__":
    unittest.main()
