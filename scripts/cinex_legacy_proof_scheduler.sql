-- Wake the existing scheduler only for a queued historical proof check.
-- Keep the existing cadence, safety gates, credentials and other predicates.
do $patch$
declare j record; patched text;
 extra text := $extra$
 -- cinex_legacy_proof_due_v1
 or exists (
   select 1 from public.cinex_publish_settings q
   where q.key='cinex_legacy_proof_queue_v1'
     and q.value ~ '"state"[[:space:]]*:[[:space:]]*"queued"'
     and not exists (
       select 1 from public.cinex_archive_sessions a
       where a.state in ('collecting','choosing','running')
          or coalesce(a.payload->'work','null'::jsonb)<>'null'::jsonb
          or coalesce(a.payload->'deferred','[]'::jsonb)<>'[]'::jsonb
     )
 )
 $extra$;
begin
 select jobid,command,schedule,active into strict j from cron.job
 where jobname='cinex-publication-due-v1';
 if j.schedule <> '* * * * *' or not j.active
   or position('cinex_scheduler_heartbeat_v2' in j.command)=0
   or position('cinex_campaign_copy_expiry_v2' in j.command)=0
   or position('manager_paused' in j.command)=0
   or position('telegram_cooldown_until' in j.command)=0
   or position('deletion_paused' in j.command)=0
   or j.command !~ '\)[[:space:]]*;[[:space:]]*$'
 then raise exception 'Unexpected scheduler shape; no change applied'; end if;
 if position('cinex_legacy_proof_due_v1' in j.command)>0 then return; end if;
 patched:=regexp_replace(j.command,'\)[[:space:]]*;[[:space:]]*$',extra||');');
 if patched=j.command or position('cinex_legacy_proof_due_v1' in patched)=0
 then raise exception 'Proof scheduler patch not confirmed'; end if;
 perform cron.alter_job(j.jobid,command:=patched);
end
$patch$;
