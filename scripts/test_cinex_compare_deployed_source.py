import tempfile
import unittest
from pathlib import Path
from cinex_compare_deployed_source import matches

class CompareSource(unittest.TestCase):
    def test_exact_match_and_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            a,b=Path(tmp)/"a",Path(tmp)/"b"
            a.mkdir();b.mkdir()
            for p in (a,b):
                (p/"index.ts").write_text("index")
                (p/"helper.ts").write_text("helper")
            (a/"helper.test.ts").write_text("test")
            self.assertTrue(matches(a,b))
            (b/"helper.ts").write_text("different")
            self.assertFalse(matches(a,b))
            (b/"helper.ts").write_text("helper")
            (b/"extra.ts").write_text("extra")
            self.assertFalse(matches(a,b))
            (b/"extra.ts").unlink()
            (b/"index.ts").unlink()
            self.assertFalse(matches(a,b))
            self.assertFalse(matches(a,b/"absent"))

if __name__=="__main__":
    unittest.main()
