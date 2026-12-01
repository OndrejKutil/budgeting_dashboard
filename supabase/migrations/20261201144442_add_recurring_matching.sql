-- Recurring templates with an approximate amount or a flexible date, matched to real transactions.
--
-- A template so far meant "post exactly this amount on exactly this day". Some recurring money
-- doesn't work like that: a salary lands somewhere in the month and its amount moves a little.
-- Such a template is never posted. Instead the backend MATCHES it: when a transaction that fits
-- (direction, date window, category / keyword / amount / account) shows up, it is linked to the
-- template's current occurrence and next_date moves on. The link is a row in
-- fct_recurring_postings, the same table auto-post already writes, so an occurrence still can
-- never be counted twice. Matching never creates, edits or deletes a transaction.
--
--   dim_recurring.amount_mode        -- 'exact' (as before) | 'approximate' (the amount is an estimate)
--   dim_recurring.date_mode          -- 'exact' (as before) | 'window' (next_date ± date_window_days)
--                                       | 'month' (any day in next_date's month)
--   dim_recurring.date_window_days   -- half-width of the window for date_mode = 'window'
--   dim_recurring.match_keyword      -- optional text looked for in the transaction's notes
--   fct_recurring_postings.source    -- 'auto' (posted by post_due_recurring) | 'manual' (the Post
--                                       button) | 'matched' (an existing transaction linked)
--   feature flag recurring_matching  -- per-user rollout, off by default
--
-- Additive only: every existing template reads as exact/exact, every existing posting as 'auto',
-- and code that doesn't know the new columns keeps working (the defaults fill them in).
-- post_due_recurring() is unchanged: it only posts auto_post templates, which must be exact/exact,
-- and its duplicate guard already skips an occurrence a matched link has claimed.


-- ================================================================================================
--                                   dim_recurring
-- ================================================================================================

ALTER TABLE "public"."dim_recurring"
    ADD COLUMN "amount_mode" "text" DEFAULT 'exact' NOT NULL,
    ADD COLUMN "date_mode" "text" DEFAULT 'exact' NOT NULL,
    ADD COLUMN "date_window_days" smallint,
    ADD COLUMN "match_keyword" "text";

ALTER TABLE "public"."dim_recurring"
    ADD CONSTRAINT "dim_recurring_amount_mode_check"
        CHECK ("amount_mode" = ANY (ARRAY['exact'::"text", 'approximate'::"text"])),
    ADD CONSTRAINT "dim_recurring_date_mode_check"
        CHECK ("date_mode" = ANY (ARRAY['exact'::"text", 'window'::"text", 'month'::"text"])),
    ADD CONSTRAINT "dim_recurring_date_window_days_check"
        CHECK ("date_window_days" IS NULL OR ("date_window_days" BETWEEN 1 AND 15)),
    -- Posting an estimate, or on a day that isn't known, would create a wrong transaction.
    ADD CONSTRAINT "dim_recurring_auto_post_exact_check"
        CHECK (NOT "auto_post" OR ("amount_mode" = 'exact' AND "date_mode" = 'exact')),
    ADD CONSTRAINT "dim_recurring_match_keyword_length_check"
        CHECK ("match_keyword" IS NULL OR char_length("match_keyword") <= 100);

COMMENT ON COLUMN "public"."dim_recurring"."amount_mode" IS
    'exact: the amount is what gets posted. approximate: an estimate; the template is matched to the real transaction instead of posted.';
COMMENT ON COLUMN "public"."dim_recurring"."date_mode" IS
    'exact: due on next_date. window: next_date ± date_window_days. month: any day of next_date''s month.';
COMMENT ON COLUMN "public"."dim_recurring"."match_keyword" IS
    'Optional text (case- and accent-insensitive) looked for in a transaction''s notes when matching.';


-- ================================================================================================
--                                   fct_recurring_postings
-- ================================================================================================

ALTER TABLE "public"."fct_recurring_postings"
    ADD COLUMN "source" "text" DEFAULT 'auto' NOT NULL;

ALTER TABLE "public"."fct_recurring_postings"
    ADD CONSTRAINT "fct_recurring_postings_source_check"
        CHECK ("source" = ANY (ARRAY['auto'::"text", 'manual'::"text", 'matched'::"text"]));

COMMENT ON COLUMN "public"."fct_recurring_postings"."source" IS
    'auto: posted by post_due_recurring(). manual: posted with the Post button. matched: an existing transaction linked to the occurrence by the backend or by the user. Every recurring transaction is linked this way, so the budget can tell them apart from the rest.';

-- A transaction belongs to at most one occurrence. Auto-post already creates exactly one posting
-- per transaction, so existing data satisfies this; it now also guards matching.
DROP INDEX IF EXISTS "public"."ix_recurring_postings_transaction";
CREATE UNIQUE INDEX "ux_recurring_postings_transaction" ON "public"."fct_recurring_postings" ("transaction_id_fk");

-- The user's own session writes manual and matched links (the backend runs as the user), only
-- for their own template and their own transaction: FK checks bypass RLS, so the policy checks
-- ownership of both itself. Auto-post rows stay job-only.
CREATE POLICY "Insert own manual or matched recurring postings" ON "public"."fct_recurring_postings"
    FOR INSERT WITH CHECK (
        "user_id_fk" = ( SELECT "auth"."uid"() AS "uid")
        AND "source" = ANY (ARRAY['manual'::"text", 'matched'::"text"])
        AND EXISTS (
            SELECT 1 FROM "public"."dim_recurring" r
            WHERE r."recurring_id_pk" = "recurring_id_fk"
              AND r."user_id_fk" = ( SELECT "auth"."uid"() AS "uid")
        )
        AND EXISTS (
            SELECT 1 FROM "public"."fct_transactions" t
            WHERE t."id_pk" = "transaction_id_fk"
              AND t."user_id_fk" = ( SELECT "auth"."uid"() AS "uid")
        )
    );

GRANT INSERT ("user_id_fk", "recurring_id_fk", "transaction_id_fk", "occurrence_date", "acknowledged_at", "source")
    ON TABLE "public"."fct_recurring_postings" TO "authenticated";


-- ================================================================================================
--                                   Feature flag
-- ================================================================================================

INSERT INTO public.dim_features (feature_key, feature_name, feature_description)
VALUES ('recurring_matching', 'Recurring matching',
        'Recurring templates with an approximate amount or a flexible date, linked to real transactions, and the budget''s Fixed group')
ON CONFLICT (feature_key) DO NOTHING;

INSERT INTO public.dim_features_users (user_id_fk, feature_key, is_enabled)
SELECT u.id, 'recurring_matching', false FROM auth.users u
ON CONFLICT (user_id_fk, feature_key) DO NOTHING;
