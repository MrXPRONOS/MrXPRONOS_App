-- Opt-in private reports use the existing scheduler at 08:00–08:59 UTC.
do $patch$
declare j record; patched text;
 extra text := $extra$
 -- cinex_reports_due_v136
 or (extract(hour from now() at time zone 'UTC')=8
  and exists (select 1 from public.cinex_publish_settings r
    where r.key like 'campaign_reports:%' and r.value like '%"enabled":true%'))
 $extra$;
begin
 select jobid,command,schedule,active into strict j from cron.job where jobname='cinex-publication-due-v1';
 if position('cinex_reports_due_v136' in j.command)>0 then return; end if;
 if j.schedule <> '* * * * *' or not j.active or position('cinex_mutation_due_v135' in j.command)=0
 or position('manager_paused' in j.command)=0 or position('telegram_cooldown_until' in j.command)=0
 or j.command !~ '\)[[:space:]]*;[[:space:]]*$' then raise exception 'Unexpected scheduler shape'; end if;
 patched:=regexp_replace(j.command,'\)[[:space:]]*;[[:space:]]*$',extra||');');
 if patched=j.command then raise exception 'Scheduler patch not confirmed'; end if;
 perform cron.alter_job(j.jobid,command:=patched);
end
$patch$;
