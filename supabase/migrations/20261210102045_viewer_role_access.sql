-- Inventar Media: what an "observator" may see.
-- Same as a teacher (borrow and return their own items), plus read-only access
-- to everything the admin reads: all borrowings and returns, every profile's
-- name, signatures and damage photos. Writing stays admin-only: every write
-- policy and the admin-users function still check is_admin().

create function public.can_view_all()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and active and role in ('admin', 'observator')
  );
$$;

revoke execute on function public.can_view_all() from public, anon;
grant execute on function public.can_view_all() to authenticated;

drop policy "profiles: read own, admin reads all" on public.profiles;
create policy "profiles: read own, admin and observator read all"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.can_view_all()));

drop policy "borrowings: read own, admin reads all" on public.borrowings;
create policy "borrowings: read own, admin and observator read all"
  on public.borrowings for select to authenticated
  using (
    (teacher_id = (select auth.uid()) and (select public.is_active_user()))
    or (select public.can_view_all())
  );

drop policy "borrowing_items: read own, admin reads all" on public.borrowing_items;
create policy "borrowing_items: read own, admin and observator read all"
  on public.borrowing_items for select to authenticated
  using (
    (select public.can_view_all())
    or exists (
      select 1 from public.borrowings b
      where b.id = borrowing_id
        and b.teacher_id = (select auth.uid())
        and (select public.is_active_user())
    )
  );

drop policy "signatures and damage-photos: admin reads" on storage.objects;
create policy "signatures and damage-photos: admin and observator read"
  on storage.objects for select to authenticated
  using (
    bucket_id in ('signatures', 'damage-photos')
    and (select public.can_view_all())
  );
