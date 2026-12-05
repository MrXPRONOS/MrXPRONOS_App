-- Wake the existing worker only for due private notices. No new cron or credentials.
do $patch$
declare j record; patched text;
 extra text := $extra$
 -- cinex_notice_due_v22
 or exists (
   select 1 from public.cinex_publish_settings n
   where n.key like 'cinex_notice_v22:%'
     and n.value ~ '^pending:[0-9]{13}:'
     and substring(n.value from 9 for 13) <= lpad(floor(extract(epoch from now())*1000)::bigint::text,13,'0')
 )
 $extra$;
begin
 select jobid,command,schedule,active into strict j from cron.job where jobname='cinex-publication-due-v1';
 if j.schedule<>'* * * * *' or not j.active or position('cinex_archive_recovery_due_v3' in j.command)=0 or position('manager_paused' in j.command)=0 or position('telegram_cooldown_until' in j.command)=0 or position('deletion_paused' in j.command)=0 or j.command !~ '\)[[:space:]]*;[[:space:]]*$' then raise exception 'Unexpected scheduler shape'; end if;
 if position('cinex_notice_due_v22' in j.command)>0 then return; end if;
 patched:=regexp_replace(j.command,'\)[[:space:]]*;[[:space:]]*$',extra||');');
 if patched=j.command then raise exception 'Patch absent';end if;
 perform cron.alter_job(j.jobid,command:=patched);
end $patch$;
