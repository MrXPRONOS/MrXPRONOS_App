-- Keep existing cron, cadence, credentials and all outer security gates.
do $patch$
declare j record; patched text;
 extra text := $extra$
 -- cinex_archive_recovery_due_v3
 or exists (
   select 1 from public.cinex_archive_sessions a
   where a.state='running' and a.payload->>'continuation' is null
     and a.updated_at<now()-interval '15 minutes'
 )
 or (
   extract(minute from now() at time zone 'UTC')::integer % 5=0
   and exists (
     select 1 from public.cinex_archive_sessions a
     where a.state='review' and a.payload->>'rights_ack'='true'
       and (
         (a.payload->'work' is not null and a.payload->'work'<>'null'::jsonb
           and a.payload->'work'->>'phase' in ('finish','refresh_private','public')
           and coalesce(a.payload->'work'->>'radar_url','')=''
           and a.updated_at<=now()-interval '30 minutes'
           and a.payload->'result'->'notes'->>-1 in ('La livraison groupée CinéRadar n’est pas encore active.','Registre CinéRadar indisponible.')
           and case when coalesce(a.payload->>'radar_retry_count','0') ~ '^[0-9]{1,2}$' then coalesce(a.payload->>'radar_retry_count','0')::integer<16 else false end
         )
         or (coalesce(a.payload->'work','null'::jsonb)='null'::jsonb
           and exists (
             select 1 from jsonb_array_elements(case when jsonb_typeof(a.payload->'deferred')='array' then a.payload->'deferred' else '[]'::jsonb end) e
             where e->'work'->>'phase' in ('finish','refresh_private','public')
              and coalesce(e->'work'->>'radar_url','')=''
              and coalesce(e->>'kind','')<>'manual'
              and case when e->>'attempts' ~ '^[0-9]{1,2}$' then (e->>'attempts')::integer between 1 and 15 else false end
              and case when e->>'next_at' ~ '^[0-9]{13}$' then (e->>'next_at')::numeric<=extract(epoch from now())*1000 else false end
           )
         )
       )
   )
 )
 $extra$;
begin
 select jobid,command,schedule,active into strict j from cron.job where jobname='cinex-publication-due-v1';
 if j.schedule<>'* * * * *' or not j.active or position('cinex_legacy_proof_due_v1' in j.command)=0 or position('manager_paused' in j.command)=0 or position('telegram_cooldown_until' in j.command)=0 or position('deletion_paused' in j.command)=0 or j.command !~ '\)[[:space:]]*;[[:space:]]*$' then raise exception 'Unexpected scheduler shape'; end if;
 if position('cinex_archive_recovery_due_v3' in j.command)>0 then return; end if;
 patched:=regexp_replace(j.command,'\)[[:space:]]*;[[:space:]]*$',extra||');');
 if patched=j.command then raise exception 'Patch absent';end if;
 perform cron.alter_job(j.jobid,command:=patched);
end $patch$;
