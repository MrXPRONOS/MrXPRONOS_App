-- Add the expiry wake-up condition to the existing bounded scheduler.
-- No new cron, no alteration of pause flags or legacy rotation.
do $patch$
declare j record; patched text;
 extra text := $extra$
 -- cinex_system_health_due_v2
 or (
   extract(hour from now() at time zone 'UTC')=8
   and not exists(select 1 from public.cinex_publish_settings h
     where h.key='cinex_system_health_daily' and left(h.value,10)=to_char(now() at time zone 'UTC','YYYY-MM-DD'))
 )
 -- cinex_campaign_copy_expiry_v2
 or (
   exists(select 1 from public.cinex_publish_settings where key='deletion_paused' and value='false')
   and exists(select 1 from public.cinex_publish_settings where key='campaign_expiry_v2_ready' and value='true')
   and exists(
    select 1 from public.cinex_publish_receipts r where r.stage='confirmed'
     and (
       (r.proof->>'campaign_expiry_state'='pending' and
        r.proof->>'campaign_expiry_due_at'<=to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
       or (r.proof->>'campaign_expiry_state'='running' and
        r.proof->>'campaign_expiry_started_at'<=to_char((now()-interval '15 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
     )
   )
 )
 $extra$;
begin
 select jobid,command,schedule,active into strict j from cron.job where jobname='cinex-publication-due-v1';
 if j.schedule <> '* * * * *' or not j.active
    or position('cinex_campaign_due_v128' in j.command)=0
    or position('cinex_reports_due_v136' in j.command)=0
    or position('manager_paused' in j.command)=0
    or position('telegram_cooldown_until' in j.command)=0
    or position('deletion_paused' in j.command)=0
    or j.command !~ '\)[[:space:]]*;[[:space:]]*$' then
   raise exception 'Unexpected scheduler shape; no change applied';
 end if;
 patched:=j.command;
 if position('cinex_campaign_copy_expiry_v2' in patched)=0 then
  patched:=regexp_replace(patched,'\)[[:space:]]*;[[:space:]]*$',extra||');');
  if patched=j.command or position('cinex_campaign_copy_expiry_v2' in patched)=0 or position('cinex_system_health_due_v2' in patched)=0 then raise exception 'V2 scheduler patch not confirmed'; end if;
 end if;
 -- A data-modifying CTE executes even when no HTTP request is necessary.
 -- Keep the existing HTTP selection and all of its security gates unchanged.
 if position('cinex_scheduler_heartbeat_v2' in patched)=0 then
  if patched !~ '^[[:space:]]*select[[:space:]]+net[.]http_post' then raise exception 'Unexpected scheduler prefix'; end if;
  patched:=$heartbeat$with heartbeat as (
   insert into public.cinex_publish_settings(key,value)
   select 'cinex_scheduler_heartbeat_v2',to_char(now() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
   where extract(minute from now() at time zone 'UTC')::integer % 5=0
   on conflict(key) do update set value=excluded.value
   returning key
  )
  $heartbeat$||patched;
 end if;
 if patched<>j.command then perform cron.alter_job(j.jobid,command:=patched); end if;
end
$patch$;
-- This is only an infrastructure readiness marker. The existing deletion pause
-- remains authoritative and is deliberately NOT changed here.
insert into public.cinex_publish_settings(key,value) values('campaign_expiry_v2_ready','true')
on conflict(key) do update set value=excluded.value;
