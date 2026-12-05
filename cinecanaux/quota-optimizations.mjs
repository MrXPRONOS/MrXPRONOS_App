// Scheduled maintenance; actual delivery eligibility remains in each processor.
const INDEXES=[
  "CREATE INDEX IF NOT EXISTS cine_opt_notice_due_v1 ON cine_expiry_notice_outbox(retry_at,created_at,job_id) WHERE state='queued'",
  "CREATE INDEX IF NOT EXISTS cine_opt_notice_lock_v1 ON cine_expiry_notice_outbox(lock_until) WHERE state='sending'",
  "CREATE INDEX IF NOT EXISTS cine_opt_series_backfill_v1 ON cine_series_job_items(sent_at) WHERE state='sent' AND delivered_message_id IS NOT NULL AND sent_at IS NOT NULL AND delete_after IS NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_library_backfill_v1 ON cine_delivery_job_items(sent_at) WHERE state='sent' AND delivered_message_id IS NOT NULL AND sent_at IS NOT NULL AND delete_after IS NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_classic_backfill_v1 ON cine_classic_deliveries(sent_at) WHERE status='sent' AND delivered_message_id IS NOT NULL AND sent_at IS NOT NULL AND delete_after IS NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_franchise_backfill_v1 ON cine_franchise_job_items(sent_at) WHERE state='sent' AND delivered_message_id IS NOT NULL AND sent_at IS NOT NULL AND delete_after IS NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_series_recover_v1 ON cine_series_jobs(status,created_at,id)",
  "CREATE INDEX IF NOT EXISTS cine_opt_library_recover_v1 ON cine_delivery_jobs(status,created_at,id)",
  "CREATE INDEX IF NOT EXISTS cine_opt_classic_recover_v1 ON cine_classic_deliveries(status,created_at,id)",
  "CREATE INDEX IF NOT EXISTS cine_opt_franchise_recover_v1 ON cine_franchise_jobs(status,created_at,id)",
  "CREATE INDEX IF NOT EXISTS cine_opt_bundle_recover_v1 ON cine_bundle_jobs(status,created_at,id)",
  "CREATE INDEX IF NOT EXISTS cine_opt_series_sending_v2 ON cine_series_job_items(job_id) WHERE state='sending'",
  "CREATE INDEX IF NOT EXISTS cine_opt_library_sending_v2 ON cine_delivery_job_items(job_id) WHERE state='sending'",
  "CREATE INDEX IF NOT EXISTS cine_opt_bundle_sending_v2 ON cine_bundle_job_items(job_id) WHERE state='sending'",
  "CREATE INDEX IF NOT EXISTS cine_opt_franchise_sending_v2 ON cine_franchise_job_items(job_id) WHERE state='sending'",
  "CREATE INDEX IF NOT EXISTS cine_opt_classic_chat_time_v2 ON cine_classic_deliveries(telegram_chat_id,created_at)",
  "CREATE INDEX IF NOT EXISTS cine_opt_classic_source_v2 ON cine_classic_links(source_chat_id,source_message_id) WHERE status='published'",
  "CREATE INDEX IF NOT EXISTS cine_opt_catalog_reviews_v2 ON channel_reviews(channel_id) WHERE visibility='visible'",
  "CREATE INDEX IF NOT EXISTS cine_opt_catalog_updated_v2 ON channels(status,updated_at DESC)",
  "CREATE INDEX IF NOT EXISTS cine_opt_radar_titles_recent_v2 ON radar_titles(kind,last_seen_at DESC)",
  "CREATE INDEX IF NOT EXISTS cine_opt_classic_deliveries_ready_v2 ON cine_classic_deliveries(id) WHERE status='queued'",
  "CREATE INDEX IF NOT EXISTS cine_opt_delivery_jobs_ready_v2 ON cine_delivery_jobs(not_before,id) WHERE status='queued'",
  "CREATE INDEX IF NOT EXISTS cine_opt_series_jobs_ready_v2 ON cine_series_jobs(not_before,id) WHERE status='queued'",
  "CREATE INDEX IF NOT EXISTS cine_opt_bundle_jobs_ready_v2 ON cine_bundle_jobs(not_before,id) WHERE status='queued'",
  "CREATE INDEX IF NOT EXISTS cine_opt_franchise_jobs_ready_v2 ON cine_franchise_jobs(not_before,id) WHERE status='queued'"
];
const EXTRA_INDEXES=[
  "CREATE INDEX IF NOT EXISTS cine_opt_channel_lower_link_v4 ON channels(LOWER(link))",
  "CREATE INDEX IF NOT EXISTS cine_opt_private_channel_v4 ON owned_channel_features(private_channel,channel_id)",
  "CREATE INDEX IF NOT EXISTS cine_opt_bundle_sent_v4 ON cine_bundle_job_items(sent_at DESC,job_id,ordinal) WHERE sent_at IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_series_sent_v4 ON cine_series_job_items(sent_at DESC,job_id,ordinal) WHERE sent_at IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_library_sent_v4 ON cine_delivery_job_items(sent_at DESC,job_id,ordinal) WHERE sent_at IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_franchise_sent_v4 ON cine_franchise_job_items(sent_at DESC,job_id,part) WHERE sent_at IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_classic_sent_v4 ON cine_classic_deliveries(sent_at DESC,created_at) WHERE sent_at IS NOT NULL",
  "CREATE INDEX IF NOT EXISTS cine_opt_notice_sent_v4 ON cine_expiry_notice_outbox(state,sent_at DESC)",
  "CREATE INDEX IF NOT EXISTS cine_opt_active_pins_v4 ON cine_pinned_posts(last_seen_at DESC,kind,chat_id) WHERE active=1 AND image_file_id<>''"
];
export async function ensureQuotaIndexes(env){
 const marker=await env.DB.prepare("SELECT value FROM bot_settings WHERE setting_key='cine_quota_indexes_source_v2'").first();
 if(marker?.value==='1')return;
 for(const sql of [...INDEXES,...EXTRA_INDEXES])await env.DB.prepare(sql).run();
 await env.DB.prepare("INSERT INTO bot_settings(setting_key,value) VALUES('cine_quota_indexes_source_v2','1') ON CONFLICT(setting_key) DO UPDATE SET value='1'").run();
}
export async function processDueCineQueues(env,repairStale,processors){
 let due;
 if(!repairStale)try{due=await env.DB.prepare("SELECT EXISTS(SELECT 1 FROM cine_classic_deliveries WHERE status='queued') AS classics,EXISTS(SELECT 1 FROM cine_delivery_jobs WHERE status='queued' AND not_before<=CURRENT_TIMESTAMP) AS libraries,EXISTS(SELECT 1 FROM cine_series_jobs WHERE status='queued' AND not_before<=CURRENT_TIMESTAMP) AS series,EXISTS(SELECT 1 FROM cine_bundle_jobs WHERE status='queued' AND not_before<=CURRENT_TIMESTAMP) AS bundles,EXISTS(SELECT 1 FROM cine_franchise_jobs WHERE status='queued' AND not_before<=CURRENT_TIMESTAMP) AS franchise").first()}catch(e){if(String(e).includes('7500'))throw e}
 const keys=['classics','libraries','series','bundles','franchise'];
 return Promise.allSettled(processors.filter((_,i)=>repairStale||!due||Number(due[keys[i]])===1).map(fn=>fn(env,{repairStale})));
}
