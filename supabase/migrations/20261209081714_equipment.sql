-- Inventar Media: step 6 (Echipamente).
-- 1. Models may have no code prefix: imported school inventory numbers do not
--    always follow PREFIX + number. When present, a prefix is still unique.
-- 2. import_units: the CSV import, all rows in one transaction.
-- 3. Updated comment on units.inventory_code.

alter table public.models alter column code_prefix drop not null;
alter table public.models drop constraint models_code_prefix_check;
alter table public.models
  add constraint models_code_prefix_check check (code_prefix ~ '^[A-Z0-9][A-Z0-9-]*$');

comment on column public.units.inventory_code is
  'Written on the item''s label, e.g. SONCAM1. Unique across all equipment.';

comment on column public.models.code_prefix is
  'Optional start of new units'' inventory codes for this model, e.g. SONCAM -> SONCAM1, SONCAM2.';

-- p_rows: [{"rand": 2, "categorie": "Camere video", "model": "Sony FX30",
--           "cod_inventar": "SONCAM1", "serie": "123", "stare": "bună"}, ...]
-- "rand" is the line number in the file, used in error messages.
-- Categories and models are matched by name (ignoring case) and created when
-- missing; a new model gets its prefix from its first code (SONCAM1 -> SONCAM)
-- unless that prefix is invalid or already used. Every code must be new.
-- Either every row is saved or none is.
create function public.import_units(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r          record;
  v_line     integer := 0;
  v_cat      bigint;
  v_model    bigint;
  v_prefix   text;
  v_code     text;
  n_cat      integer := 0;
  n_model    integer := 0;
  n_unit     integer := 0;
begin
  if not public.is_admin() then
    raise exception 'Doar administratorul poate importa echipamente.' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Lista de importat este goală.' using errcode = '22023';
  end if;

  for r in
    select * from jsonb_to_recordset(p_rows)
      as x(rand integer, categorie text, model text, cod_inventar text, serie text, stare text)
  loop
    v_line := coalesce(r.rand, v_line + 1);
    v_code := upper(regexp_replace(coalesce(r.cod_inventar, ''), '\s+', '', 'g'));

    if nullif(trim(r.categorie), '') is null or nullif(trim(r.model), '') is null or v_code = '' then
      raise exception 'Rândul %: lipsește categoria, modelul sau codul de inventar.', v_line
        using errcode = '22023';
    end if;

    select id into v_cat from public.categories where lower(name) = lower(trim(r.categorie));
    if v_cat is null then
      insert into public.categories (name, sort_order)
      values (trim(r.categorie), (select coalesce(max(sort_order), 0) + 1 from public.categories))
      returning id into v_cat;
      n_cat := n_cat + 1;
    end if;

    select id into v_model from public.models
    where category_id = v_cat and lower(name) = lower(trim(r.model));
    if v_model is null then
      v_prefix := nullif(regexp_replace(v_code, '[0-9]+$', ''), '');
      if v_prefix is not null
         and (v_prefix !~ '^[A-Z0-9][A-Z0-9-]*$'
              or exists (select 1 from public.models where code_prefix = v_prefix)) then
        v_prefix := null;
      end if;
      insert into public.models (category_id, name, code_prefix)
      values (v_cat, trim(r.model), v_prefix)
      returning id into v_model;
      n_model := n_model + 1;
    end if;

    if exists (select 1 from public.units where inventory_code = v_code) then
      raise exception 'Rândul %: codul % există deja.', v_line, v_code using errcode = '23505';
    end if;

    insert into public.units (model_id, inventory_code, serial_number, current_condition)
    values (v_model, v_code, nullif(trim(r.serie), ''), coalesce(nullif(trim(r.stare), ''), 'bună'));
    n_unit := n_unit + 1;
  end loop;

  return jsonb_build_object('categories', n_cat, 'models', n_model, 'units', n_unit);
end;
$$;

revoke execute on function public.import_units(jsonb) from public, anon;
grant execute on function public.import_units(jsonb) to authenticated;
