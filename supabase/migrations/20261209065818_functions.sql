-- Inventar Media: helper functions and the two write paths teachers use.
-- borrow_items and return_items each run in one transaction and lock the
-- rows they touch, so two people can never take or return the same unit at once.

-- ---------------------------------------------------------------------------
-- Private schema: not exposed through the Supabase API
-- ---------------------------------------------------------------------------

create schema if not exists app_private;
revoke all on schema app_private from public, anon, authenticated;

-- Turn the JSON lines sent by the app into rows, trimming blank text to null.
create function app_private.borrow_lines(p_items jsonb)
returns table (unit_id bigint, condition_out text)
language sql
immutable
set search_path = ''
as $$
  select r.unit_id, nullif(trim(r.condition_out), '')
  from jsonb_to_recordset(p_items) as r(unit_id bigint, condition_out text);
$$;

create function app_private.return_lines(p_items jsonb)
returns table (item_id bigint, condition_in text, damaged boolean,
               return_notes text, damage_photo_path text)
language sql
immutable
set search_path = ''
as $$
  select r.borrowing_item_id,
         nullif(trim(r.condition_in), ''),
         coalesce(r.damaged, false),
         nullif(trim(r.return_notes), ''),
         nullif(trim(r.damage_photo_path), '')
  from jsonb_to_recordset(p_items)
       as r(borrowing_item_id bigint, condition_in text, damaged boolean,
            return_notes text, damage_photo_path text);
$$;

-- ---------------------------------------------------------------------------
-- Helpers used by row-level security
-- ---------------------------------------------------------------------------

create function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active
  );
$$;

create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active and role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- Luare în inventar
-- ---------------------------------------------------------------------------
-- p_items: [{"unit_id": 12, "condition_out": "bună, fără zgârieturi"}, ...]
-- p_signature_path: object name in the "signatures" bucket, uploaded by the
--   caller just before this call, under a folder named with their user id:
--   "<user id>/<anything>.png"
-- Returns the new borrowing id.

create function public.borrow_items(
  p_items jsonb,
  p_signature_path text,
  p_notes text default null
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid           uuid := auth.uid();
  v_borrowing_id  bigint;
  v_item_count    integer;
  v_unit_ids      bigint[];
  v_unavailable   text;
begin
  if not public.is_active_user() then
    raise exception 'Contul nu este activ.' using errcode = '42501';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Nu ați ales niciun echipament.' using errcode = '22023';
  end if;

  if exists (select 1 from app_private.borrow_lines(p_items) l where unit_id is null) then
    raise exception 'Lipsește numărul de inventar pe un rând.' using errcode = '22023';
  end if;
  if exists (select 1 from app_private.borrow_lines(p_items) l where condition_out is null) then
    raise exception 'Completați starea la preluare pentru fiecare echipament.' using errcode = '22023';
  end if;

  select count(*), array_agg(distinct unit_id) into v_item_count, v_unit_ids from app_private.borrow_lines(p_items) l;
  if cardinality(v_unit_ids) <> v_item_count then
    raise exception 'Aceeași unitate apare de două ori.' using errcode = '22023';
  end if;

  if p_signature_path is null
     or p_signature_path not like v_uid::text || '/%'
     or not exists (
       select 1 from storage.objects
       where bucket_id = 'signatures' and name = p_signature_path
     ) then
    raise exception 'Semnătura lipsește. Semnați din nou.' using errcode = '22023';
  end if;

  -- Lock the units in a fixed order, then check they are all still free.
  perform 1 from public.units where id = any (v_unit_ids) order by id for update;

  select string_agg(coalesce(u.inventory_code, '#' || l.unit_id::text), ', ' order by l.unit_id)
    into v_unavailable
  from app_private.borrow_lines(p_items) l
  left join public.units u on u.id = l.unit_id
  left join public.models m on m.id = u.model_id
  where u.id is null or u.status <> 'disponibil' or m.retired;

  if v_unavailable is not null then
    raise exception 'Nu mai sunt disponibile: %. Reîncărcați pagina și alegeți din nou.', v_unavailable
      using errcode = 'P0001';
  end if;

  insert into public.borrowings (teacher_id, signature_path, signed_at, notes)
  values (v_uid, p_signature_path, now(), nullif(trim(p_notes), ''))
  returning id into v_borrowing_id;

  insert into public.borrowing_items (borrowing_id, model_id, unit_id, condition_out)
  select v_borrowing_id, u.model_id, l.unit_id, l.condition_out
  from app_private.borrow_lines(p_items) l
  join public.units u on u.id = l.unit_id;

  update public.units u
     set status = 'imprumutat',
         current_condition = l.condition_out
    from app_private.borrow_lines(p_items) l
   where u.id = l.unit_id;

  return v_borrowing_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Returnare
-- ---------------------------------------------------------------------------
-- p_items: [{"borrowing_item_id": 5, "condition_in": "bună", "damaged": false,
--            "return_notes": null, "damage_photo_path": null}, ...]
-- A teacher may return only items from their own borrowings; the admin may
-- return anything (recorded with returned_by = the admin).
-- damage_photo_path, if given, is an object in the "damage-photos" bucket
--   uploaded by the caller under "<user id>/...".
-- A damaged item sends its unit to in_service; otherwise it becomes disponibil.
-- Returns the number of items returned.

create function public.return_items(p_items jsonb)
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
         damage_photo_path = l.damage_photo_path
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

-- ---------------------------------------------------------------------------
-- Stock per model, for the cascading dropdowns
-- ---------------------------------------------------------------------------

create view public.model_availability
with (security_invoker = true)
as
select c.id          as category_id,
       c.name        as category_name,
       c.sort_order  as category_sort_order,
       m.id          as model_id,
       m.name        as model_name,
       count(u.id) filter (where u.status = 'disponibil') as available_count,
       count(u.id) filter (where u.status <> 'retras')    as total_count
from public.models m
join public.categories c on c.id = m.category_id
left join public.units u on u.model_id = m.id
where not m.retired
group by c.id, c.name, c.sort_order, m.id, m.name;

-- ---------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------

revoke execute on function public.is_active_user()                    from public, anon;
revoke execute on function public.is_admin()                          from public, anon;
revoke execute on function public.borrow_items(jsonb, text, text)     from public, anon;
revoke execute on function public.return_items(jsonb)                 from public, anon;
revoke execute on function public.units_status_guard()                from public, anon, authenticated;
revoke execute on function public.handle_new_user()                   from public, anon, authenticated;

grant execute on function public.is_active_user()                     to authenticated;
grant execute on function public.is_admin()                           to authenticated;
grant execute on function public.borrow_items(jsonb, text, text)      to authenticated;
grant execute on function public.return_items(jsonb)                  to authenticated;
