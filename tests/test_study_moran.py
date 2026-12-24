"""Verify the research adapter against the existing Moran/LISA operator."""

import sys
import unittest
from pathlib import Path

from shapely.geometry import box, mapping

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from study_moran import run


class MoranStudyTest(unittest.TestCase):
    def test_queen_rook_and_missing(self):
        rows = [
            {"id": "a", "value": 1, "geometry": mapping(box(110, 30, 111, 31))},
            {"id": "b", "value": 2, "geometry": mapping(box(111, 30, 112, 31))},
            {"id": "c", "value": 4, "geometry": mapping(box(111, 31, 112, 32))},
            {"id": "d", "value": None, "geometry": mapping(box(120, 30, 121, 31))},
        ]
        spec = {"rows": rows, "field": "custom", "contiguity": "queen", "permutations": 19, "seed": 42}
        queen = run(spec)
        rook = run({**spec, "contiguity": "rook"})
        self.assertEqual(queen["value_column"], "custom")
        self.assertEqual(queen["excluded_value_ids"], ["d"])
        self.assertEqual([r["neighbor_count"] for r in queen["local"]], [2, 2, 2])
        self.assertEqual([r["neighbor_count"] for r in rook["local"]], [1, 2, 1])
        self.assertEqual(run(spec)["global_p"], queen["global_p"])
        self.assertNotEqual(queen["global_i"], rook["global_i"])

    def test_constant_values_rejected(self):
        rows = [{"id": str(i), "value": 1, "geometry": mapping(box(i, 0, i + 1, 1))} for i in range(3)]
        with self.assertRaisesRegex(ValueError, "constant"):
            run({"rows": rows, "field": "x", "contiguity": "queen", "permutations": 0, "seed": 1})


if __name__ == "__main__":
    unittest.main()
