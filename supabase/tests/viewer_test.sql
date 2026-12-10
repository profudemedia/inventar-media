-- Checks for the view-only "observator" role.
-- Run by run.sh after the other tests (reuses their users, data and helpers).

\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
\o /dev/null

insert into auth.users (email, raw_user_meta_data) values ('dana@scoala.test', '{"full_name": "Dana Observator"}');
update public.profiles set role = 'observator' where email = 'dana@scoala.test';
-- The observator's own signature, to borrow like a teacher.
insert into storage.objects (bucket_id, name) values ('signatures', t.uid('dana@scoala.test') || '/l.png');

select t.as_user('dana@scoala.test');
set role authenticated;

select t.ok((select count(*) > 1 from public.borrowings), 'observator sees every borrowing');
select t.ok((select count(*) = (select count(*) from public.borrowing_items) and count(*) > 2 from public.borrowing_items),
            'observator sees every borrowed item');
select t.ok((select count(*) >= 5 from public.profiles), 'observator sees every name (for Istoric)');
select t.ok((select count(*) >= 3 from storage.objects where bucket_id = 'signatures'), 'observator can open signatures');
select t.ok((select count(*) >= 1 from storage.objects where bucket_id = 'damage-photos'), 'observator can open damage photos');
select t.ok(not public.is_admin(), 'observator is not admin');

-- Cannot change anything.
update public.units set status = 'retras' where inventory_code = 'RODAUD1';
select t.ok(t.status('RODAUD1') = 'disponibil', 'observator cannot change a unit');
select t.refused($q$insert into public.categories (name) values ('X')$q$, '%row-level security%', 'observator cannot add a category');
update public.profiles set role = 'admin' where id = auth.uid();
select t.ok((select role = 'observator' from public.profiles where id = auth.uid()), 'observator cannot make herself admin');
update public.profiles set active = false where email = 'ana@scoala.test';
select t.ok((select active from public.profiles where email = 'ana@scoala.test'), 'observator cannot deactivate others');
select t.refused($q$select public.import_units('[{"categorie":"X","model":"Y","cod_inventar":"Z1"}]')$q$,
                 'Doar administratorul%', 'observator cannot import');

-- Cannot return someone else's item, even unsigned like the admin may.
reset role;
select t.as_user('bogdan@scoala.test');
set role authenticated;
select public.borrow_items(format('[{"unit_id": %s, "condition_out": "bună"}]', t.unit('RODAUD1'))::jsonb,
                           t.uid('bogdan@scoala.test') || '/s.png') as b_borrowing \gset
reset role;
select id as b_item from public.borrowing_items where borrowing_id = :b_borrowing \gset
select t.as_user('dana@scoala.test');
set role authenticated;
select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]')$q$, :b_item),
                 'Semnătura lipsește%', 'observator must sign, like a teacher');
select t.refused(format($q$select public.return_items('[{"borrowing_item_id": %s, "condition_in": "bună"}]', '%s/l.png')$q$,
                        :b_item, t.uid('dana@scoala.test')),
                 'Nu puteți returna: RODAUD1.', 'observator cannot return someone else''s item');

-- Borrows like a teacher.
select t.ok(public.borrow_items(format('[{"unit_id": %s, "condition_out": "bună"}]', t.unit('RODAUD2'))::jsonb,
                                t.uid('dana@scoala.test') || '/l.png') > 0,
            'observator borrows like a teacher');

-- A deactivated observator sees nothing.
reset role;
update public.profiles set active = false where email = 'dana@scoala.test';
select t.as_user('dana@scoala.test');
set role authenticated;
select t.ok((select count(*) = 0 from public.borrowings), 'a deactivated observator sees no history');
reset role;
\echo 'All observator checks passed.'
