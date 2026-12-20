"""Tests of scripts/board_view.py: the board drawn for the desktop app's Parts view."""
import json
import os
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "scripts"))
import board_view  # noqa: E402

EXAMPLE = os.path.join(HERE, "..", "examples", "royalblue54l-feather", "RoyalBlue54L-Feather.kicad_pcb")

SMALL = """(kicad_pcb
  (gr_line (start 0 0) (end 20 0) (layer "Edge.Cuts"))
  (gr_line (start 20 10) (end 20 0) (layer "Edge.Cuts"))
  (gr_line (start 20 10) (end 0 10) (layer "Edge.Cuts"))
  (gr_line (start 0 10) (end 0 0) (layer "Edge.Cuts"))
  (footprint "Resistor_SMD:R_0603" (layer "F.Cu") (uuid "u-r1") (at 5 5 90)
    (property "Reference" "R1") (property "Value" "10k")
    (pad "1" smd roundrect (at -0.8 0 90) (size 0.8 0.9) (layers "F.Cu") (roundrect_rratio 0.25))
    (pad "2" smd roundrect (at 0.8 0 90) (size 0.8 0.9) (layers "F.Cu") (roundrect_rratio 0.25))
    (fp_rect (start -1.5 -0.7) (end 1.5 0.7) (layer "F.CrtYd")))
  (footprint "LED_SMD:LED_0603" (layer "B.Cu") (uuid "u-d1") (at 15 5)
    (property "Reference" "D1") (property "Value" "LED")
    (attr smd dnp)
    (pad "1" smd rect (at -0.8 0) (size 0.8 0.8) (layers "B.Cu")))
  (footprint "Conn:Header" (layer "F.Cu") (uuid "u-j1") (at 10 8)
    (property "Reference" "J1") (property "Value" "Conn")
    (pad "1" thru_hole rect (at 0 0) (size 1.7 1.7) (drill 1) (layers "*.Cu" "*.Mask")))
)
"""

BOM = ("Reference,Value,Footprint,Datasheet,DNP,MPN,LCSC\n"
       "R1,10k,Resistor_SMD:R_0603,,,RC0603,C25804\nR2,10k,Resistor_SMD:R_0603,,,RC0603,C25804\n"
       "C1,100nF,Capacitor_SMD:C_0603,,,CL10,C14663\nD1,LED,LED_SMD:LED_0603,,DNP,,\nJ1,Conn,Conn:Header,,,,\n")


class SmallBoardTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.pcb = os.path.join(self.tmp.name, "b.kicad_pcb")
        self.bom = os.path.join(self.tmp.name, "bom.csv")
        with open(self.pcb, "w", encoding="utf-8") as f:
            f.write(SMALL)
        with open(self.bom, "w", encoding="utf-8") as f:
            f.write(BOM)
        self.v = board_view.view(self.pcb, self.bom)
        self.fp = {f["ref"]: f for f in self.v["footprints"]}

    def test_outline_joined_into_one_closed_path(self):
        self.assertEqual(self.v["bbox"], [0.0, 0.0, 20.0, 10.0])
        self.assertEqual(len(self.v["edges"]), 1)  # four lines, one drawn backwards, one path
        self.assertTrue(self.v["edges"][0].endswith("Z"))

    def test_pads_in_board_coordinates(self):
        r1 = self.fp["R1"]
        self.assertEqual((r1["side"], r1["x"], r1["y"], r1["a"], r1["uuid"], r1["footprint"]),
                         ("F", 5.0, 5.0, 90.0, "u-r1", "R_0603"))
        # turned 90°: the pads, -0.8 and +0.8 along x, land above and below the centre
        self.assertEqual([(p["n"], p["x"], p["y"]) for p in r1["pads"]], [("1", 5.0, 5.8), ("2", 5.0, 4.2)])
        self.assertEqual((r1["pads"][0]["shape"], r1["pads"][0]["rr"], r1["pads"][0]["a"]), ("roundrect", 0.25, 90.0))
        self.assertEqual(len(r1["court"]), 1)
        self.assertEqual(r1["bbox"], [4.3, 3.5, 5.7, 6.5])

    def test_sides_and_through_holes(self):
        self.assertEqual((self.fp["D1"]["side"], self.fp["D1"]["dnp"]), ("B", True))
        self.assertTrue(self.fp["J1"]["pads"][0]["both"])  # seen from either side
        self.assertNotIn("both", self.fp["R1"]["pads"][0])

    def test_bom_grouped_in_assembly_order(self):
        rows = [(g["refs"], g["value"], g["footprint"], g["qty"], g["dnp"]) for g in self.v["bom"]]
        self.assertEqual(rows, [(["C1"], "100nF", "C_0603", 1, False), (["R1", "R2"], "10k", "R_0603", 2, False),
                                (["J1"], "Conn", "Header", 1, False), (["D1"], "LED", "LED_0603", 1, True)])

    def test_written_compactly(self):
        out = os.path.join(self.tmp.name, "v.json")
        self.assertEqual(board_view.main([self.pcb, self.bom, out]), 0)
        with open(out, encoding="utf-8") as f:
            text = f.read()
        self.assertNotIn("\n", text)
        self.assertEqual(json.loads(text)["bom"][1]["refs"], ["R1", "R2"])


class ExampleBoardTest(unittest.TestCase):
    def test_the_example_board(self):
        v = board_view.view(EXAMPLE, "/no/bom.csv")
        self.assertEqual(len(v["footprints"]), 71)
        self.assertEqual(sum(len(f["pads"]) for f in v["footprints"]), 428)
        x0, y0, x1, y1 = v["bbox"]                         # the outline and the parts over its edge
        self.assertTrue(x0 <= 119.1 and y0 <= 93.55 and x1 >= 177.52 and y1 >= 116.41)
        self.assertEqual(len(v["edges"]), 1)               # lines and rounded corners, one path
        self.assertTrue(v["edges"][0].endswith("Z"))
        j2 = next(f for f in v["footprints"] if f["ref"] == "J2")
        self.assertEqual((j2["x"], j2["y"], j2["a"]), (143.23, 94.82, 90.0))
        self.assertIn("B", {f["side"] for f in v["footprints"]})
        self.assertEqual(v["bom"], [])                     # no BOM given

    def test_arcs(self):
        # a quarter turn from (1, 0) to (0, 1) through (0.707, 0.707): clockwise on screen
        self.assertEqual(board_view._arc_svg((1, 0), (0.7071, 0.7071), (0, 1)), "A 1.0 1.0 0 0 1 0.0 1.0")
        self.assertEqual(board_view._arc_svg((0, 1), (0.7071, 0.7071), (1, 0)), "A 1.0 1.0 0 0 0 1.0 0.0")
        # more than half a turn
        self.assertEqual(board_view._arc_svg((1, 0), (-1, 0), (0, -1))[:16], "A 1.0 1.0 0 1 1 ")


if __name__ == "__main__":
    unittest.main()
