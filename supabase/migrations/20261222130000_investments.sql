-- The Investments page: holdings typed in by hand, target shares, and Trading 212 orders for taxes.
--
--   dim_holdings              -- a holding at any broker, typed in by hand
--   fct_holding_purchases     -- when and for how much it was bought
--   fct_holding_prices        -- the price the user entered, by day (the last one is "price today")
--   dim_holding_settings      -- target share and "moves like" index, for typed-in and T212 holdings
--   fct_t212_orders           -- filled T212 orders, from the API or from uploaded CSV exports
--   fct_t212_connection.orders_cursor / orders_backfilled_at / orders_error
--                             -- progress of reading the order history (paged and rate limited)
--
-- Everything is additive; code from before this migration ignores it.
--
-- Rollback (as a new forward migration):
--     DROP TABLE "public"."fct_t212_orders", "public"."dim_holding_settings",
--         "public"."fct_holding_prices", "public"."fct_holding_purchases", "public"."dim_holdings";
--     ALTER TABLE "public"."fct_t212_connection" DROP COLUMN "orders_cursor",
--         DROP COLUMN "orders_backfilled_at", DROP COLUMN "orders_error";


CREATE TABLE "public"."dim_holdings" (
    "holding_id_pk"  "uuid" NOT NULL DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "user_id_fk"     "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "holding_name"   "text" NOT NULL CHECK (char_length("holding_name") BETWEEN 1 AND 120),
    "ticker"         "text" CHECK (char_length("ticker") BETWEEN 1 AND 20),
    "currency"       "text" NOT NULL,
    "created_at"     timestamp with time zone NOT NULL DEFAULT "now"()
);

COMMENT ON TABLE "public"."dim_holdings" IS
    'A holding the user typed in (any broker). currency is the one its prices are entered in. Pieces and cost come from fct_holding_purchases, value from the newest fct_holding_prices row.';

CREATE INDEX "ix_holdings_user" ON "public"."dim_holdings" ("user_id_fk");


CREATE TABLE "public"."fct_holding_purchases" (
    "purchase_id_pk"  "uuid" NOT NULL DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "holding_id_fk"   "uuid" NOT NULL REFERENCES "public"."dim_holdings"("holding_id_pk") ON DELETE CASCADE,
    "user_id_fk"      "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "quantity"        numeric NOT NULL CHECK ("quantity" > 0),
    "price"           numeric NOT NULL CHECK ("price" >= 0),
    "bought_on"       "date" NOT NULL,
    "created_at"      timestamp with time zone NOT NULL DEFAULT "now"()
);

COMMENT ON COLUMN "public"."fct_holding_purchases"."price" IS 'Price paid for one piece, in dim_holdings.currency.';

CREATE INDEX "ix_holding_purchases_holding" ON "public"."fct_holding_purchases" ("holding_id_fk", "bought_on");
CREATE INDEX "ix_holding_purchases_user" ON "public"."fct_holding_purchases" ("user_id_fk");


CREATE TABLE "public"."fct_holding_prices" (
    "holding_id_fk"  "uuid" NOT NULL REFERENCES "public"."dim_holdings"("holding_id_pk") ON DELETE CASCADE,
    "price_date"     "date" NOT NULL,
    "user_id_fk"     "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "price"          numeric NOT NULL CHECK ("price" >= 0),
    PRIMARY KEY ("holding_id_fk", "price_date")
);

COMMENT ON TABLE "public"."fct_holding_prices" IS
    'Price of one piece as entered by the user on that day. Between two entries the older one applies, which gives typed-in holdings a value history from the day they were added.';

CREATE INDEX "ix_holding_prices_user" ON "public"."fct_holding_prices" ("user_id_fk");


CREATE TABLE "public"."dim_holding_settings" (
    "user_id_fk"   "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "holding_key"  "text" NOT NULL CHECK (char_length("holding_key") BETWEEN 1 AND 100),
    "target_pct"   numeric CHECK ("target_pct" BETWEEN 0 AND 100),
    "moves_like"   "text" CHECK (char_length("moves_like") BETWEEN 1 AND 40),
    "updated_at"   timestamp with time zone NOT NULL DEFAULT "now"(),
    PRIMARY KEY ("user_id_fk", "holding_key")
);

COMMENT ON TABLE "public"."dim_holding_settings" IS
    'Per-holding settings. holding_key is "t212:<ticker>" or "manual:<holding_id_pk>". moves_like is a benchmark key (helper/market_data.BENCHMARKS); null = the app''s guess.';


CREATE TABLE "public"."fct_t212_orders" (
    "order_id_pk"     "uuid" NOT NULL DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "user_id_fk"      "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "isin"            "text" NOT NULL,
    "ticker"          "text" NOT NULL,
    "instrument_name" "text",
    "side"            "text" NOT NULL CHECK ("side" IN ('buy', 'sell', 'split_out', 'split_in')),
    "quantity"        numeric NOT NULL CHECK ("quantity" > 0),
    "price"           numeric NOT NULL,
    "price_currency"  "text" NOT NULL,
    "total"           numeric NOT NULL,
    "currency"        "text" NOT NULL,
    "filled_at"       timestamp with time zone NOT NULL,
    "source"          "text" NOT NULL CHECK ("source" IN ('api', 'csv')),
    "t212_reference"  "text",
    "created_at"      timestamp with time zone NOT NULL DEFAULT "now"(),
    CONSTRAINT "fct_t212_orders_unique" UNIQUE ("user_id_fk", "isin", "side", "filled_at", "quantity")
);

COMMENT ON TABLE "public"."fct_t212_orders" IS
    'Filled Trading 212 orders, one row per fill. The API and the CSV export number orders differently, so a fill is recognised by what it was: filled_at is stored to the second and quantity is positive for both sides. Kept on disconnect unless the history is deleted too.';
COMMENT ON COLUMN "public"."fct_t212_orders"."side" IS
    'A share split is stored as split_out (the old pieces) and split_in (the new ones), so that it counts neither as a sale nor as a purchase.';
COMMENT ON COLUMN "public"."fct_t212_orders"."total" IS
    'Money paid or received in the account currency ("currency"), fees included, always positive.';

ALTER TABLE "public"."fct_t212_connection"
    ADD COLUMN "orders_cursor" "text",
    ADD COLUMN "orders_backfilled_at" timestamp with time zone,
    ADD COLUMN "orders_error" "text";

COMMENT ON COLUMN "public"."fct_t212_connection"."orders_cursor" IS
    'Path of the next page of the order history for an unfinished backfill.';
COMMENT ON COLUMN "public"."fct_t212_connection"."orders_backfilled_at" IS
    'When the whole order history was first read. Null = not finished, or the key may not read orders.';
COMMENT ON COLUMN "public"."fct_t212_connection"."orders_error" IS
    '"no_permission" when the key lacks "History - Orders"; the tax page then asks for a new key or CSV files.';


-- ================================================================================================
--                                   Access
-- ================================================================================================

ALTER TABLE "public"."dim_holdings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fct_holding_purchases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fct_holding_prices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."dim_holding_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fct_t212_orders" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Own holdings" ON "public"."dim_holdings" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK ("user_id_fk" = (SELECT "auth"."uid"()));

CREATE POLICY "Own holding settings" ON "public"."dim_holding_settings" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK ("user_id_fk" = (SELECT "auth"."uid"()));

CREATE POLICY "Own t212 orders" ON "public"."fct_t212_orders" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK ("user_id_fk" = (SELECT "auth"."uid"()));

-- The holding must be the user's own as well (FK checks bypass RLS).
CREATE POLICY "Own holding purchases" ON "public"."fct_holding_purchases" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK (
        "user_id_fk" = (SELECT "auth"."uid"())
        AND EXISTS (SELECT 1 FROM "public"."dim_holdings" h
                    WHERE h."holding_id_pk" = "holding_id_fk" AND h."user_id_fk" = (SELECT "auth"."uid"()))
    );

CREATE POLICY "Own holding prices" ON "public"."fct_holding_prices" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK (
        "user_id_fk" = (SELECT "auth"."uid"())
        AND EXISTS (SELECT 1 FROM "public"."dim_holdings" h
                    WHERE h."holding_id_pk" = "holding_id_fk" AND h."user_id_fk" = (SELECT "auth"."uid"()))
    );

-- Supabase grants anon and authenticated everything on new tables by default.
REVOKE ALL ON TABLE "public"."dim_holdings", "public"."fct_holding_purchases", "public"."fct_holding_prices",
    "public"."dim_holding_settings", "public"."fct_t212_orders" FROM "anon", "authenticated";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dim_holdings", "public"."fct_holding_purchases",
    "public"."fct_holding_prices", "public"."dim_holding_settings", "public"."fct_t212_orders" TO "authenticated";
GRANT ALL ON TABLE "public"."dim_holdings", "public"."fct_holding_purchases", "public"."fct_holding_prices",
    "public"."dim_holding_settings", "public"."fct_t212_orders" TO "service_role";
