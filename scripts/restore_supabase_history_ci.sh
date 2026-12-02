#!/usr/bin/env bash
set -euo pipefail
umask 077
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/supabase/migrations"
cp supabase/config.toml "$work/supabase/config.toml"
cp -a supabase/.temp "$work/supabase/.temp"
if ! supabase --workdir "$work" migration fetch --linked >"$work/fetch.log" 2>&1; then
  echo "Remote migration fetch failed (private output suppressed)." >&2
  exit 1
fi
python3 scripts/reconcile_supabase_migrations.py supabase/migrations "$work/supabase/migrations"
