#!/usr/bin/env bash
# Builds a throwaway database from scratch and runs every check against it:
#   Supabase stand-in -> migrations (in order) -> sample seed -> tests.
#
# Needs a Postgres 15+ server you can connect to as a superuser. Point at it
# with the usual PG* variables, for example:
#   PGHOST=localhost PGPORT=5432 PGUSER=postgres supabase/tests/run.sh
# The database named in TEST_DB (default inventar_test) is dropped and recreated.
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${TEST_DB:-inventar_test}"

dropdb --if-exists "$DB"
createdb "$DB"
PSQL=(psql -X -v ON_ERROR_STOP=1 -d "$DB")

"${PSQL[@]}" -q -f tests/supabase_stub.sql
for f in migrations/*.sql; do
  echo "applying $f"
  "${PSQL[@]}" -q -f "$f"
done
"${PSQL[@]}" -q -f seed.sql

for test in tests/borrow_return_test.sql tests/import_test.sql tests/viewer_test.sql; do
  "${PSQL[@]}" -f "$test" 2>&1 | sed 's/^psql:[^ ]* NOTICE:  /  /'
  test "${PIPESTATUS[0]}" -eq 0
done
tests/concurrency_test.sh "${PSQL[@]}"
echo "All tests passed."
