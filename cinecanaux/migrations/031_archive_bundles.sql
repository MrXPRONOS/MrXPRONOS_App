-- One stable link per original poster, containing exact rights-attested private video references.
CREATE TABLE IF NOT EXISTS cine_archive_bundles (
 token TEXT PRIMARY KEY CHECK(length(token)=24),
 source_key TEXT NOT NULL UNIQUE,
 title TEXT NOT NULL,
 items_json TEXT NOT NULL CHECK(json_valid(items_json) AND json_array_length(items_json) BETWEEN 1 AND 48),
 rights_attested INTEGER NOT NULL DEFAULT 0 CHECK(rights_attested IN (0,1)),
 status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published','disabled')),
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS cine_bundle_jobs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 token TEXT NOT NULL REFERENCES cine_archive_bundles(token),
 telegram_chat_id INTEGER NOT NULL CHECK(telegram_chat_id>0),
 telegram_update_id INTEGER NOT NULL UNIQUE,
 status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','complete','needs_review')),
 planned_items INTEGER NOT NULL CHECK(planned_items BETWEEN 1 AND 48),
 delivered_items INTEGER NOT NULL DEFAULT 0,
 not_before TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 lock_until TEXT,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_cine_bundle_jobs_queue ON cine_bundle_jobs(status,not_before,id);
CREATE INDEX IF NOT EXISTS idx_cine_bundle_jobs_user ON cine_bundle_jobs(telegram_chat_id,created_at);
CREATE TABLE IF NOT EXISTS cine_bundle_job_items (
 job_id INTEGER NOT NULL REFERENCES cine_bundle_jobs(id),
 ordinal INTEGER NOT NULL CHECK(ordinal BETWEEN 1 AND 48),
 source_chat_id TEXT NOT NULL CHECK(source_chat_id GLOB '-100[0-9]*'),
 source_message_id INTEGER NOT NULL CHECK(source_message_id>0),
 delivered_message_id INTEGER,
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','sent','needs_review')),
 sent_at TEXT,delete_after TEXT,delete_retry_at TEXT,
 delete_state TEXT NOT NULL DEFAULT 'pending' CHECK(delete_state IN ('pending','retry','deleting','deleted','already_gone','manual_review')),
 delete_lock_until TEXT,delete_attempts INTEGER NOT NULL DEFAULT 0,delete_last_error TEXT,
 PRIMARY KEY(job_id,ordinal)
);
CREATE INDEX IF NOT EXISTS idx_cine_bundle_expiry ON cine_bundle_job_items(delete_state,delete_after,delete_retry_at);
