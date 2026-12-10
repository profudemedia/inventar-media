-- Inventar Media: a view-only role, "observator".
-- Kept in its own migration: Postgres does not allow a new enum value to be
-- used in the same transaction that adds it.
alter type public.user_role add value if not exists 'observator';
