import tempfile
import unittest
from pathlib import Path
from reconcile_supabase_migrations import REVIEWED, reconcile


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.local = Path(self.tmp.name) / "local"
        self.remote = Path(self.tmp.name) / "remote"
        self.local.mkdir()
        self.remote.mkdir()
        self.write(self.local, "20261101000000", "local")
        self.write(self.remote, "20261101000000", "remote")
        for version in REVIEWED:
            self.write(self.remote, version, "historic")

    def write(self, directory, version, value):
        (directory / (version + "_test.sql")).write_text(value)

    def test_preserves_local_and_restores_only_reviewed_history(self):
        self.assertEqual(reconcile(self.local, self.remote), len(REVIEWED))
        self.assertEqual((self.local / "20261101000000_test.sql").read_text(), "local")
        self.assertEqual(reconcile(self.local, self.remote), 0)

    def test_unknown_version_blocks_without_partial_copy(self):
        self.write(self.remote, "20261201000000", "unknown")
        with self.assertRaises(ValueError):
            reconcile(self.local, self.remote)
        self.assertEqual(len(list(self.local.glob("*.sql"))), 1)

    def test_out_of_order_pending_blocks(self):
        self.write(self.local, "20261102000000", "pending")
        with self.assertRaises(ValueError):
            reconcile(self.local, self.remote)

    def test_duplicate_remote_version_blocks(self):
        (self.remote / "20261101000000_duplicate.sql").write_text("duplicate")
        with self.assertRaises(ValueError):
            reconcile(self.local, self.remote)


if __name__ == "__main__":
    unittest.main()
