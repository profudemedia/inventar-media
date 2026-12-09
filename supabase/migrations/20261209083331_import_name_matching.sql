-- Inventar Media: the CSV import matches category and model names the same
-- way its preview does: ignoring capitals, diacritics and extra spaces.
-- "Camera video" therefore goes into an existing "Cameră video" instead of
-- creating a second category. src/views/import.js folds names with the same
-- character table (keep the two in step).

create function app_private.fold_name(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(translate(
    regexp_replace(trim(coalesce(p, '')), '\s+', ' ', 'g'),
    'ăâîșşțţáàäéèëíìïóòöőúùüűçñĂÂÎȘŞȚŢÁÀÄÉÈËÍÌÏÓÒÖŐÚÙÜŰÇÑ',
    'aaissttaaaeeeiiioooouuuucnaaissttaaaeeeiiioooouuuucn'
  ));
$$;

create or replace function public.import_units(p_rows jsonb)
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

    select id into v_cat from public.categories
    where app_private.fold_name(name) = app_private.fold_name(r.categorie)
    order by id limit 1;
    if v_cat is null then
      insert into public.categories (name, sort_order)
      values (regexp_replace(trim(r.categorie), '\s+', ' ', 'g'), (select coalesce(max(sort_order), 0) + 1 from public.categories))
      returning id into v_cat;
      n_cat := n_cat + 1;
    end if;

    select id into v_model from public.models
    where category_id = v_cat and app_private.fold_name(name) = app_private.fold_name(r.model)
    order by id limit 1;
    if v_model is null then
      v_prefix := nullif(regexp_replace(v_code, '[0-9]+$', ''), '');
      if v_prefix is not null
         and (v_prefix !~ '^[A-Z0-9][A-Z0-9-]*$'
              or exists (select 1 from public.models where code_prefix = v_prefix)) then
        v_prefix := null;
      end if;
      insert into public.models (category_id, name, code_prefix)
      values (v_cat, regexp_replace(trim(r.model), '\s+', ' ', 'g'), v_prefix)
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
