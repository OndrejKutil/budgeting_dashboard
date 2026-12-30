-- Tags had no link to the account that owns them, so deleting an account left them behind.
-- Tags of accounts already deleted go first, or the constraint could not be added.
-- fct_transaction_tags needs nothing: it already cascades from dim_tags and fct_transactions.
--
-- Rollback (as a new forward migration):
--     ALTER TABLE "public"."dim_tags" DROP CONSTRAINT "dim_tags_user_id_fkey";

DELETE FROM "public"."dim_tags" t
    WHERE NOT EXISTS (SELECT 1 FROM "auth"."users" u WHERE u.id = t."user_id_fk");

ALTER TABLE "public"."dim_tags"
    ADD CONSTRAINT "dim_tags_user_id_fkey"
    FOREIGN KEY ("user_id_fk") REFERENCES "auth"."users"("id") ON DELETE CASCADE;
