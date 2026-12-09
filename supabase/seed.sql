-- SAMPLE DATA FOR LOCAL DEVELOPMENT ONLY.
-- `supabase db reset` loads this into a local database. It is never pushed to
-- the live project. The real catalog comes from the equipment list (import CSV).

insert into public.categories (name, sort_order) values
  ('Camere video', 1),
  ('Obiective',    2),
  ('Trepiede',     3),
  ('Lumini',       4),
  ('Audio',        5),
  ('Accesorii',    6);

insert into public.models (category_id, name, code_prefix)
select c.id, m.name, m.code_prefix
from (values
  ('Camere video', 'Sony FX30',            'SONCAM'),
  ('Obiective',    'Sony E 18-105mm f/4',  'SONOB'),
  ('Trepiede',     'Manfrotto 290',        'MANTRE'),
  ('Lumini',       'Godox SL60W',          'GODLUM'),
  ('Audio',        'Rode Wireless GO II',  'RODAUD'),
  ('Accesorii',    'Acumulator Sony NP-FZ100', 'SONACU')
) as m (category, name, code_prefix)
join public.categories c on c.name = m.category;

insert into public.units (model_id, inventory_code, serial_number, current_condition)
select m.id, m.code_prefix || n, 'SN-' || m.code_prefix || '-' || lpad(n::text, 3, '0'), 'bună'
from public.models m
cross join generate_series(1, 3) as n;
