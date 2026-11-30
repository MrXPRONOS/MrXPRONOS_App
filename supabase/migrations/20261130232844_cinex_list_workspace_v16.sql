alter table public.cinex_publish_lists add column if not exists favorite boolean not null default false;
alter table public.cinex_publish_lists add column if not exists protected boolean not null default false;
alter table public.cinex_publish_channels add column if not exists category_override text check(category_override in ('films','series','anime','sport','crypto','autre'));
create table if not exists public.cinex_publish_drafts (
 id uuid primary key default gen_random_uuid(),
 owner_id bigint not null,
 payload jsonb not null check(jsonb_typeof(payload)='object'),
 created_at timestamptz not null default now()
);
alter table public.cinex_publish_drafts enable row level security;
revoke all on public.cinex_publish_drafts from public,anon,authenticated;
grant select,insert,delete on public.cinex_publish_drafts to service_role;
create index if not exists cinex_publish_drafts_owner_idx on public.cinex_publish_drafts(owner_id,created_at desc,id desc);
create or replace function public.cinex_list_protection_v16() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.protected and (tg_op='DELETE' or new.active is false) then raise exception 'protected list'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke execute on function public.cinex_list_protection_v16() from public,anon,authenticated;
grant execute on function public.cinex_list_protection_v16() to service_role;
drop trigger if exists cinex_list_protection on public.cinex_publish_lists;
create trigger cinex_list_protection before update or delete on public.cinex_publish_lists for each row execute function public.cinex_list_protection_v16();
create or replace function public.cinex_save_draft_v16(p_owner bigint,p_nonce uuid,p_revision bigint) returns uuid language plpgsql security invoker set search_path='' as $$
declare s public.cinex_publish_sessions%rowtype; draft uuid;
begin
 select * into s from public.cinex_publish_sessions where owner_id=p_owner and nonce=p_nonce and revision=p_revision for update;
 if not found or s.state not in ('collect','preview','schedule','draft_targets') or jsonb_typeof(s.payload->'items') is distinct from 'array' or jsonb_array_length(s.payload->'items')=0 then raise exception 'draft session unavailable'; end if;
 if (select count(*) from public.cinex_publish_drafts where owner_id=p_owner)>=50 then raise exception 'draft quota'; end if;
 insert into public.cinex_publish_drafts(owner_id,payload) values(p_owner,s.payload-'run_at'-'mass_confirmed'-'target_edit') returning id into draft;
 update public.cinex_publish_sessions set state='idle',payload='{}',nonce=gen_random_uuid(),revision=revision+1,updated_at=now() where owner_id=p_owner;
 return draft;
end $$;
create or replace function public.cinex_restore_draft_v16(p_owner bigint,p_draft uuid) returns boolean language plpgsql security invoker set search_path='' as $$
declare s public.cinex_publish_sessions%rowtype; d public.cinex_publish_drafts%rowtype;
begin
 select * into s from public.cinex_publish_sessions where owner_id=p_owner for update;
 if not found or s.state<>'idle' then return false; end if;
 select * into d from public.cinex_publish_drafts where owner_id=p_owner and id=p_draft for update;
 if not found then return false; end if;
 update public.cinex_publish_sessions set state='collect',payload=d.payload,nonce=gen_random_uuid(),revision=revision+1,updated_at=now() where owner_id=p_owner;
 delete from public.cinex_publish_drafts where id=p_draft and owner_id=p_owner;
 return true;
end $$;
revoke execute on function public.cinex_save_draft_v16(bigint,uuid,bigint),public.cinex_restore_draft_v16(bigint,uuid) from public,anon,authenticated;
grant execute on function public.cinex_save_draft_v16(bigint,uuid,bigint),public.cinex_restore_draft_v16(bigint,uuid) to service_role;