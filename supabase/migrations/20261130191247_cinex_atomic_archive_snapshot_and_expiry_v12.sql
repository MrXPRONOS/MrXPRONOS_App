create or replace function public.cinex_archive_observe_keyboard(p_chat bigint,p_message bigint,p_photo text,p_markup jsonb,p_observed timestamptz)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 if p_chat>=-1000000000000 or p_message<=0 or p_photo is null or p_observed is null
    or p_observed>now()+interval '30 seconds' or jsonb_typeof(p_markup->'inline_keyboard') is distinct from 'array' then
  return false;
 end if;
 insert into public.cinex_archive_keyboard_snapshots(chat_id,message_id,photo_unique,markup,observed_at)
 values(p_chat,p_message,p_photo,p_markup,p_observed)
 on conflict(chat_id,message_id) do update set
 photo_unique=excluded.photo_unique,markup=excluded.markup,observed_at=excluded.observed_at
 where public.cinex_archive_keyboard_snapshots.observed_at<=excluded.observed_at;
 return found;
end $$;
revoke execute on function public.cinex_archive_observe_keyboard(bigint,bigint,text,jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.cinex_archive_observe_keyboard(bigint,bigint,text,jsonb,timestamptz) to service_role;
create or replace function public.cinex_publish_expiry_from_receipt()
returns trigger language plpgsql security invoker set search_path='' as $$
declare cfg jsonb; e jsonb; a public.cinex_publish_receipts%rowtype; p public.cinex_publish_receipts%rowtype;
 sent timestamptz; hrs integer; ach bigint; amid bigint; pmid bigint; archive_url text;
begin
 if new.stage<>'confirmed' or not(new.proof ? 'expiry') then return new; end if;
 e:=new.proof->'expiry';
 select config into cfg from public.cinex_publish_jobs where id=new.job_id;
 if cfg is null or cfg->>'mode'<>'smart' or not(new.item_key ~ '^g[0-9]+:v[0-9]+$') then raise exception 'expiry context invalid'; end if;
 hrs:=(cfg->>'hours')::integer; ach:=(e->>'archive_chat')::bigint;
 amid:=(e->>'archive_message')::bigint; pmid:=(e->>'poster_message')::bigint;
 if hrs is null or hrs not in (6,12,24,36,47) or ach is null or ach<>(cfg->>'archive_chat')::bigint or ach=new.chat_id or amid<=0 or pmid<=0
 or not exists(select 1 from jsonb_array_elements_text(cfg->'targets') as t(chat) where t.chat::bigint=new.chat_id) then raise exception 'expiry route invalid'; end if;
 select * into a from public.cinex_publish_receipts where job_id=new.job_id and chat_id=ach and item_key=new.item_key and message_id=amid and stage='confirmed';
 if not found or a.proof->>'unique' is null or a.proof->>'unique' is distinct from new.proof->>'unique' or coalesce(a.proof->>'download','') !~ '^https://t[.]me/CineRadarFr_Bot[?]start=d_[A-Za-z0-9_-]{24}$' then raise exception 'expiry archive proof invalid'; end if;
 select * into p from public.cinex_publish_receipts where job_id=new.job_id and chat_id=new.chat_id and item_key=split_part(new.item_key,':',1)||':poster' and message_id=pmid and stage='confirmed';
 archive_url:='https://t.me/c/'||substring(ach::text from 5)||'/'||amid;
 if not found or not coalesce((p.proof->'urls') ? archive_url,false) or not coalesce((p.proof->'urls') ? (a.proof->>'download'),false) then raise exception 'expiry poster proof invalid'; end if;
 sent:=to_timestamp((new.proof->>'date')::double precision);
 if sent is null or sent>now()+interval '1 minute' or sent<now()-interval '7 days' then raise exception 'expiry time invalid'; end if;
 insert into public.cinex_publish_expiry(job_id,chat_id,message_id,archive_chat,archive_message,poster_message,sent_at,due_at)
 values(new.job_id,new.chat_id,new.message_id,ach,amid,pmid,sent,sent+make_interval(hours=>hrs))
 on conflict(chat_id,message_id) do nothing;
 return new;
end $$;
revoke execute on function public.cinex_publish_expiry_from_receipt() from public,anon,authenticated;
grant execute on function public.cinex_publish_expiry_from_receipt() to service_role;
drop trigger if exists cinex_publish_expiry_confirmed on public.cinex_publish_receipts;
create trigger cinex_publish_expiry_confirmed after insert or update of stage,proof on public.cinex_publish_receipts
for each row execute function public.cinex_publish_expiry_from_receipt();