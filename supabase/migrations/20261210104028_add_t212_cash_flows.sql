-- Trading212: money moved in and out of the account, to show how much of the portfolio value is
-- deposits and how much it made on top (docs/specs/ui-polish.md §3.7).
--
-- Source is T212's own transaction list (GET /equity/history/transactions), never the budget
-- ledger: a transfer recorded in the budget is not guaranteed to match one in T212.
--
--   fct_t212_cash_flows                    -- every item of that list, keyed by T212's reference.
--                                            Every type is stored (DEPOSIT, WITHDRAW, FEE, TRANSFER,
--                                            anything new) so the incremental sync can stop at the
--                                            first reference it already has; the read path picks the
--                                            types that count as deposits.
--   fct_t212_connection.cash_flows_cursor  -- where an unfinished backfill resumes. The list is
--                                            paged and rate limited (~6 requests a minute), so a
--                                            long history is read over several syncs.
--   fct_t212_connection.cash_flows_backfilled_at
--                                          -- set once the whole list has been read. Until then the
--                                            UI hides the deposits line rather than showing a partial
--                                            (too low) figure.
--   fct_t212_value_history.realized_pnl    -- investments.realizedProfitLoss from the account summary,
--                                            stored from now on as a cross-check for the total gain.
--
-- Rollback (as a new forward migration):
--     DROP TABLE "public"."fct_t212_cash_flows";
--     ALTER TABLE "public"."fct_t212_connection"
--         DROP COLUMN "cash_flows_cursor", DROP COLUMN "cash_flows_backfilled_at";
--     ALTER TABLE "public"."fct_t212_value_history" DROP COLUMN "realized_pnl";
-- Everything here is additive; the existing sync ignores the new columns.


CREATE TABLE "public"."fct_t212_cash_flows" (
    "id_pk"            "uuid" DEFAULT "gen_random_uuid"() NOT NULL PRIMARY KEY,
    "user_id_fk"       "uuid" DEFAULT "auth"."uid"() NOT NULL
                           REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "t212_reference"   "text" NOT NULL,
    "type"             "text" NOT NULL,
    "amount"           numeric NOT NULL,
    "currency"         "text" NOT NULL,
    "occurred_at"      timestamp with time zone NOT NULL,
    "created_at"       timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "fct_t212_cash_flows_unique" UNIQUE ("user_id_fk", "t212_reference")
);

ALTER TABLE "public"."fct_t212_cash_flows" OWNER TO "postgres";

COMMENT ON TABLE "public"."fct_t212_cash_flows" IS
    'Items of the Trading212 transaction list (deposits, withdrawals, fees, transfers), one row per T212 reference. Backfilled in full on the first syncs after connecting, then extended incrementally. Deleted with the value history on disconnect when delete_history=true.';
COMMENT ON COLUMN "public"."fct_t212_cash_flows"."amount" IS
    'Amount exactly as T212 returned it, sign included. The read path decides the direction from type (helper/trading212_cash_flows.net_amount), so a change in T212''s sign convention does not need a data fix.';
COMMENT ON COLUMN "public"."fct_t212_cash_flows"."currency" IS
    'T212 account currency at sync time. Converted to the base currency at read time, like fct_t212_value_history.';

CREATE INDEX "fct_t212_cash_flows_user_id_occurred_idx"
    ON "public"."fct_t212_cash_flows" ("user_id_fk", "occurred_at");

ALTER TABLE "public"."fct_t212_cash_flows" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Select own t212 cash flows" ON "public"."fct_t212_cash_flows"
    FOR SELECT USING (("user_id_fk" = ( SELECT "auth"."uid"() AS "uid")));

CREATE POLICY "Insert own t212 cash flows" ON "public"."fct_t212_cash_flows"
    FOR INSERT WITH CHECK (("user_id_fk" = ( SELECT "auth"."uid"() AS "uid")));

-- The sync upserts on (user_id_fk, t212_reference), which needs UPDATE as well as INSERT.
CREATE POLICY "Update own t212 cash flows" ON "public"."fct_t212_cash_flows"
    FOR UPDATE USING (("user_id_fk" = ( SELECT "auth"."uid"() AS "uid")))
    WITH CHECK (("user_id_fk" = ( SELECT "auth"."uid"() AS "uid")));

CREATE POLICY "Delete own t212 cash flows" ON "public"."fct_t212_cash_flows"
    FOR DELETE USING (("user_id_fk" = ( SELECT "auth"."uid"() AS "uid")));


ALTER TABLE "public"."fct_t212_connection"
    ADD COLUMN "cash_flows_cursor" "text",
    ADD COLUMN "cash_flows_backfilled_at" timestamp with time zone;

COMMENT ON COLUMN "public"."fct_t212_connection"."cash_flows_cursor" IS
    'Path of the next page of the T212 transaction list for an unfinished backfill. Null before the first page and once the backfill is done.';
COMMENT ON COLUMN "public"."fct_t212_connection"."cash_flows_backfilled_at" IS
    'When the whole T212 transaction list was first read. Null = backfill not finished; the deposits line stays hidden.';


ALTER TABLE "public"."fct_t212_value_history"
    ADD COLUMN "realized_pnl" numeric;

COMMENT ON COLUMN "public"."fct_t212_value_history"."realized_pnl" IS
    'investments.realizedProfitLoss from the account summary, in currency. Null for snapshots taken before it was stored.';
