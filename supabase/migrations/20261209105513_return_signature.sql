-- Inventar Media: a signature when returning, like the one when borrowing.
-- One signature covers everything returned together. A teacher must sign;
-- the admin marking an item returned on a teacher's behalf may leave it
-- unsigned. The PNG goes to the private "signatures" bucket, under the
-- signer's own folder, exactly like the borrowing signature.

alter table public.borrowing_items add column return_signature_path text;
alter table public.borrowing_items
  add constraint borrowing_items_return_signature_check
  check (returned_at is not null or return_signature_path is null);

comment on column public.borrowing_items.return_signature_path is
  'Signature given when the item was returned (signatures bucket). Null when the admin returned it on the teacher''s behalf.';

-- p_items as before; p_signature_path: object in the "signatures" bucket,
-- uploaded by the caller just before this call under "<user id>/...".
drop function public.return_items(jsonb);

create function public.return_items(p_items jsonb, p_signature_path text default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_is_admin  boolean := public.is_admin();
  v_count     integer;
  v_ids       bigint[];
  v_bad       text;
begin
  if not public.is_active_user() then
    raise exception 'Contul nu este activ.' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Nu ați ales niciun echipament de returnat.' using errcode = '22023';
  end if;

  if exists (select 1 from app_private.return_lines(p_items) l where item_id is null) then
    raise exception 'Lipsește echipamentul pe un rând.' using errcode = '22023';
  end if;
  if exists (select 1 from app_private.return_lines(p_items) l where condition_in is null) then
    raise exception 'Completați starea la returnare pentru fiecare echipament.' using errcode = '22023';
  end if;

  select count(*), array_agg(distinct item_id) into v_count, v_ids from app_private.return_lines(p_items) l;
  if cardinality(v_ids) <> v_count then
    raise exception 'Același echipament apare de două ori.' using errcode = '22023';
  end if;

  -- A teacher signs every return. The admin marking an item returned on a
  -- teacher's behalf may leave it unsigned (the teacher is usually not there).
  if p_signature_path is not null or not v_is_admin then
    if p_signature_path is null
       or p_signature_path not like v_uid::text || '/%'
       or not exists (
         select 1 from storage.objects
         where bucket_id = 'signatures' and name = p_signature_path
       ) then
      raise exception 'Semnătura lipsește. Semnați din nou.' using errcode = '22023';
    end if;
  end if;

  if exists (
    select 1 from app_private.return_lines(p_items) l
    where l.damage_photo_path is not null
      and (l.damage_photo_path not like v_uid::text || '/%'
           or not exists (
             select 1 from storage.objects o
             where o.bucket_id = 'damage-photos' and o.name = l.damage_photo_path
           ))
  ) then
    raise exception 'Fotografia nu a fost încărcată. Încercați din nou.' using errcode = '22023';
  end if;

  -- Lock the borrowing lines in a fixed order.
  perform 1 from public.borrowing_items where id = any (v_ids) order by id for update;

  -- Unknown, already returned, or (for a teacher) someone else's.
  select string_agg(coalesce(u.inventory_code, '#' || l.item_id::text), ', ' order by l.item_id)
    into v_bad
  from app_private.return_lines(p_items) l
  left join public.borrowing_items bi on bi.id = l.item_id
  left join public.borrowings b on b.id = bi.borrowing_id
  left join public.units u on u.id = bi.unit_id
  where bi.id is null
     or bi.returned_at is not null
     or (not v_is_admin and b.teacher_id <> v_uid);

  if v_bad is not null then
    raise exception 'Nu puteți returna: %.', v_bad using errcode = '42501';
  end if;

  update public.borrowing_items bi
     set returned_at       = now(),
         returned_by       = v_uid,
         condition_in      = l.condition_in,
         damaged           = l.damaged,
         return_notes      = l.return_notes,
         damage_photo_path = l.damage_photo_path,
         return_signature_path = p_signature_path
    from app_private.return_lines(p_items) l
   where bi.id = l.item_id;

  update public.units u
     set status = case when l.damaged then 'in_service'::public.unit_status
                       else 'disponibil'::public.unit_status end,
         current_condition = l.condition_in
    from app_private.return_lines(p_items) l
    join public.borrowing_items bi on bi.id = l.item_id
   where u.id = bi.unit_id;

  return v_count;
end;
$$;

revoke execute on function public.return_items(jsonb, text) from public, anon;
grant execute on function public.return_items(jsonb, text) to authenticated;
