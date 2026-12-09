-- End-to-end checks of the schema, row-level security and the borrow/return
-- functions. Run with supabase/tests/run.sh. Stops at the first failure.

\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
\o /dev/null

-- ---------------------------------------------------------------------------
-- Test helpers
-- ---------------------------------------------------------------------------

create schema t;
grant usage on schema t to anon, authenticated;

create function t.ok(p_pass boolean, p_label text) returns void
language plpgsql as $$
begin
  if p_pass is distinct from true then
    raise exception 'FAILED: %', p_label;
  end if;
  raise notice 'ok: %', p_label;
end;
$$;

create function t.refused(p_sql text, p_pattern text, p_label text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not like p_pattern then
      raise exception 'FAILED: % (wrong error: "%")', p_label, sqlerrm;
    end if;
    raise notice 'ok: % (refused: %)', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAILED: % (was not refused)', p_label;
end;
$$;

-- Act as a logged-in user, the way PostgREST does: JWT claims + role.
create function t.as_user(p_email text) returns void
language plpgsql security definer as $$
declare v_id uuid;
begin
  select id into strict v_id from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', v_id, 'role', 'authenticated')::text, false);
end;
$$;

create function t.unit(p_code text) returns bigint
language sql security definer as $$ select id from public.units where inventory_code = p_code $$;

create function t.status(p_code text) returns text
language sql security definer as $$ select status::text from public.units where inventory_code = p_code $$;

create function t.uid(p_email text) returns text
language sql security definer as $$ select id::text from auth.users where email = p_email $$;

grant execute on all functions in schema t to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Accounts: inviting a user creates their profile
-- ---------------------------------------------------------------------------

insert into auth.users (email, raw_user_meta_data) values
  ('andrei@scoala.test', '{"full_name": "Andrei Admin"}'),
  ('ana@scoala.test',    '{"full_name": "Ana Popescu"}'),
  ('bogdan@scoala.test', '{"full_name": "Bogdan Ionescu"}'),
  ('fost@scoala.test',   '{}');

select t.ok((select count(*) = 4 from public.profiles), 'each auth user gets a profile');
select t.ok((select full_name = 'Ana Popescu' and role = 'profesor' from public.profiles where email = 'ana@scoala.test'),
            'profile takes the given name and defaults to profesor');
select t.ok((select full_name = 'fost@scoala.test' from public.profiles where email = 'fost@scoala.test'),
            'missing name falls back to the email');

-- The first admin is set once by hand, exactly like this, in the SQL editor.
update public.profiles set role = 'admin' where email = 'andrei@scoala.test';
update public.profiles set active = false where email = 'fost@scoala.test';

-- ---------------------------------------------------------------------------
-- Anonymous visitors see nothing
-- ---------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"role": "anon"}', false);
set role anon;
select t.refused('select * from public.units', '%permission denied%', 'anon cannot read units');
select t.refused('select * from public.borrowings', '%permission denied%', 'anon cannot read borrowings');
select t.refused($q$select public.borrow_items('[]', 'x')$q$, '%permission denied%', 'anon cannot call borrow_items');
reset role;

-- ---------------------------------------------------------------------------
-- A teacher reads the catalog but cannot change it
-- ---------------------------------------------------------------------------

select t.as_user('ana@scoala.test');
set role authenticated;

select t.ok((select count(*) = 18 from public.units), 'teacher sees all 18 sample units');
select t.ok((select available_count = 3 from public.model_availability where model_name = 'Sony FX30'),
            'availability view: 3 Sony FX30 free');
select t.ok((select count(*) = 1 from public.profiles), 'teacher sees only her own profile');

select t.refused($q$insert into public.units (model_id, inventory_code) values (1, 'HACK1')$q$,
                 '%row-level security%', 'teacher cannot add units');
-- Row-level security skips rows a user may not update, without an error.
update public.units set status = 'retras' where inventory_code = 'SONCAM1';
select t.ok(t.status('SONCAM1') = 'disponibil', 'teacher cannot change a unit (update had no effect)');
update public.profiles set role = 'admin' where id = auth.uid();
select t.ok((select role = 'profesor' from public.profiles where id = auth.uid()),
            'teacher cannot make herself admin (update had no effect)');
select t.refused($q$insert into public.borrowings (teacher_id, signature_path, signed_at) values (auth.uid(), 'x', now())$q$,
                 '%permission denied%', 'teacher cannot write borrowings directly');

-- ---------------------------------------------------------------------------
-- Signatures: upload into own folder only
-- ---------------------------------------------------------------------------

select t.refused(format($q$insert into storage.objects (bucket_id, name) values ('signatures', '%s/x.png')$q$,
                        t.uid('bogdan@scoala.test')),
                 '%row-level security%', 'teacher cannot upload into someone else''s folder');

insert into storage.objects (bucket_id, name)
values ('signatures', t.uid('ana@scoala.test') || '/semnatura-1.png');

-- ---------------------------------------------------------------------------
-- Luare în inventar
-- ---------------------------------------------------------------------------

select t.refused(format($q$select public.borrow_items('[{"unit_id": %s, "condition_out": "bună"}]', '%s/lipsa.png')$q$,
                        t.unit('SONCAM1'), t.uid('ana@scoala.test')),
                 'Semnătura lipsește%', 'borrowing needs an uploaded signature');
select t.refused(format($q$select public.borrow_items('[{"unit_id": %s, "condition_out": "  "}]', '%s/semnatura-1.png')$q$,
                        t.unit('SONCAM1'), t.uid('ana@scoala.test')),
                 'Completați starea la preluare%', 'condition on pickup is required');
select t.refused(format($q$select public.borrow_items('[{"unit_id": %1$s, "condition_out": "a"}, {"unit_id": %1$s, "condition_out": "b"}]', '%2$s/semnatura-1.png')$q$,
                        t.unit('SONCAM1'), t.uid('ana@scoala.test')),
                 'Aceeași unitate%', 'the same unit cannot appear twice');
select t.refused($q$select public.borrow_items('[]', 'x')$q$, 'Nu ați ales%', 'empty borrowing is refused');

select public.borrow_items(
  format('[{"unit_id": %s, "condition_out": "bună"}, {"unit_id": %s, "condition_out": "zgârietură pe ecran"}]',
         t.unit('SONCAM1'), t.unit('SONCAM2'))::jsonb,
  t.uid('ana@scoala.test') || '/semnatura-1.png',
  'Pentru proiectul clasei a X-a'
) as ana_borrowing \gset

select t.ok(t.status('SONCAM1') = 'imprumutat' and t.status('SONCAM2') = 'imprumutat', 'both units marked împrumutat');
select t.ok((select available_count = 1 from public.model_availability where model_name = 'Sony FX30'),
            'availability drops to 1');
select t.ok((select current_condition = 'zgârietură pe ecran' from public.units where inventory_code = 'SONCAM2'),
            'condition on pickup becomes the unit''s current condition');
select t.ok((select count(*) = 2 from public.borrowing_items where returned_at is null),
            'Ana sees her 2 items out');
select t.ok((select teacher_id = auth.uid() and signed_at is not null from public.borrowings where id = :ana_borrowing),
            'borrowing records Ana and the signing time');
select t.ok((select count(*) = 0 from storage.objects), 'teacher cannot read signatures, even her own');

-- ---------------------------------------------------------------------------
-- A second teacher cannot take the same unit, see Ana's records or return them
-- ---------------------------------------------------------------------------

reset role;
select t.as_user('bogdan@scoala.test');
set role authenticated;
insert into storage.objects (bucket_id, name) values ('signatures', t.uid('bogdan@scoala.test') || '/s.png');

select t.refused(format($q$select public.borrow_items('[{"unit_id": %s, "condition_out": "bună"}, {"unit_id": %s, "condition_out": "bună"}]', '%s/s.png')$q$,
                        t.unit('SONCAM3'), t.unit('SONCAM1'), t.uid('bogdan@scoala.test')),
                 'Nu mai sunt disponibile: SONCAM1.%', 'a unit already out cannot be borrowed again');
select t.ok(t.status('SONCAM3') = 'disponibil', 'a refused borrowing changes nothing (SONCAM3 still free)');
select t.ok((select count(*) = 0 from public.borrowings), 'Bogdan cannot see Ana''s borrowings');

reset role;
select min(id) as ana_item_1, max(id) as ana_item_2 from public.borrowing_items where borrowing_id = :ana_borrowing \gset
set role authenticated;

select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]', '%s/s.png')$q$,
                        :ana_item_1, t.uid('bogdan@scoala.test')),
                 'Nu puteți returna%', 'Bogdan cannot return Ana''s item');

-- ---------------------------------------------------------------------------
-- Returnare
-- ---------------------------------------------------------------------------

reset role;
select t.as_user('ana@scoala.test');
set role authenticated;

select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "", "damaged": false}]', '%s/retur-1.png')$q$,
                        :ana_item_1, t.uid('ana@scoala.test')),
                 'Completați starea la returnare%', 'condition on return is required');

select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]')$q$, :ana_item_1),
                 'Semnătura lipsește%', 'a teacher must sign when returning');
select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]', '%s/retur-1.png')$q$,
                        :ana_item_1, t.uid('ana@scoala.test')),
                 'Semnătura lipsește%', 'the return signature must have been uploaded');
select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]', '%s/s.png')$q$,
                        :ana_item_1, t.uid('bogdan@scoala.test')),
                 'Semnătura lipsește%', 'someone else''s signature does not count');

insert into storage.objects (bucket_id, name) values ('damage-photos', t.uid('ana@scoala.test') || '/ecran.jpg');
insert into storage.objects (bucket_id, name) values ('signatures', t.uid('ana@scoala.test') || '/retur-1.png');

select t.ok(
  public.return_items(format(
    '[{"borrowing_item_id": %s, "condition_in": "bună", "damaged": false},
      {"borrowing_item_id": %s, "condition_in": "ecran crăpat", "damaged": true,
       "return_notes": "a căzut de pe trepied", "damage_photo_path": "%s/ecran.jpg"}]',
    :ana_item_1, :ana_item_2, t.uid('ana@scoala.test'))::jsonb,
    t.uid('ana@scoala.test') || '/retur-1.png') = 2,
  'Ana returns both items in one go, with one signature');
select t.ok((select count(*) = 2 from public.borrowing_items
             where id in (:ana_item_1, :ana_item_2) and return_signature_path = t.uid('ana@scoala.test') || '/retur-1.png'),
            'the return signature is recorded on every item returned together');

select t.ok(t.status('SONCAM1') = 'disponibil', 'undamaged unit is available again');
select t.ok(t.status('SONCAM2') = 'in_service', 'damaged unit goes to în service');
select t.ok((select current_condition = 'ecran crăpat' from public.units where inventory_code = 'SONCAM2'),
            'condition on return becomes the unit''s current condition');
select t.ok((select returned_by = auth.uid() and damaged and damage_photo_path is not null
             from public.borrowing_items where id = :ana_item_2),
            'return recorded with who returned it, damage flag and photo');
select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]', '%s/retur-1.png')$q$,
                        :ana_item_1, t.uid('ana@scoala.test')),
                 'Nu puteți returna%', 'an item cannot be returned twice');

-- ---------------------------------------------------------------------------
-- Deactivated account
-- ---------------------------------------------------------------------------

reset role;
select t.as_user('fost@scoala.test');
set role authenticated;
select t.refused($q$select public.borrow_items('[{"unit_id": 1, "condition_out": "bună"}]', 'x')$q$,
                 'Contul nu este activ%', 'a deactivated teacher cannot borrow');
select t.ok((select count(*) = 0 from public.units), 'a deactivated teacher sees no catalog');

-- ---------------------------------------------------------------------------
-- Admin
-- ---------------------------------------------------------------------------

-- Bogdan borrows SONCAM3; the admin returns it on his behalf.
reset role;
select t.as_user('bogdan@scoala.test');
set role authenticated;
select public.borrow_items(format('[{"unit_id": %s, "condition_out": "bună"}]', t.unit('SONCAM3'))::jsonb,
                           t.uid('bogdan@scoala.test') || '/s.png') as bogdan_borrowing \gset

reset role;
select t.as_user('andrei@scoala.test');
set role authenticated;

select t.ok((select count(*) = 2 from public.borrowings), 'admin sees every borrowing');
select t.ok((select count(*) = 4 from public.profiles), 'admin sees every profile');
select t.ok((select count(*) = 3 from storage.objects where bucket_id = 'signatures'), 'admin can open signatures (2 borrowings, 1 return)');
select t.ok((select count(*) = 1 from storage.objects where bucket_id = 'damage-photos'), 'admin can open damage photos');

select t.refused(format($q$update public.units set status = 'disponibil' where id = %s$q$, t.unit('SONCAM3')),
                 'Unitatea SONCAM3 este împrumutată%', 'a unit that is out cannot be made available by hand');
select t.refused(format($q$update public.units set status = 'imprumutat' where id = %s$q$, t.unit('SONCAM1')),
                 '%fără o fișă de împrumut%', 'a unit cannot be marked împrumutat without a borrowing');

select public.return_items(format('[{"borrowing_item_id": %s, "condition_in": "bună"}]',
       (select id from public.borrowing_items where borrowing_id = :bogdan_borrowing))::jsonb);
select t.ok((select returned_by = auth.uid() and return_signature_path is null
             from public.borrowing_items where borrowing_id = :bogdan_borrowing),
            'admin return on a teacher''s behalf is recorded as returned by the admin, unsigned');
select t.ok(t.status('SONCAM3') = 'disponibil', 'SONCAM3 available after the admin return');

update public.units set status = 'disponibil' where inventory_code = 'SONCAM2';
select t.ok(t.status('SONCAM2') = 'disponibil', 'admin brings a unit back from service');

select t.refused(format($q$delete from public.units where id = %s$q$, t.unit('SONCAM1')),
                 '%foreign key%', 'a unit with history cannot be deleted');
update public.models set retired = true where code_prefix = 'GODLUM';
select t.ok((select count(*) = 0 from public.model_availability where model_name = 'Godox SL60W'),
            'a retired model disappears from the dropdowns');
insert into public.units (model_id, inventory_code)
  values ((select id from public.models where code_prefix = 'SONCAM'), 'SONCAM4');
select t.ok(t.status('SONCAM4') = 'disponibil', 'admin adds a unit');

select t.refused($q$update public.profiles set email = 'x@y.z' where email = 'ana@scoala.test'$q$,
                 '%permission denied%', 'even the admin cannot rewrite a login email from the app');

reset role;
select t.as_user('ana@scoala.test');
set role authenticated;
select t.refused(format($q$select public.borrow_items('[{"unit_id": %s, "condition_out": "bună"}]', '%s/semnatura-1.png')$q$,
                        t.unit('GODLUM1'), t.uid('ana@scoala.test')),
                 'Nu mai sunt disponibile: GODLUM1%', 'a retired model cannot be borrowed');

reset role;
\echo 'All borrow/return checks passed.'
