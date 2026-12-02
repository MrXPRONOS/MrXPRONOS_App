-- Read-only aggregation; no Telegram calls, no private data in source.
-- Reapply safely when recreating the deployment.
begin;
create or replace function public.cinex_campaign_totals_v134(
 p_owner bigint, p_campaign uuid, p_from timestamptz default null, p_to timestamptz default null
) returns jsonb
language sql stable security invoker
set search_path = ''
as $fn$
with jobs as materialized (
 select j.id,j.state,j.config,j.items,j.stats
 from public.cinex_publish_jobs j
 where p_owner>0 and j.owner_id=p_owner and j.stats->>'campaign_id' is not null and (p_campaign is null or j.stats->>'campaign_id'=p_campaign::text)
 and (p_from is null or j.created_at>=p_from) and (p_to is null or j.created_at<p_to)
 and (p_from is null or p_to is null or p_from<p_to)
), expected as (
 select distinct j.id,j.state,t.chat,'item:'||(i.item->>'id') as item_key
 from jobs j
 cross join lateral jsonb_array_elements_text(case when jsonb_typeof(j.config->'targets')='array' then j.config->'targets' else '[]'::jsonb end) as t(chat)
 cross join lateral jsonb_array_elements(case when jsonb_typeof(j.items)='array' then j.items else '[]'::jsonb end) as i(item)
 where j.config->>'mode'='simple' and t.chat is not null and i.item->>'id' is not null
), delivery as (
 select e.*, r.job_id is not null as has_receipt,
 coalesce(r.stage='confirmed' and r.message_id>0,false) as confirmed
 from expected e left join public.cinex_publish_receipts r
 on r.job_id=e.id and r.chat_id::text=e.chat and r.item_key=e.item_key
), task_failures as (
 select count(*) as n from (
 select distinct j.id,f.value
 from jobs j cross join lateral jsonb_array_elements(case when jsonb_typeof(j.stats->'failed_tasks')='array' then j.stats->'failed_tasks' else '[]'::jsonb end) f(value)
 ) a
)
select jsonb_build_object(
 'jobs',(select count(*) from jobs),
 'completed_jobs',(select count(*) from jobs where state='complete'),
 'partial_jobs',(select count(*) from jobs where state='partial'),
 'review_jobs',(select count(*) from jobs where state='review'),
 'planned',count(*),
 'confirmed',count(*) filter(where confirmed),
 'uncertain',count(*) filter(where has_receipt and not confirmed),
 'pending',count(*) filter(where not has_receipt and state not in ('complete','partial','review','cancelled')),
 'not_sent',count(*) filter(where not has_receipt and state in ('complete','partial','review','cancelled')),
 'failed_steps',(select n from task_failures)
)
from delivery;
$fn$;
revoke all on function public.cinex_campaign_totals_v134(bigint,uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.cinex_campaign_totals_v134(bigint,uuid,timestamptz,timestamptz) to service_role;
commit;
