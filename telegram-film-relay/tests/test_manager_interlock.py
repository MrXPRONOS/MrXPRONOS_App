import io
import os
import unittest
from unittest.mock import patch
from film_relay.manager_interlock import legacy_mutation_allowed, require_legacy_mutation

class ManagerInterlockTest(unittest.TestCase):
    def test_missing_credentials(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(legacy_mutation_allowed())
            with self.assertRaises(RuntimeError):
                require_legacy_mutation()

    def test_fail_closed_on_network(self):
        with patch.dict(os.environ, {"SUPABASE_URL":"https://test.invalid","SUPABASE_SERVICE_ROLE_KEY":"test"}, clear=True), patch("film_relay.manager_interlock.urlopen", side_effect=OSError("network")):
            self.assertFalse(legacy_mutation_allowed())

    def test_explicit_unpaused_only(self):
        with patch.dict(os.environ, {"SUPABASE_URL":"https://test.invalid","SUPABASE_SERVICE_ROLE_KEY":"test"}, clear=True):
            for raw,expected in [
                (b'[{"key":"legacy_mutation_paused","value":"false"},{"key":"manager_paused","value":"false"},{"key":"deletion_paused","value":"false"}]', True),
                (b'[{"key":"legacy_mutation_paused","value":"false"},{"key":"manager_paused","value":"false"},{"key":"deletion_paused","value":"true"}]', False),
                (b'[{"key":"legacy_mutation_paused","value":"false"},{"key":"manager_paused","value":"false"}]', False),
                (b'[{"key":"legacy_mutation_paused","value":"true"},{"key":"manager_paused","value":"false"}]', False),
                (b'[]',False)]:
                with patch("film_relay.manager_interlock.urlopen",return_value=io.BytesIO(raw)):
                    self.assertEqual(legacy_mutation_allowed(),expected)
