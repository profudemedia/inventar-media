-- Checks for the CSV import function and optional model prefixes.
-- Run by run.sh after borrow_return_test.sql (reuses its users and helpers).

\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
\o /dev/null

-- A teacher cannot import.
select t.as_user('ana@scoala.test');
set role authenticated;
select t.refused($q$select public.import_units('[{"categorie":"X","model":"Y","cod_inventar":"Z1"}]')$q$,
                 'Doar administratorul%', 'a teacher cannot import');
reset role;

select t.as_user('andrei@scoala.test');
set role authenticated;

select t.ok(public.import_units($j$[
  {"rand": 2, "categorie": "Drone", "model": "DJI Mini 4", "cod_inventar": "djidro1", "serie": "SN1", "stare": ""},
  {"rand": 3, "categorie": "drone", "model": "dji mini 4", "cod_inventar": "DJIDRO2"},
  {"rand": 4, "categorie": "Camere video", "model": "Sony FX30", "cod_inventar": "SONCAM9", "stare": "nouă"},
  {"rand": 5, "categorie": "Drone", "model": "Telecomandă", "cod_inventar": "MF 123/2020"}
]$j$) = '{"categories": 1, "models": 2, "units": 4}'::jsonb,
  'import creates 1 category, 2 models, 4 units; names match ignoring case');

select t.ok((select code_prefix = 'DJIDRO' from public.models where name = 'DJI Mini 4'),
            'a new model takes its prefix from its first code');
select t.ok((select code_prefix is null from public.models where name = 'Telecomandă'),
            'a code that is not PREFIX+number leaves the model without a prefix');
select t.ok((select inventory_code = 'MF123/2020' from public.units where serial_number is null and model_id = (select id from public.models where name = 'Telecomandă')),
            'codes are upper-cased and spaces removed');
select t.ok((select current_condition = 'bună' and serial_number = 'SN1' from public.units where inventory_code = 'DJIDRO1'),
            'an empty condition defaults to bună; serial number kept');
select t.ok((select m.name = 'Sony FX30' from public.units u join public.models m on m.id = u.model_id where u.inventory_code = 'SONCAM9'),
            'a unit for an existing model joins that model');

select t.refused($q$select public.import_units('[{"rand": 2, "categorie":"Drone","model":"Altă dronă","cod_inventar":"NOU1"},
                                                  {"rand": 3, "categorie":"Drone","model":"DJI Mini 4","cod_inventar":"DJIDRO1"}]')$q$,
                 'Rândul 3: codul DJIDRO1 există deja.', 'an existing code is refused with its line number');
select t.ok((select count(*) = 0 from public.models where name = 'Altă dronă'),
            'a refused import saves nothing (all or nothing)');
select t.refused($q$select public.import_units('[{"rand": 7, "categorie":"","model":"X","cod_inventar":"X1"}]')$q$,
                 'Rândul 7: lipsește%', 'a row without a category is refused');

-- Admin adds a model without a prefix by hand.
insert into public.models (category_id, name) select id, 'Fără prefix' from public.categories where name = 'Drone';
select t.ok((select code_prefix is null from public.models where name = 'Fără prefix'), 'a model may have no prefix');
select t.refused($q$insert into public.models (category_id, name, code_prefix) select id, 'Dublură', 'DJIDRO' from public.categories where name = 'Drone'$q$,
                 '%duplicate key%', 'a prefix is still unique');

reset role;
\echo 'All import checks passed.'
