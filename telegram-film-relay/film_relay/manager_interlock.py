"""Fail-closed interlock between the old personal-account jobs and the bot manager.

This is deliberately conservative: legacy mutation is suspended while the
Bot API manager is being certified. A missing setting or network error does
not authorize a mutation.
"""
from __future__ import annotations

import json
import os
from urllib.parse import urlencode
from urllib.request import Request, urlopen


def legacy_mutation_allowed() -> bool:
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        return False
    params = urlencode({"key": "in.(legacy_mutation_paused,manager_paused,deletion_paused)",
                        "select": "key,value"})
    req = Request(url + "/rest/v1/cinex_publish_settings?" + params,
                  headers={"apikey": key, "Authorization": "Bearer " + key})
    try:
        with urlopen(req, timeout=8) as response:
            rows = json.load(response)
        values = {row["key"]: row["value"] for row in rows}
        return (values.get("legacy_mutation_paused") == "false"
                and values.get("manager_paused") == "false"
                and values.get("deletion_paused") == "false")
    except Exception:
        return False


def require_legacy_mutation() -> None:
    if not legacy_mutation_allowed():
        raise RuntimeError("CinéX : mutations historiques suspendues par le gestionnaire ; aucune suppression.")
