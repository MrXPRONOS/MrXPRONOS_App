-- Shared rolling quota: one record per requested media copy, never video bytes.
CREATE TABLE IF NOT EXISTS cine_download_slots (
 slot_key TEXT PRIMARY KEY,
 telegram_chat_id INTEGER NOT NULL,
 created_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS cine_download_slots_user_time ON cine_download_slots(telegram_chat_id,created_ms);
CREATE INDEX IF NOT EXISTS cine_download_slots_time ON cine_download_slots(created_ms);
CREATE TABLE IF NOT EXISTS cine_download_wait (
 family TEXT NOT NULL CHECK(family IN ('classics','libraries','series','bundles','franchise')),
 job_id INTEGER NOT NULL,
 telegram_chat_id INTEGER NOT NULL,
 until_ms INTEGER NOT NULL,
 PRIMARY KEY(family,job_id)
);
CREATE INDEX IF NOT EXISTS cine_download_wait_time ON cine_download_wait(until_ms);
