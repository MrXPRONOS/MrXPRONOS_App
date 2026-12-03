-- Additive indexes only; preserve all rows, result ordering and predicates.
CREATE INDEX IF NOT EXISTS cine_opt_inbox_unique_lookup_v3 ON cine_manual_fallback_inbox(file_unique_id);
CREATE INDEX IF NOT EXISTS cine_opt_radar_posts_updated_v3 ON radar_posts(updated_at DESC);
CREATE INDEX IF NOT EXISTS cine_opt_classic_delete_lock_v3 ON cine_classic_deliveries(status,delete_state,delete_lock_until);
