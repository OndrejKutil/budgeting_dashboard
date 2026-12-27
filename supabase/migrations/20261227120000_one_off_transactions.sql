-- One-off transactions.
--
--   fct_transactions.is_one_off   -- the user marked it as a one-off: kept in every record and total,
--                                    left out of averages, rates and comparisons
--
-- Additive: code from before this migration keeps working, and nothing is marked to begin with.
-- Adding a column with a constant default does not rewrite the table.
--
-- Run it BEFORE deploying the code that goes with it, which reads the column.
--
-- Rollback (as a new forward migration, after deploying code that no longer reads the column):
--     ALTER TABLE "public"."fct_transactions" DROP COLUMN "is_one_off";

ALTER TABLE "public"."fct_transactions"
    ADD COLUMN "is_one_off" boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN "public"."fct_transactions"."is_one_off" IS
    'Marked by the user as unusual (a savings payout, a laptop). Still counts in totals and balances; averages, rates and comparisons leave it out.';

-- Few rows are ever marked, and they are listed newest first.
CREATE INDEX "ix_transactions_one_off"
    ON "public"."fct_transactions" ("user_id_fk", "date" DESC) WHERE "is_one_off";
