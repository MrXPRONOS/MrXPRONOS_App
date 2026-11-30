create table if not exists public.cinex_publish_channels (
  chat_id bigint primary key check(chat_id < -1000000000000),
  title text not null, username text, is_private boolean not null,
  role text not null check(role in ('distribution','archive','protected')),
  verified_at timestamptz not null
);
create table if not exists public.cinex_publish_lists (
  id uuid primary key default gen_random_uuid(), owner_id bigint not null,
  name text not null check(length(name) between 1 and 60),
  mode text not null check(mode in ('simple','smart')),
  targets bigint[] not null check(cardinality(targets) between 1 and 100),
  archive_chat bigint references public.cinex_publish_channels(chat_id),
  hours integer check(hours in (6,12,24,36,47)),
  clean boolean not null default false, style boolean not null default false,
  silent boolean not null default false, active boolean not null default true,
  updated_at timestamptz not null default now(),
  check(mode<>'smart' or archive_chat is not null),
  check(archive_chat is null or not (archive_chat=any(targets)))
);
create unique index if not exists cinex_publish_list_name on public.cinex_publish_lists(owner_id,lower(name)) where active;
create table if not exists public.cinex_publish_sessions (
 owner_id bigint primary key, nonce uuid not null default gen_random_uuid(),
 revision bigint not null default 0, state text not null, payload jsonb not null default '{}',
 updated_at timestamptz not null default now()
);
create table if not exists public.cinex_publish_jobs (
 id uuid primary key default gen_random_uuid(), owner_id bigint not null,
 list_id uuid references public.cinex_publish_lists(id), config jsonb not null,
 items jsonb not null, state text not null check(state in ('queued','running','complete','partial','review','cancelled')),
 run_at timestamptz not null default now(), cursor integer not null default 0,
 stats jsonb not null default '{}', updated_at timestamptz not null default now(),
 created_at timestamptz not null default now()
);
create index if not exists cinex_publish_due_idx on public.cinex_publish_jobs(run_at) where state='queued';
create table if not exists public.cinex_publish_receipts (
 job_id uuid references public.cinex_publish_jobs(id), chat_id bigint not null,
 item_key text not null, stage text not null check(stage in ('reserved','confirmed','review')),
 message_id bigint, proof jsonb not null default '{}', created_at timestamptz not null default now(),
 primary key(job_id,chat_id,item_key)
);
create table if not exists public.cinex_publish_expiry (
 job_id uuid references public.cinex_publish_jobs(id), chat_id bigint not null,
 message_id bigint not null, archive_chat bigint not null, archive_message bigint not null,
 poster_message bigint not null, due_at timestamptz not null, sent_at timestamptz not null,
 state text not null default 'pending' check(state in ('pending','running','deleted','review','expired')),
 updated_at timestamptz not null default now(), primary key(chat_id,message_id),
 check(chat_id<>archive_chat)
);
create index if not exists cinex_publish_expiry_due on public.cinex_publish_expiry(due_at) where state='pending';
create table if not exists public.cinex_publish_settings (
 key text primary key, value text not null
);
insert into public.cinex_publish_settings(key,value) values ('scheduler_key',replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','')) on conflict do nothing;
do $$
declare t text;
begin
 foreach t in array array['channels','lists','sessions','jobs','receipts','expiry','settings'] loop
 execute format('alter table public.%I enable row level security','cinex_publish_'||t);
 execute format('revoke all on public.%I from public,anon,authenticated','cinex_publish_'||t);
 execute format('grant select,insert,update,delete on public.%I to service_role','cinex_publish_'||t);
 end loop;
end $$;
with inv as (
 select (v.decrypted_secret::jsonb->>'channel_id')::bigint chat_id,
 coalesce(nullif(v.decrypted_secret::jsonb->>'title',''),i.public_title,'Canal') title,
 i.public_username username,i.is_private,i.verified_at
 from mrx_secure.telegram_admin_inventory i
 join vault.decrypted_secrets v on v.id=i.vault_secret_id
 where i.bot_id=8586885516 and i.bot_can_post
 and i.verified_at>now()-interval '14 days' and v.decrypted_secret ~ '^\s*\{'
)
insert into public.cinex_publish_channels(chat_id,title,username,is_private,role,verified_at)
select distinct on (chat_id) chat_id,title,username,is_private,
 case when exists(select 1 from public.cinex_archive_destinations d where d.chat_id=inv.chat_id) then 'archive'
 when is_private and title ~* '(vidéothèque|videotheque|stock privé|secours|sauvegarde)' then 'protected'
 else 'distribution' end,verified_at
from inv where chat_id < -1000000000000 order by chat_id,verified_at desc
on conflict(chat_id) do update set title=excluded.title,username=excluded.username,is_private=excluded.is_private,role=excluded.role,verified_at=excluded.verified_at;