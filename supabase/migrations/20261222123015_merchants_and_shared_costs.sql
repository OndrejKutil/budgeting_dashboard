-- Merchants, paying from a fund, and shared costs.
--
--   fct_transactions.merchant               -- who was paid, apart from the note
--   fct_transactions.linked_transaction_id_fk
--                                           -- on a fund withdrawal: the purchase it paid for
--   fct_transactions.shared_offset          -- the part of the amount that isn't the user's own
--   fct_transactions.counted_amount         -- amount + shared_offset; what analytics and budgets add up
--   dim_merchant_aliases                    -- other spellings of a merchant ("BILLA PRAHA 6" -> "Billa")
--   dim_people                              -- who shares costs with the user
--   fct_shared_costs                        -- one person's part of one expense, in either direction
--   fct_paybacks, fct_payback_items         -- money that settled it, and which costs it settled
--   dim_payment_details                     -- account number for QR payment requests
--   sort_notes_into_merchants()             -- saves the "Sort old notes" page in one step
--
-- Everything is additive: code from before this migration keeps working, and with no shared costs
-- counted_amount equals amount. Adding the generated column rewrites fct_transactions once (a few
-- MB, well under a second).
--
-- Rollback (as a new forward migration):
--     DROP TABLE "public"."fct_payback_items", "public"."fct_paybacks", "public"."fct_shared_costs",
--         "public"."dim_people", "public"."dim_merchant_aliases", "public"."dim_payment_details";
--     DROP FUNCTION "public"."refresh_shared_offset"();
--     DROP FUNCTION "public"."sort_notes_into_merchants"("jsonb", "jsonb");
--     DROP FUNCTION "public"."reduce_payback"();
--     ALTER TABLE "public"."fct_transactions" DROP COLUMN "counted_amount", DROP COLUMN "shared_offset",
--         DROP COLUMN "linked_transaction_id_fk", DROP COLUMN "merchant";


-- ================================================================================================
--                                   fct_transactions
-- ================================================================================================

ALTER TABLE "public"."fct_transactions"
    ADD COLUMN "merchant" "text"
        CONSTRAINT "fct_transactions_merchant_check" CHECK (char_length("merchant") BETWEEN 1 AND 200),
    ADD COLUMN "linked_transaction_id_fk" "uuid"
        REFERENCES "public"."fct_transactions"("id_pk") ON DELETE SET NULL,
    ADD COLUMN "shared_offset" numeric NOT NULL DEFAULT 0,
    ADD COLUMN "counted_amount" numeric GENERATED ALWAYS AS ("amount" + "shared_offset") STORED;

COMMENT ON COLUMN "public"."fct_transactions"."merchant" IS
    'Who was paid (or who paid), e.g. "Billa". Null when there is none or it was never filled in.';
COMMENT ON COLUMN "public"."fct_transactions"."linked_transaction_id_fk" IS
    'Set on a savings-fund withdrawal made with "Pay from a fund": the purchase it paid for.';
COMMENT ON COLUMN "public"."fct_transactions"."shared_offset" IS
    'Kept up to date by refresh_shared_offset(), never written by the app. +450 on a -900 dinner a friend owes half of; -450 on the income that pays it back.';
COMMENT ON COLUMN "public"."fct_transactions"."counted_amount" IS
    'What the transaction means for budgets and analytics: the user''s own part. Balances use amount.';

CREATE INDEX "fct_tx_user_merchant_date_idx"
    ON "public"."fct_transactions" ("user_id_fk", "merchant", "date" DESC) WHERE "merchant" IS NOT NULL;
CREATE INDEX "fct_tx_merchant_trgm_idx"
    ON "public"."fct_transactions" USING "gin" ("merchant" "public"."gin_trgm_ops");
CREATE INDEX "ix_transactions_linked"
    ON "public"."fct_transactions" ("linked_transaction_id_fk") WHERE "linked_transaction_id_fk" IS NOT NULL;


-- ================================================================================================
--                                   dim_merchant_aliases
-- ================================================================================================

CREATE TABLE "public"."dim_merchant_aliases" (
    "user_id_fk"  "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "alias_key"   "text" NOT NULL CHECK (char_length("alias_key") BETWEEN 1 AND 200),
    "alias"       "text" NOT NULL CHECK (char_length("alias") BETWEEN 1 AND 200),
    "merchant"    "text" NOT NULL CHECK (char_length("merchant") BETWEEN 1 AND 200),
    "created_at"  timestamp with time zone NOT NULL DEFAULT "now"(),
    PRIMARY KEY ("user_id_fk", "alias_key")
);

COMMENT ON TABLE "public"."dim_merchant_aliases" IS
    'Other spellings of a merchant, learned when the user sorts old notes, renames or merges. Imports and the add form use it to write the same name every time. alias_key is the alias without case, accents and extra spaces (spelling_key in helper/merchants.py).';

CREATE INDEX "ix_merchant_aliases_merchant" ON "public"."dim_merchant_aliases" ("user_id_fk", "merchant");


-- One statement for thousands of transactions and hundreds of different notes, all or nothing.
-- Runs with the caller's rights, so row level security applies. p_changes: [{note, merchant,
-- new_note}], each note at most once; p_aliases: [{alias_key, alias, merchant}], keys unique.
CREATE FUNCTION "public"."sort_notes_into_merchants"("p_changes" "jsonb", "p_aliases" "jsonb") RETURNS integer
    LANGUAGE "plpgsql" SECURITY INVOKER SET "search_path" TO ''
AS $$
DECLARE
    v_changed integer;
BEGIN
    UPDATE "public"."fct_transactions" t
    SET "merchant" = c."merchant", "notes" = c."new_note"
    FROM jsonb_to_recordset("p_changes") AS c("note" "text", "merchant" "text", "new_note" "text")
    WHERE t."user_id_fk" = (SELECT "auth"."uid"()) AND t."merchant" IS NULL AND t."notes" = c."note";
    GET DIAGNOSTICS v_changed = ROW_COUNT;

    INSERT INTO "public"."dim_merchant_aliases" ("alias_key", "alias", "merchant")
    SELECT a."alias_key", a."alias", a."merchant"
    FROM jsonb_to_recordset("p_aliases") AS a("alias_key" "text", "alias" "text", "merchant" "text")
    ON CONFLICT ("user_id_fk", "alias_key") DO UPDATE
        SET "alias" = EXCLUDED."alias", "merchant" = EXCLUDED."merchant";

    RETURN v_changed;
END;
$$;

REVOKE ALL ON FUNCTION "public"."sort_notes_into_merchants"("jsonb", "jsonb") FROM PUBLIC, "anon";
GRANT EXECUTE ON FUNCTION "public"."sort_notes_into_merchants"("jsonb", "jsonb") TO "authenticated", "service_role";


-- ================================================================================================
--                                   Shared costs
-- ================================================================================================

CREATE TABLE "public"."dim_people" (
    "person_id_pk"  "uuid" NOT NULL DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "user_id_fk"    "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "person_name"   "text" NOT NULL CHECK (char_length("person_name") BETWEEN 1 AND 80),
    "created_at"    timestamp with time zone NOT NULL DEFAULT "now"()
);

COMMENT ON TABLE "public"."dim_people" IS
    'People the user shares costs with. Only a name; they have no account and see nothing.';

CREATE UNIQUE INDEX "ux_people_user_name" ON "public"."dim_people" ("user_id_fk", "lower"("person_name"));


CREATE TABLE "public"."fct_shared_costs" (
    "shared_cost_id_pk"  "uuid" NOT NULL DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "user_id_fk"         "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "person_id_fk"       "uuid" NOT NULL REFERENCES "public"."dim_people"("person_id_pk") ON DELETE CASCADE,
    "direction"          "text" NOT NULL CHECK ("direction" IN ('owed_to_me', 'i_owe')),
    "amount"             numeric NOT NULL CHECK ("amount" > 0),
    "currency"           "text" NOT NULL,
    "cost_date"          "date" NOT NULL,
    "description"        "text" CHECK (char_length("description") <= 200),
    "transaction_id_fk"  "uuid" REFERENCES "public"."fct_transactions"("id_pk") ON DELETE CASCADE,
    "created_at"         timestamp with time zone NOT NULL DEFAULT "now"()
);

COMMENT ON TABLE "public"."fct_shared_costs" IS
    'One person''s part of one cost. owed_to_me: the user paid (transaction_id_fk) and the person owes this part. i_owe: the person paid and the user owes it; there is no transaction until the user pays back.';

CREATE INDEX "ix_shared_costs_user_person" ON "public"."fct_shared_costs" ("user_id_fk", "person_id_fk");
CREATE INDEX "ix_shared_costs_person" ON "public"."fct_shared_costs" ("person_id_fk");
CREATE INDEX "ix_shared_costs_transaction" ON "public"."fct_shared_costs" ("transaction_id_fk");


CREATE TABLE "public"."fct_paybacks" (
    "payback_id_pk"      "uuid" NOT NULL DEFAULT "gen_random_uuid"() PRIMARY KEY,
    "user_id_fk"         "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "person_id_fk"       "uuid" NOT NULL REFERENCES "public"."dim_people"("person_id_pk") ON DELETE CASCADE,
    "direction"          "text" NOT NULL CHECK ("direction" IN ('received', 'paid')),
    "amount"             numeric NOT NULL CHECK ("amount" > 0),
    "currency"           "text" NOT NULL,
    "paid_on"            "date" NOT NULL,
    "transaction_id_fk"  "uuid" REFERENCES "public"."fct_transactions"("id_pk") ON DELETE CASCADE,
    "created_at"         timestamp with time zone NOT NULL DEFAULT "now"()
);

COMMENT ON TABLE "public"."fct_paybacks" IS
    'A payment that settled shared costs. transaction_id_fk is null when it was only marked as paid (cash). Deleting the linked transaction deletes the payback, so the costs are open again.';

CREATE INDEX "ix_paybacks_user_person" ON "public"."fct_paybacks" ("user_id_fk", "person_id_fk");
CREATE INDEX "ix_paybacks_person" ON "public"."fct_paybacks" ("person_id_fk");
CREATE INDEX "ix_paybacks_transaction" ON "public"."fct_paybacks" ("transaction_id_fk");


CREATE TABLE "public"."fct_payback_items" (
    "payback_id_fk"      "uuid" NOT NULL REFERENCES "public"."fct_paybacks"("payback_id_pk") ON DELETE CASCADE,
    "shared_cost_id_fk"  "uuid" NOT NULL REFERENCES "public"."fct_shared_costs"("shared_cost_id_pk") ON DELETE CASCADE,
    "user_id_fk"         "uuid" NOT NULL DEFAULT "auth"."uid"() REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "amount"             numeric NOT NULL CHECK ("amount" > 0),
    PRIMARY KEY ("payback_id_fk", "shared_cost_id_fk")
);

COMMENT ON TABLE "public"."fct_payback_items" IS
    'How much of which cost a payback settled. A cost is open while its amount is more than the sum of its items.';

CREATE INDEX "ix_payback_items_cost" ON "public"."fct_payback_items" ("shared_cost_id_fk");
CREATE INDEX "ix_payback_items_user" ON "public"."fct_payback_items" ("user_id_fk");


CREATE TABLE "public"."dim_payment_details" (
    "user_id_fk"  "uuid" NOT NULL DEFAULT "auth"."uid"() PRIMARY KEY REFERENCES "auth"."users"("id") ON DELETE CASCADE,
    "iban"        "text" NOT NULL CHECK ("iban" ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'),
    "payee_name"  "text" CHECK (char_length("payee_name") BETWEEN 1 AND 35),
    "updated_at"  timestamp with time zone NOT NULL DEFAULT "now"()
);

COMMENT ON TABLE "public"."dim_payment_details" IS
    'Where people should pay the user back, for QR payment requests. A table and not user_metadata, because user_metadata is copied into every access token.';


-- ================================================================================================
--                                   shared_offset
-- ================================================================================================

-- Recomputes shared_offset of the transactions a changed row points at (before and after the
-- change). SECURITY DEFINER because it also runs from foreign-key cascades; it only ever touches
-- a transaction of the same user as the row that changed.
CREATE FUNCTION "public"."refresh_shared_offset"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER SET "search_path" TO ''
AS $$
DECLARE
    v_row record;
BEGIN
    FOR v_row IN
        SELECT DISTINCT r."tx", r."uid"
        FROM (VALUES
            (CASE WHEN TG_OP <> 'INSERT' THEN OLD."transaction_id_fk" END,
             CASE WHEN TG_OP <> 'INSERT' THEN OLD."user_id_fk" END),
            (CASE WHEN TG_OP <> 'DELETE' THEN NEW."transaction_id_fk" END,
             CASE WHEN TG_OP <> 'DELETE' THEN NEW."user_id_fk" END)
        ) AS r("tx", "uid")
        WHERE r."tx" IS NOT NULL
    LOOP
        UPDATE "public"."fct_transactions" t
        SET "shared_offset" =
            COALESCE((SELECT sum(c."amount") FROM "public"."fct_shared_costs" c
                      WHERE c."transaction_id_fk" = t."id_pk" AND c."user_id_fk" = t."user_id_fk"
                        AND c."direction" = 'owed_to_me'), 0)
          - COALESCE((SELECT sum(p."amount") FROM "public"."fct_paybacks" p
                      WHERE p."transaction_id_fk" = t."id_pk" AND p."user_id_fk" = t."user_id_fk"
                        AND p."direction" = 'received'), 0)
        WHERE t."id_pk" = v_row."tx" AND t."user_id_fk" = v_row."uid";
    END LOOP;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION "public"."refresh_shared_offset"() FROM PUBLIC, "anon", "authenticated";

CREATE TRIGGER "shared_costs_refresh_offset"
    AFTER INSERT OR UPDATE OR DELETE ON "public"."fct_shared_costs"
    FOR EACH ROW EXECUTE FUNCTION "public"."refresh_shared_offset"();
CREATE TRIGGER "paybacks_refresh_offset"
    AFTER INSERT OR UPDATE OR DELETE ON "public"."fct_paybacks"
    FOR EACH ROW EXECUTE FUNCTION "public"."refresh_shared_offset"();


-- A payback is worth the sum of its items. When a cost goes away together with its items (the
-- expense or its import was deleted), the payback shrinks by that much, or goes away too, so the
-- money that came in isn't left out of income for a debt that no longer exists.
CREATE FUNCTION "public"."reduce_payback"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER SET "search_path" TO ''
AS $$
BEGIN
    DELETE FROM "public"."fct_paybacks" p
    WHERE p."payback_id_pk" = OLD."payback_id_fk" AND p."user_id_fk" = OLD."user_id_fk"
      AND p."amount" <= OLD."amount";
    IF NOT FOUND THEN
        UPDATE "public"."fct_paybacks" p
        SET "amount" = p."amount" - OLD."amount"
        WHERE p."payback_id_pk" = OLD."payback_id_fk" AND p."user_id_fk" = OLD."user_id_fk";
    END IF;
    RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION "public"."reduce_payback"() FROM PUBLIC, "anon", "authenticated";

CREATE TRIGGER "payback_items_reduce_payback"
    AFTER DELETE ON "public"."fct_payback_items"
    FOR EACH ROW EXECUTE FUNCTION "public"."reduce_payback"();


-- ================================================================================================
--                                   Access
-- ================================================================================================

-- Every row belongs to the signed-in user, and so must everything it points at: foreign-key
-- checks bypass RLS, so the policies check it.

ALTER TABLE "public"."dim_merchant_aliases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."dim_people" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fct_shared_costs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fct_paybacks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."fct_payback_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."dim_payment_details" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Own merchant aliases" ON "public"."dim_merchant_aliases" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK ("user_id_fk" = (SELECT "auth"."uid"()));

CREATE POLICY "Own people" ON "public"."dim_people" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK ("user_id_fk" = (SELECT "auth"."uid"()));

CREATE POLICY "Own payment details" ON "public"."dim_payment_details" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK ("user_id_fk" = (SELECT "auth"."uid"()));

CREATE POLICY "Own shared costs" ON "public"."fct_shared_costs" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK (
        "user_id_fk" = (SELECT "auth"."uid"())
        AND EXISTS (SELECT 1 FROM "public"."dim_people" p
                    WHERE p."person_id_pk" = "person_id_fk" AND p."user_id_fk" = (SELECT "auth"."uid"()))
        AND ("transaction_id_fk" IS NULL
             OR EXISTS (SELECT 1 FROM "public"."fct_transactions" t
                        WHERE t."id_pk" = "transaction_id_fk" AND t."user_id_fk" = (SELECT "auth"."uid"())))
    );

CREATE POLICY "Own paybacks" ON "public"."fct_paybacks" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK (
        "user_id_fk" = (SELECT "auth"."uid"())
        AND EXISTS (SELECT 1 FROM "public"."dim_people" p
                    WHERE p."person_id_pk" = "person_id_fk" AND p."user_id_fk" = (SELECT "auth"."uid"()))
        AND ("transaction_id_fk" IS NULL
             OR EXISTS (SELECT 1 FROM "public"."fct_transactions" t
                        WHERE t."id_pk" = "transaction_id_fk" AND t."user_id_fk" = (SELECT "auth"."uid"())))
    );

CREATE POLICY "Own payback items" ON "public"."fct_payback_items" FOR ALL TO "authenticated"
    USING ("user_id_fk" = (SELECT "auth"."uid"()))
    WITH CHECK (
        "user_id_fk" = (SELECT "auth"."uid"())
        AND EXISTS (SELECT 1 FROM "public"."fct_paybacks" p
                    WHERE p."payback_id_pk" = "payback_id_fk" AND p."user_id_fk" = (SELECT "auth"."uid"()))
        AND EXISTS (SELECT 1 FROM "public"."fct_shared_costs" c
                    WHERE c."shared_cost_id_pk" = "shared_cost_id_fk" AND c."user_id_fk" = (SELECT "auth"."uid"()))
    );

-- Supabase grants anon and authenticated everything on new tables by default.
REVOKE ALL ON TABLE "public"."dim_merchant_aliases", "public"."dim_people", "public"."fct_shared_costs",
    "public"."fct_paybacks", "public"."fct_payback_items", "public"."dim_payment_details"
    FROM "anon", "authenticated";
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "public"."dim_merchant_aliases", "public"."dim_people",
    "public"."fct_shared_costs", "public"."fct_paybacks", "public"."fct_payback_items",
    "public"."dim_payment_details" TO "authenticated";
GRANT ALL ON TABLE "public"."dim_merchant_aliases", "public"."dim_people", "public"."fct_shared_costs",
    "public"."fct_paybacks", "public"."fct_payback_items", "public"."dim_payment_details" TO "service_role";
