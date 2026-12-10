-- Trading212 positions: the instrument's name and short name, for display.
--
-- Why: positions were shown by their raw T212 ticker ("VWCEd_EQ"), which is T212's internal key,
-- not how anyone recognises a holding. The sync already downloads T212's instrument catalogue
-- (GET /equity/metadata/instruments) to resolve instrument_currency; the same response carries
-- `name` ("Vanguard FTSE All-World (Acc)") and `shortName` ("VWCE"), so storing them costs no
-- extra API call.
--
-- Nullable: existing rows have neither until the next sync after this migration (the resolver
-- treats a held ticker without a name as unresolved and pulls the catalogue once, throttled as
-- usual), and a ticker absent from the catalogue stays null. The UI then shows the ticker alone.
--
-- Rollback (as a new forward migration):
--     ALTER TABLE "public"."fct_t212_positions" DROP COLUMN "instrument_name", DROP COLUMN "instrument_short_name";
-- Additive and nullable; this table is a disposable snapshot rebuilt by every successful sync.

ALTER TABLE "public"."fct_t212_positions"
    ADD COLUMN "instrument_name" "text",
    ADD COLUMN "instrument_short_name" "text";

COMMENT ON COLUMN "public"."fct_t212_positions"."instrument_name" IS
    'Instrument name from T212''s catalogue (e.g. "Vanguard FTSE All-World (Acc)"). Null = not resolved yet.';
COMMENT ON COLUMN "public"."fct_t212_positions"."instrument_short_name" IS
    'T212''s shortName for the instrument (e.g. "VWCE"), shown in place of the raw ticker. Null = not resolved yet.';
