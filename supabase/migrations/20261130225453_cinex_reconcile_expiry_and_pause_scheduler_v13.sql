create or replace function public.cinex_reconcile_publish_expiry(p_limit integer default 500)
returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_limit is null or p_limit<1 or p_limit>2000 then raise exception 'invalid reconciliation limit'; end if;
 with verified as (
  select r.job_id,r.chat_id,r.message_id,a.chat_id archive_chat,a.message_id archive_message,p.message_id poster_message,
   case when r.proof->>'date' ~ '^[0-9]{10}$' then to_timestamp((r.proof->>'date')::double precision) end sent_at,
   case when j.config->>'hours' in ('6','12','24','36','47') then (j.config->>'hours')::integer end hours
  from public.cinex_publish_receipts r
  join public.cinex_publish_jobs j on j.id=r.job_id
  join public.cinex_publish_receipts a on a.job_id=r.job_id and a.chat_id::text=j.config->>'archive_chat' and a.item_key=r.item_key and a.stage='confirmed'
  join public.cinex_publish_receipts p on p.job_id=r.job_id and p.chat_id=r.chat_id and p.item_key=split_part(r.item_key,':',1)||':poster' and p.stage='confirmed'
  where r.stage='confirmed' and j.config->>'mode'='smart' and r.item_key ~ '^g[0-9]+:v[0-9]+$'
   and r.chat_id<>a.chat_id and r.message_id>0 and a.message_id>0 and p.message_id>0
   and exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(j.config->'targets')='array' then j.config->'targets' else '[]'::jsonb end) t(chat) where t.chat=r.chat_id::text)
   and nullif(r.proof->>'unique','') is not null and r.proof->>'unique'=a.proof->>'unique'
   and coalesce(a.proof->>'download','') ~ '^https://t[.]me/CineRadarFr_Bot[?]start=d_[A-Za-z0-9_-]{24}$'
   and (p.proof->'urls') ? ('https://t.me/c/'||substring(a.chat_id::text from 5)||'/'||a.message_id)
   and (p.proof->'urls') ? (a.proof->>'download')
   and not exists(select 1 from public.cinex_publish_expiry e where e.chat_id=r.chat_id and e.message_id=r.message_id)
 ), limited as (
  select * from verified where hours is not null and sent_at is not null and sent_at<=now()+interval '1 minute'
  order by sent_at,chat_id,message_id limit p_limit
 )
 insert into public.cinex_publish_expiry(job_id,chat_id,message_id,archive_chat,archive_message,poster_message,sent_at,due_at,state)
 select job_id,chat_id,message_id,archive_chat,archive_message,poster_message,sent_at,sent_at+make_interval(hours=>hours),
 case when sent_at<=now()-interval '47 hours 54 minutes' then 'expired' else 'pending' end
 from limited on conflict(chat_id,message_id) do nothing;
 get diagnostics n=row_count;
 return n;
end $$;
revoke execute on function public.cinex_reconcile_publish_expiry(integer) from public,anon,authenticated;
grant execute on function public.cinex_reconcile_publish_expiry(integer) to service_role;
select cron.schedule('cinex-publication-reconcile-expiry-v13','*/10 * * * *',$job$select public.cinex_reconcile_publish_expiry(500);$job$);
select cron.schedule('cinex-publication-due-v1','* * * * *',$job$
 select net.http_post(url:='https://nhwafcpndlufzzxexikh.supabase.co/functions/v1/telegram-membership',
 headers:=jsonb_build_object('Content-Type','application/json','x-cinex-publish-tick',s.value),body:='{}'::jsonb,timeout_milliseconds:=10000)
 from public.cinex_publish_settings s where s.key='scheduler_key'
 and exists(select 1 from public.cinex_publish_settings where key='manager_paused' and value='false')
 and exists(select 1 from public.cinex_publish_settings where key='telegram_cooldown_until' and value ~ '^[0-9]+$' and value::numeric <= extract(epoch from now())*1000)
 and (exists(select 1 from public.cinex_publish_jobs where state='queued' and not paused and run_at<=now())
 or (exists(select 1 from public.cinex_publish_settings where key='deletion_paused' and value='false') and exists(select 1 from public.cinex_publish_expiry where state='pending' and due_at<=now()))
 or exists(select 1 from public.cinex_publish_jobs where state='running' and updated_at<now()-interval '15 minutes')
 or exists(select 1 from public.cinex_archive_sessions where state='running' and payload->>'continuation' is not null)
 or exists(select 1 from public.cinex_publish_expiry where state='running' and updated_at<now()-interval '15 minutes'));
$job$);