-- Fixes the Supabase security advisor findings "RLS Disabled in Public" (and two related warnings).
--
-- 1. Drop the leftover test tables. Neither is used by the app:
--      - public.test            5 dummy rows from the original setup (in the baseline).
--      - public.migration_test  1 row, created by the 20260701 migrations to check the `db push` workflow.
--    Both were readable AND writable by anyone holding the anon key.
--
-- 2. Lock down public.dim_categories, the global category template that seed_default_categories()
--    copies into dim_categories_users on signup. Until now RLS was off and anon/authenticated had
--    GRANT ALL, so anyone with the anon key could edit or delete the defaults every new user gets.
--    New shape matches dim_features / dim_exchange_rates: signed-in users can read it, writes are
--    migration-only. statement_import.py reads it with the user's token (Starting Balance template),
--    so authenticated SELECT is kept. The seed trigger is SECURITY DEFINER, so RLS doesn't affect it.
--
-- 3. The two seed functions are trigger functions, so they can't really be called over
--    /rest/v1/rpc, but there is no reason to expose them either; also pin the search_path of
--    seed_default_categories() like seed_user_features() already does.

DROP TABLE IF EXISTS "public"."test";
DROP TABLE IF EXISTS "public"."migration_test";

ALTER TABLE "public"."dim_categories" ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE "public"."dim_categories" FROM "anon";
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE "public"."dim_categories" FROM "authenticated";

CREATE POLICY "Select default categories" ON "public"."dim_categories"
    FOR SELECT TO "authenticated" USING (true);

ALTER FUNCTION "public"."seed_default_categories"() SET search_path = public, pg_temp;

REVOKE EXECUTE ON FUNCTION "public"."seed_default_categories"() FROM PUBLIC, "anon", "authenticated";
REVOKE EXECUTE ON FUNCTION "public"."seed_user_features"() FROM PUBLIC, "anon", "authenticated";
