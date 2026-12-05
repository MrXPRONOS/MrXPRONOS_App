-- Backwards-compatible draft storage: retain the state of content-first drafts.
create or replace function public.cinex_save_draft_v16(p_owner bigint,p_nonce uuid,p_revision bigint)
returns uuid language plpgsql security invoker set search_path='' as $fn$
declare s public.cinex_publish_sessions%rowtype; draft uuid; p jsonb;
begin
 select * into s from public.cinex_publish_sessions where owner_id=p_owner and nonce=p_nonce and revision=p_revision for update;
 if not found or s.state not in ('collect','preview','schedule','draft_targets','smart_collect','smart_choose','mass_review','edit','name','channel_search','signatures') then raise exception 'draft session unavailable'; end if;
 if s.state in ('edit','name','channel_search','signatures') then
   if jsonb_typeof(s.payload->'content_first_items') is distinct from 'array' or jsonb_array_length(s.payload->'content_first_items')=0 then raise exception 'draft session unavailable';end if;
 else
   if jsonb_typeof(s.payload->'items') is distinct from 'array' or jsonb_array_length(s.payload->'items')=0 then raise exception 'draft session unavailable';end if;
 end if;
 if (select count(*) from public.cinex_publish_drafts where owner_id=p_owner)>=50 then raise exception 'draft quota'; end if;
 p:=s.payload-'run_at'-'mass_confirmed'-'mass_auto'-'target_edit'-'_draft_state';
 if s.state in ('edit','name','channel_search','signatures') then
   p:=p||jsonb_build_object('_draft_state','edit');
 elsif s.state in ('smart_collect','smart_choose') then
   p:=p||jsonb_build_object('_draft_state',s.state);
 end if;
 insert into public.cinex_publish_drafts(owner_id,payload) values(p_owner,p) returning id into draft;
 update public.cinex_publish_sessions set state='idle',payload='{}',nonce=gen_random_uuid(),revision=revision+1,updated_at=now() where owner_id=p_owner;
 return draft;
end $fn$;
create or replace function public.cinex_restore_draft_v16(p_owner bigint,p_draft uuid)
returns boolean language plpgsql security invoker set search_path='' as $fn$
declare s public.cinex_publish_sessions%rowtype; d public.cinex_publish_drafts%rowtype; target text;
begin
 select * into s from public.cinex_publish_sessions where owner_id=p_owner for update;
 if not found or s.state<>'idle' then return false; end if;
 select * into d from public.cinex_publish_drafts where owner_id=p_owner and id=p_draft for update;
 if not found then return false; end if;
 target:=case when d.payload->>'_draft_state' in ('smart_collect','smart_choose','edit') then d.payload->>'_draft_state' else 'collect' end;
 if target='edit' and jsonb_typeof(d.payload->'content_first_items') is distinct from 'array' then return false; end if;
 if target='collect' and jsonb_typeof(d.payload->'list') is distinct from 'object' then return false; end if;
 update public.cinex_publish_sessions set state=target,payload=d.payload-'_draft_state'-'mass_confirmed'-'mass_auto',nonce=gen_random_uuid(),revision=revision+1,updated_at=now() where owner_id=p_owner;
 delete from public.cinex_publish_drafts where id=p_draft and owner_id=p_owner;
 return true;
end $fn$;
revoke all on function public.cinex_save_draft_v16(bigint,uuid,bigint),public.cinex_restore_draft_v16(bigint,uuid) from public,anon,authenticated;
grant execute on function public.cinex_save_draft_v16(bigint,uuid,bigint),public.cinex_restore_draft_v16(bigint,uuid) to service_role;
