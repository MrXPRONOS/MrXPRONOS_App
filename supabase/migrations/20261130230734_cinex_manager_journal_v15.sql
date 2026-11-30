create table if not exists public.cinex_manager_events (
 id bigint generated always as identity primary key,
 occurred_at timestamptz not null default clock_timestamp(),
 scope text not null check(scope in ('job','receipt','expiry','archive_receipt','archive_session','list','control')),
 event text not null check(event in ('created','updated','removed')),
 owner_id bigint,
 job_id uuid,
 reference text,
 previous_state text,
 current_state text,
 detail jsonb not null default '{}'::jsonb
);
alter table public.cinex_manager_events enable row level security;
revoke all on public.cinex_manager_events from public,anon,authenticated,service_role;
grant select,insert on public.cinex_manager_events to service_role;
grant usage,select on sequence public.cinex_manager_events_id_seq to service_role;
create index if not exists cinex_manager_events_job_idx on public.cinex_manager_events(job_id,id desc) where job_id is not null;
create index if not exists cinex_manager_events_owner_idx on public.cinex_manager_events(owner_id,id desc);
create or replace function public.cinex_manager_audit_event()
returns trigger language plpgsql security invoker set search_path='' as $$
declare n jsonb; o jsonb; kind text; owner_num bigint; jid uuid; ref text; before_state text; after_state text; info jsonb:='{}'; ev text;
begin
 n:=case when tg_op='DELETE' then '{}'::jsonb else to_jsonb(new) end;
 o:=case when tg_op='INSERT' then '{}'::jsonb else to_jsonb(old) end;
 ev:=case tg_op when 'INSERT' then 'created' when 'DELETE' then 'removed' else 'updated' end;
 case tg_table_name
 when 'cinex_publish_jobs' then
   kind:='job';jid:=coalesce(n->>'id',o->>'id')::uuid;owner_num:=coalesce(n->>'owner_id',o->>'owner_id')::bigint;
   before_state:=o->>'state';after_state:=n->>'state';
   if tg_op='UPDATE' and n->'state'=o->'state' and n->'cursor'=o->'cursor' and n->'paused'=o->'paused' and n->'stats'->'phase' is not distinct from o->'stats'->'phase' and n->'stats'->'preflight_cursor' is not distinct from o->'stats'->'preflight_cursor' then return new; end if;
   info:=jsonb_build_object('cursor',n->'cursor','paused',n->'paused','phase',n->'stats'->'phase','preflight_cursor',n->'stats'->'preflight_cursor');
 when 'cinex_publish_receipts' then
   kind:='receipt';jid:=coalesce(n->>'job_id',o->>'job_id')::uuid;
   select owner_id into owner_num from public.cinex_publish_jobs where id=jid;
   ref:=coalesce(n->>'item_key',o->>'item_key');before_state:=o->>'stage';after_state:=n->>'stage';
   if tg_op='UPDATE' and before_state is not distinct from after_state and n->'proof' is not distinct from o->'proof' then return new; end if;
   info:=jsonb_build_object('chat_id',coalesce(n->'chat_id',o->'chat_id'),'message_id',coalesce(n->'message_id',o->'message_id'),'proof_updated',n->'proof' is distinct from o->'proof');
 when 'cinex_publish_expiry' then
   kind:='expiry';jid:=coalesce(n->>'job_id',o->>'job_id')::uuid;
   select owner_id into owner_num from public.cinex_publish_jobs where id=jid;
   before_state:=o->>'state';after_state:=n->>'state';
   if tg_op='UPDATE' and before_state is not distinct from after_state and n->'due_at' is not distinct from o->'due_at' then return new; end if;
   info:=jsonb_build_object('chat_id',coalesce(n->'chat_id',o->'chat_id'),'message_id',coalesce(n->'message_id',o->'message_id'),'due_at',n->'due_at');
 when 'cinex_archive_receipts' then
   kind:='archive_receipt';before_state:=o->>'stage';after_state:=n->>'stage';
   if tg_op='UPDATE' and before_state is not distinct from after_state and n->'proof' is not distinct from o->'proof' then return new; end if;
   info:=jsonb_build_object('source_chat',coalesce(n->'source_chat',o->'source_chat'),'source_message',coalesce(n->'source_message',o->'source_message'),'proof_updated',n->'proof' is distinct from o->'proof');
 when 'cinex_archive_sessions' then
   kind:='archive_session';owner_num:=coalesce(n->>'owner_id',o->>'owner_id')::bigint;ref:=coalesce(n->>'batch_id',o->>'batch_id');
   before_state:=o->>'state';after_state:=n->>'state';
   if tg_op='UPDATE' and before_state is not distinct from after_state and n->'payload'->'cursor' is not distinct from o->'payload'->'cursor' then return new; end if;
   info:=jsonb_build_object('cursor',n->'payload'->'cursor');
 when 'cinex_publish_lists' then
   kind:='list';owner_num:=coalesce(n->>'owner_id',o->>'owner_id')::bigint;ref:=coalesce(n->>'id',o->>'id');
   before_state:=o->>'active';after_state:=n->>'active';info:=jsonb_build_object('mode',n->>'mode');
 when 'cinex_publish_settings' then
   kind:='control';ref:=coalesce(n->>'key',o->>'key');
   if ref not in ('manager_paused','deletion_paused','legacy_mutation_paused','telegram_cooldown_until') then
     if tg_op='DELETE' then return old; else return new; end if;
   end if;
   before_state:=o->>'value';after_state:=n->>'value';
   if before_state is not distinct from after_state then if tg_op='DELETE' then return old; else return new; end if; end if;
 else raise exception 'unsupported manager event';
 end case;
 insert into public.cinex_manager_events(scope,event,owner_id,job_id,reference,previous_state,current_state,detail)
 values(kind,ev,owner_num,jid,ref,before_state,after_state,info);
 if tg_op='DELETE' then return old; else return new; end if;
end $$;
revoke execute on function public.cinex_manager_audit_event() from public,anon,authenticated;
grant execute on function public.cinex_manager_audit_event() to service_role;
do $$
declare t text;
begin
 foreach t in array array['cinex_publish_jobs','cinex_publish_receipts','cinex_publish_expiry','cinex_archive_receipts','cinex_archive_sessions','cinex_publish_lists','cinex_publish_settings'] loop
  execute format('drop trigger if exists cinex_manager_audit on public.%I',t);
  execute format('create trigger cinex_manager_audit after insert or update or delete on public.%I for each row execute function public.cinex_manager_audit_event()',t);
 end loop;
end $$;