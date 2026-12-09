-- Inventar Media: row-level security, table privileges and storage buckets.
--
-- Teachers: read the equipment catalog and their own profile and borrowings.
--           They never write tables directly; they call borrow_items / return_items.
-- Admin:    reads everything; edits the catalog and profiles directly.
-- Anonymous visitors: nothing.

alter table public.profiles        enable row level security;
alter table public.categories      enable row level security;
alter table public.models          enable row level security;
alter table public.units           enable row level security;
alter table public.borrowings      enable row level security;
alter table public.borrowing_items enable row level security;

-- ---------------------------------------------------------------------------
-- Table privileges (Supabase grants everything to anon/authenticated by default)
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon;

revoke insert, update, delete, truncate on public.profiles        from authenticated;
revoke insert, update, delete, truncate on public.borrowings      from authenticated;
revoke insert, update, delete, truncate on public.borrowing_items from authenticated;
revoke truncate on public.categories, public.models, public.units from authenticated;

-- The admin can rename people, change roles and deactivate accounts, nothing else.
grant update (full_name, role, active) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------

create policy "profiles: read own, admin reads all"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "profiles: admin updates"
  on public.profiles for update to authenticated
  using ((select public.is_admin()))
  with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Catalog: categories, models, units
-- ---------------------------------------------------------------------------

create policy "categories: active users read"
  on public.categories for select to authenticated
  using ((select public.is_active_user()));
create policy "categories: admin inserts"
  on public.categories for insert to authenticated
  with check ((select public.is_admin()));
create policy "categories: admin updates"
  on public.categories for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "categories: admin deletes"
  on public.categories for delete to authenticated
  using ((select public.is_admin()));

create policy "models: active users read"
  on public.models for select to authenticated
  using ((select public.is_active_user()));
create policy "models: admin inserts"
  on public.models for insert to authenticated
  with check ((select public.is_admin()));
create policy "models: admin updates"
  on public.models for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "models: admin deletes"
  on public.models for delete to authenticated
  using ((select public.is_admin()));

create policy "units: active users read"
  on public.units for select to authenticated
  using ((select public.is_active_user()));
create policy "units: admin inserts"
  on public.units for insert to authenticated
  with check ((select public.is_admin()));
create policy "units: admin updates"
  on public.units for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "units: admin deletes"
  on public.units for delete to authenticated
  using ((select public.is_admin()));
-- Deleting anything that has borrowing history fails on the foreign keys;
-- the app retires it instead.

-- ---------------------------------------------------------------------------
-- Borrowings: read only; written by borrow_items / return_items
-- ---------------------------------------------------------------------------

create policy "borrowings: read own, admin reads all"
  on public.borrowings for select to authenticated
  using (
    (teacher_id = (select auth.uid()) and (select public.is_active_user()))
    or (select public.is_admin())
  );

create policy "borrowing_items: read own, admin reads all"
  on public.borrowing_items for select to authenticated
  using (
    (select public.is_admin())
    or exists (
      select 1 from public.borrowings b
      where b.id = borrowing_id
        and b.teacher_id = (select auth.uid())
        and (select public.is_active_user())
    )
  );

-- ---------------------------------------------------------------------------
-- Storage: private buckets for signatures and damage photos
-- ---------------------------------------------------------------------------
-- Uploads go under a folder named with the uploader's user id.
-- Only the admin can view or download them.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('signatures',    'signatures',    false, 512000,  array['image/png']),
  ('damage-photos', 'damage-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "signatures: upload into own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'signatures'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_user())
  );

create policy "damage-photos: upload into own folder"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'damage-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and (select public.is_active_user())
  );

create policy "signatures and damage-photos: admin reads"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('signatures', 'damage-photos')
    and (select public.is_admin())
  );
