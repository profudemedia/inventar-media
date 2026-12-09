-- Inventar Media: tables, constraints and integrity triggers.
-- Equipment is three levels: category -> model -> unit (one row per physical piece).

create type public.user_role as enum ('profesor', 'admin');

-- Stored without diacritics; the interface shows
-- disponibil / împrumutat / în service / retras.
create type public.unit_status as enum ('disponibil', 'imprumutat', 'in_service', 'retras');

-- ---------------------------------------------------------------------------
-- People
-- ---------------------------------------------------------------------------

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete restrict,
  full_name   text not null check (length(trim(full_name)) > 0),
  email       text not null unique,
  role        public.user_role not null default 'profesor',
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

comment on table public.profiles is
  'One row per login. Created automatically when the admin creates an account. Never deleted: deactivate instead, so history stays intact.';

-- ---------------------------------------------------------------------------
-- Equipment catalog
-- ---------------------------------------------------------------------------

create table public.categories (
  id          bigint generated always as identity primary key,
  name        text not null unique check (length(trim(name)) > 0),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now()
);

create table public.models (
  id           bigint generated always as identity primary key,
  category_id  bigint not null references public.categories (id) on delete restrict,
  name         text not null check (length(trim(name)) > 0),
  code_prefix  text not null unique check (code_prefix ~ '^[A-Z0-9]+$'),
  notes        text,
  retired      boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (category_id, name)
);

comment on column public.models.code_prefix is
  'Start of every unit''s inventory code for this model, e.g. SONCAM -> SONCAM1, SONCAM2.';

create table public.units (
  id                 bigint generated always as identity primary key,
  model_id           bigint not null references public.models (id) on delete restrict,
  inventory_code     text not null unique
                       check (inventory_code ~ '^\S+$' and inventory_code = upper(inventory_code)),
  serial_number      text,
  status             public.unit_status not null default 'disponibil',
  current_condition  text,
  created_at         timestamptz not null default now()
);

comment on column public.units.inventory_code is
  'Printed on the label and QR sticker, e.g. SONCAM1. Unique across all equipment.';
comment on column public.units.current_condition is
  'Last recorded condition; pre-fills "Starea la preluare" on the next borrowing.';

create index units_model_id_idx on public.units (model_id);
create index models_category_id_idx on public.models (category_id);

-- ---------------------------------------------------------------------------
-- Borrowing records (written only through borrow_items / return_items)
-- ---------------------------------------------------------------------------

create table public.borrowings (
  id              bigint generated always as identity primary key,
  teacher_id      uuid not null references public.profiles (id) on delete restrict,
  created_at      timestamptz not null default now(),
  signature_path  text not null,
  signed_at       timestamptz not null,
  notes           text
);

comment on table public.borrowings is
  'One signed handover. A teacher signs once for all the items in it.';

create index borrowings_teacher_id_idx on public.borrowings (teacher_id);

create table public.borrowing_items (
  id                 bigint generated always as identity primary key,
  borrowing_id       bigint not null references public.borrowings (id) on delete restrict,
  model_id           bigint not null references public.models (id) on delete restrict,
  unit_id            bigint not null references public.units (id) on delete restrict,
  condition_out      text not null,
  returned_at        timestamptz,
  returned_by        uuid references public.profiles (id) on delete restrict,
  condition_in       text,
  damaged            boolean not null default false,
  return_notes       text,
  damage_photo_path  text,
  unique (borrowing_id, unit_id),
  check ((returned_at is null) = (returned_by is null)),
  check (returned_at is not null or condition_in is null)
);

comment on column public.borrowing_items.damaged is
  'Set when the item came back defect; the unit then goes to status in_service.';

-- A unit can be out on at most one open borrowing at a time.
-- This is the last line of defence against two teachers taking the same piece.
create unique index borrowing_items_one_open_per_unit
  on public.borrowing_items (unit_id) where returned_at is null;

create index borrowing_items_borrowing_id_idx on public.borrowing_items (borrowing_id);
create index borrowing_items_unit_id_idx on public.borrowing_items (unit_id);

-- ---------------------------------------------------------------------------
-- Integrity triggers
-- ---------------------------------------------------------------------------

-- Keep units.status consistent with open borrowings, whoever edits the unit.
create function public.units_status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_open boolean;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  select exists (
    select 1 from public.borrowing_items
    where unit_id = new.id and returned_at is null
  ) into v_open;

  if v_open and new.status <> 'imprumutat' then
    raise exception 'Unitatea % este împrumutată. Marcați-o întâi ca returnată.', new.inventory_code
      using errcode = 'P0001';
  end if;
  if not v_open and new.status = 'imprumutat' then
    raise exception 'Unitatea % nu poate fi marcată împrumutată fără o fișă de împrumut.', new.inventory_code
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger units_status_guard
  before insert or update of status on public.units
  for each row execute function public.units_status_guard();

-- Create a profile for every new auth user. The admin-users function passes
-- full_name in the user metadata; role defaults to profesor.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), new.email),
    new.email
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
