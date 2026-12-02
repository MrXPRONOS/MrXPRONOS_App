-- Extend the existing manager schedule without adding another cron.
do $patch$
declare j record; patched text;
 extra text := $extra$
 -- cinex_mutation_due_v135
 or exists (
  select 1 from public.cinex_publish_settings m
  where m.key like 'publication_mutation:%'
   and (m.value like '%"state":"queued"%' or
    (m.value like '%"state":"running"%' and substring(m.value from '"updated_at":"([0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z)"')
     <= to_char((now()-interval '15 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
 )
 $extra$;
begin
 select jobid, command, schedule, active into strict j from cron.job where jobname='cinex-publication-due-v1';
 if position('cinex_mutation_due_v135' in j.command)>0 then return; end if;
 if j.schedule <> '* * * * *' or not j.active or position('cinex_campaign_due_v128' in j.command)=0
 or position('manager_paused' in j.command)=0 or position('telegram_cooldown_until' in j.command)=0
 or j.command !~ '\)[[:space:]]*;[[:space:]]*$' then raise exception 'Unexpected scheduler shape'; end if;
 patched:=regexp_replace(j.command,'\)[[:space:]]*;[[:space:]]*$',extra||');');
 if patched=j.command then raise exception 'Scheduler patch not confirmed'; end if;
 perform cron.alter_job(j.jobid,command:=patched);
end
$patch$;
