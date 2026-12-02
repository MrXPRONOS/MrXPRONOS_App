-- Preserve dynamic category definitions in the existing daily/manual backup.
-- Both routines remain SECURITY INVOKER; no new public API privileges.
create or replace function public.cinex_backup_lists_v18(p_owner bigint,p_reason text default 'manual')
returns uuid language plpgsql set search_path to '' as $function$
declare bid uuid; data jsonb;
begin
 if p_owner is null or p_owner<=0 or p_reason not in ('manual','daily') then raise exception 'invalid backup scope'; end if;
 perform pg_catalog.pg_advisory_xact_lock(p_owner);
 select coalesce(jsonb_agg(to_jsonb(l)||case when s.value in ('films','series','anime','sport','crypto','autre') and l.mode='simple' then jsonb_build_object('category_rule',s.value) else '{}'::jsonb end order by l.id),'[]'::jsonb)
 into data from public.cinex_publish_lists l left join public.cinex_publish_settings s on s.key='list_category:'||p_owner::text||':'||l.id::text where l.owner_id=p_owner and l.active;
 if jsonb_array_length(data)=0 then return null; end if;
 if p_reason='daily' and exists(select 1 from public.cinex_publish_list_backups where owner_id=p_owner and reason='daily' and created_at>=date_trunc('day',now())) then return null; end if;
 insert into public.cinex_publish_list_backups(owner_id,reason,lists) values(p_owner,p_reason,data) returning id into bid;
 delete from public.cinex_publish_list_backups where owner_id=p_owner and reason='daily' and created_at<now()-interval '90 days';
 return bid;
end $function$;

create or replace function public.cinex_restore_list_copy_v18(p_owner bigint,p_backup uuid,p_list uuid)
returns uuid language plpgsql set search_path to '' as $function$
declare row_data jsonb; original public.cinex_publish_lists%rowtype; new_id uuid; new_name text; attempt integer:=0; category text;
begin
 if p_owner is null or p_owner<=0 then raise exception 'invalid owner'; end if;
 perform pg_catalog.pg_advisory_xact_lock(p_owner);
 select x into row_data from public.cinex_publish_list_backups b cross join lateral jsonb_array_elements(b.lists) x where b.id=p_backup and b.owner_id=p_owner and x->>'id'=p_list::text;
 if row_data is null then raise exception 'backup list unavailable'; end if;
 original:=jsonb_populate_record(null::public.cinex_publish_lists,row_data);
 category:=row_data->>'category_rule';
 if category is not null and (category not in ('films','series','anime','sport','crypto','autre') or original.mode<>'simple') then raise exception 'invalid category rule'; end if;
 if original.owner_id is distinct from p_owner or original.targets is null or cardinality(original.targets)=0 or cardinality(original.targets)>100 or exists(select 1 from unnest(original.targets) c(id) where not exists(select 1 from public.cinex_publish_channels where chat_id=c.id and role='distribution')) then raise exception 'unverified target'; end if;
 if original.mode='smart' and (original.archive_chat is null or not exists(select 1 from public.cinex_publish_channels where chat_id=original.archive_chat and role='archive' and is_private)) then raise exception 'unverified archive'; end if;
 new_name:=left(original.name,45)||' — restaurée';
 while exists(select 1 from public.cinex_publish_lists where owner_id=p_owner and active and lower(name)=lower(new_name)) loop
  attempt:=attempt+1; if attempt>100 then raise exception 'name unavailable'; end if;
  new_name:=left(original.name,40)||' — restaurée '||attempt;
 end loop;
 new_id:=gen_random_uuid();
 original.id:=new_id;original.name:=new_name;original.active:=true;original.updated_at:=now();
 insert into public.cinex_publish_lists select (original).*;
 if category is not null then
  insert into public.cinex_publish_settings(key,value) values('list_category:'||p_owner::text||':'||new_id::text,category);
 end if;
 return new_id;
end $function$;
revoke all on function public.cinex_backup_lists_v18(bigint,text) from public,anon,authenticated;
revoke all on function public.cinex_restore_list_copy_v18(bigint,uuid,uuid) from public,anon,authenticated;
grant execute on function public.cinex_backup_lists_v18(bigint,text) to service_role;
grant execute on function public.cinex_restore_list_copy_v18(bigint,uuid,uuid) to service_role;
