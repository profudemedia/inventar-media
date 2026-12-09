#!/usr/bin/env bash
# Two teachers press "confirm" for the same unit at the same moment.
# Exactly one borrowing must succeed. Called by run.sh after the main tests.
set -euo pipefail
PSQL=("$@")

prepare() {
  "${PSQL[@]}" -qAt <<'SQL'
insert into auth.users (email, raw_user_meta_data) values
  ('c1@scoala.test', '{"full_name": "Profesor Unu"}'),
  ('c2@scoala.test', '{"full_name": "Profesor Doi"}');
insert into storage.objects (bucket_id, name, owner)
select 'signatures', id || '/s.png', id from auth.users where email in ('c1@scoala.test', 'c2@scoala.test');
SQL
}

# Each session locks the unit, then holds its transaction open for 2 seconds
# before committing, so the other one has to wait on it.
attempt() {
  "${PSQL[@]}" -qAt -v ON_ERROR_STOP=1 <<SQL 2>&1
begin;
select t.as_user('$1');
set local role authenticated;
select public.borrow_items(
  format('[{"unit_id": %s, "condition_out": "bună"}]', t.unit('MANTRE1'))::jsonb,
  t.uid('$1') || '/s.png');
select pg_sleep(2);
commit;
SQL
}

prepare
out=$(mktemp -d)
attempt c1@scoala.test > $out/c1.out & p1=$!
attempt c2@scoala.test > $out/c2.out & p2=$!
wait $p1 || true
wait $p2 || true

ok=$(grep -l '^[0-9]\+$' $out/c1.out $out/c2.out | wc -l)
refused=$(grep -l 'Nu mai sunt disponibile: MANTRE1' $out/c1.out $out/c2.out | wc -l)
open=$("${PSQL[@]}" -qAt -c "select count(*) from public.borrowing_items bi join public.units u on u.id = bi.unit_id where u.inventory_code = 'MANTRE1' and bi.returned_at is null")
rm -rf "$out"

if [[ "$ok" == 1 && "$refused" == 1 && "$open" == 1 ]]; then
  echo "ok: two simultaneous borrowings of MANTRE1 -> one succeeds, one is refused"
else
  echo "FAILED: concurrent borrowing (succeeded=$ok refused=$refused open=$open)" >&2
  exit 1
fi
