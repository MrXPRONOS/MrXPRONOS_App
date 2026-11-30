create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;
select cron.schedule('cinex-publication-due-v1','* * * * *',$job$
  select net.http_post(
    url:='https://nhwafcpndlufzzxexikh.supabase.co/functions/v1/telegram-membership',
    headers:=jsonb_build_object('Content-Type','application/json','x-cinex-publish-tick',s.value),
    body:='{}'::jsonb,
    timeout_milliseconds:=10000
  )
  from public.cinex_publish_settings s where s.key='scheduler_key'
  and (exists(select 1 from public.cinex_publish_jobs where state='queued' and run_at<=now())
    or exists(select 1 from public.cinex_publish_expiry where state='pending' and due_at<=now())
    or exists(select 1 from public.cinex_publish_jobs where state='running' and updated_at<now()-interval '15 minutes')
    or exists(select 1 from public.cinex_publish_expiry where state='running' and updated_at<now()-interval '15 minutes'));
$job$);