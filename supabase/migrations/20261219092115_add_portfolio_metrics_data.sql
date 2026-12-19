-- Portfolio metrics: the data the Trading 212 metrics need beyond what the sync stored so far.
--
--   fct_t212_positions.total_cost / fx_impact / isin / opened_at
--       From T212's GET /equity/positions (walletImpact), which replaces the legacy
--       /equity/portfolio. total_cost and fx_impact are in the account currency (`currency`),
--       already computed by T212 from the whole position history, so nothing needs backfilling:
--       the first sync after deploy fills them. Null until then, and null whenever the sync had
--       to fall back to the legacy endpoint.
--
--   dim_exchange_rates_history
--       One ECB reference rate per working day and currency, stored against EUR
--       ("1 EUR = per_eur units"). Any cross rate is per_eur[to] / per_eur[from], so 7 currencies
--       need 7 rows a day instead of 42. Filled by POST /market-data/refresh (Pi job `market`),
--       which starts from the newest stored date, so the first run is the backfill and a missed
--       day heals itself. dim_exchange_rates stays the latest-rate table the rest of the app reads.
--
--   dim_benchmark_prices
--       Daily dividend-adjusted closes of the benchmark ETFs (Twelve Data, adjust=all), filled by
--       the same job. Shared market data: one row per symbol and day for everyone.
--
-- Both dim_ tables are read by any signed-in user and written only by the service role.
--
-- Rollback (as a new forward migration):
--     ALTER TABLE "public"."fct_t212_positions"
--         DROP COLUMN "total_cost", DROP COLUMN "fx_impact", DROP COLUMN "isin", DROP COLUMN "opened_at";
--     DROP TABLE "public"."dim_exchange_rates_history";
--     DROP TABLE "public"."dim_benchmark_prices";
-- Everything here is additive and nullable; code from before this migration ignores it.


ALTER TABLE "public"."fct_t212_positions"
    ADD COLUMN "total_cost" numeric,
    ADD COLUMN "fx_impact" numeric,
    ADD COLUMN "isin" "text",
    ADD COLUMN "opened_at" timestamp with time zone;

COMMENT ON COLUMN "public"."fct_t212_positions"."total_cost" IS
    'walletImpact.totalCost from GET /equity/positions: what the position cost, in the account currency ("currency"). Null = not synced from that endpoint yet.';
COMMENT ON COLUMN "public"."fct_t212_positions"."fx_impact" IS
    'walletImpact.fxImpact: the part of unrealised_pnl that comes from the instrument currency moving against the account currency, in the account currency. Null when T212 gives none (same currency) or not synced yet.';
COMMENT ON COLUMN "public"."fct_t212_positions"."isin" IS 'Instrument ISIN from GET /equity/positions.';
COMMENT ON COLUMN "public"."fct_t212_positions"."opened_at" IS 'createdAt from GET /equity/positions: when the position was opened.';


CREATE TABLE "public"."dim_exchange_rates_history" (
    "rate_date"   date NOT NULL,
    "currency"    "text" NOT NULL,
    "per_eur"     numeric NOT NULL,
    "created_at"  timestamp with time zone DEFAULT "now"() NOT NULL,
    PRIMARY KEY ("rate_date", "currency")
);

ALTER TABLE "public"."dim_exchange_rates_history" OWNER TO "postgres";

COMMENT ON TABLE "public"."dim_exchange_rates_history" IS
    'ECB reference rates per working day (via Frankfurter), as units of currency per 1 EUR. No rows for weekends or ECB holidays: look up the latest date on or before the one you need.';

CREATE INDEX "dim_exchange_rates_history_currency_date_idx"
    ON "public"."dim_exchange_rates_history" ("currency", "rate_date");

ALTER TABLE "public"."dim_exchange_rates_history" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "exchange_rates_history_read" ON "public"."dim_exchange_rates_history"
    FOR SELECT TO "authenticated" USING (true);

-- Supabase grants anon and authenticated everything on new tables by default: read only.
REVOKE ALL ON TABLE "public"."dim_exchange_rates_history" FROM "anon", "authenticated";
GRANT SELECT ON TABLE "public"."dim_exchange_rates_history" TO "authenticated";
GRANT ALL ON TABLE "public"."dim_exchange_rates_history" TO "service_role";


CREATE TABLE "public"."dim_benchmark_prices" (
    "symbol"      "text" NOT NULL,
    "price_date"  date NOT NULL,
    "close"       numeric NOT NULL,
    "currency"    "text" NOT NULL,
    "created_at"  timestamp with time zone DEFAULT "now"() NOT NULL,
    PRIMARY KEY ("symbol", "price_date")
);

ALTER TABLE "public"."dim_benchmark_prices" OWNER TO "postgres";

COMMENT ON TABLE "public"."dim_benchmark_prices" IS
    'Daily closes of benchmark ETFs, adjusted for splits and dividends (Twelve Data adjust=all), so the series is a total return. Re-fetched for the last few days on every run, because the newest bar can be an unfinished trading day.';

ALTER TABLE "public"."dim_benchmark_prices" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "benchmark_prices_read" ON "public"."dim_benchmark_prices"
    FOR SELECT TO "authenticated" USING (true);

-- Supabase grants anon and authenticated everything on new tables by default: read only.
REVOKE ALL ON TABLE "public"."dim_benchmark_prices" FROM "anon", "authenticated";
GRANT SELECT ON TABLE "public"."dim_benchmark_prices" TO "authenticated";
GRANT ALL ON TABLE "public"."dim_benchmark_prices" TO "service_role";
