-- Exact campaign/channel report; service role only, no message content.
create or replace function public.cinex_campaign_channels_v1(
 p_owner bigint,p_campaign uuid,p_from timestamptz,p_to timestamptz
) returns jsonb language sql stable security invoker set search_path='' as $fn$
with expected as (
 select distinct j.id,j.state,t.chat,'item:'||(i.item->>'id') as item_key
 from public.cinex_publish_jobs j
 cross join lateral jsonb_array_elements_text(case when jsonb_typeof(j.config->'targets')='array' then j.config->'targets' else '[]'::jsonb end) t(chat)
 cross join lateral jsonb_array_elements(case when jsonb_typeof(j.items)='array' then j.items else '[]'::jsonb end) i(item)
 where p_owner>0 and p_campaign is not null and j.owner_id=p_owner and j.stats->>'campaign_id'=p_campaign::text
 and j.config->>'mode'='simple' and t.chat is not null and i.item->>'id' is not null
 and (p_from is null or j.created_at>=p_from) and (p_to is null or j.created_at<p_to)
 and (p_from is null or p_to is null or p_from<p_to)
), delivery as (
 select e.*,r.job_id is not null as has_receipt,coalesce(r.stage='confirmed' and r.message_id>0,false) as confirmed
 from expected e left join public.cinex_publish_receipts r on r.job_id=e.id and r.chat_id::text=e.chat and r.item_key=e.item_key
), totals as (
 select chat as chat_id,count(*) as planned,count(*) filter(where confirmed) as confirmed,
 count(*) filter(where has_receipt and not confirmed) as uncertain,
 count(*) filter(where not has_receipt and state not in ('complete','partial','review','cancelled')) as pending,
 count(*) filter(where not has_receipt and state in ('complete','partial','review','cancelled')) as not_sent
 from delivery group by chat
)
select coalesce(jsonb_agg(to_jsonb(t) order by t.chat_id),'[]'::jsonb) from totals t;
$fn$;
revoke all on function public.cinex_campaign_channels_v1(bigint,uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.cinex_campaign_channels_v1(bigint,uuid,timestamptz,timestamptz) to service_role;
