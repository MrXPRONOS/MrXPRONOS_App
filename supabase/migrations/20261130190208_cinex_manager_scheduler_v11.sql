insert into public.cinex_publish_settings(key,value) values ('manager_owner_id','') on conflict(key) do nothing;
select cron.schedule('cinex-publication-due-v1','* * * * *',$job$
 select net.http_post(url:='https://nhwafcpndlufzzxexikh.supabase.co/functions/v1/telegram-membership',
 headers:=jsonb_build_object('Content-Type','application/json','x-cinex-publish-tick',s.value),body:='{}'::jsonb,timeout_milliseconds:=10000)
 from public.cinex_publish_settings s where s.key='scheduler_key'
 and exists(select 1 from public.cinex_publish_settings where key='manager_paused' and value='false')
 and exists(select 1 from public.cinex_publish_settings where key='telegram_cooldown_until' and value ~ '^[0-9]+$' and value::numeric <= extract(epoch from now())*1000)
 and (exists(select 1 from public.cinex_publish_jobs where state='queued' and run_at<=now())
 or (exists(select 1 from public.cinex_publish_settings where key='deletion_paused' and value='false') and exists(select 1 from public.cinex_publish_expiry where state='pending' and due_at<=now()))
 or exists(select 1 from public.cinex_publish_jobs where state='running' and updated_at<now()-interval '15 minutes')
 or exists(select 1 from public.cinex_archive_sessions where state='running' and payload->>'continuation' is not null)
 or exists(select 1 from public.cinex_publish_expiry where state='running' and updated_at<now()-interval '15 minutes'));
$job$);