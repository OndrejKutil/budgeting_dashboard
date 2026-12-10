-- Category icons (docs/specs/ui-polish.md §6, option D: a neutral tile with a line icon).
--
-- `icon` is a Lucide icon name in kebab case ("shopping-cart"). The frontend renders only names
-- it knows (src/frontend/src/lib/category-icons.ts) and otherwise picks one from the category's
-- name, so a null or unknown value always still shows a sensible icon -- null simply means
-- "choose for me".
--
-- Defaults: every category name in use when this was written (the seed table's names and the
-- variants users renamed them to) gets an icon, following spec §6.1, both in the seed table
-- (dim_categories, copied to every new user) and in existing users' copies, but only where the
-- user hasn't picked one. Renamed or user-created categories stay null and use the name-based
-- fallback.
--
-- Rollback (as a new forward migration):
--     ALTER TABLE "public"."dim_categories" DROP COLUMN "icon";
--     ALTER TABLE "public"."dim_categories_users" DROP COLUMN "icon";
--     and restore seed_default_categories() from 20260701000000_baseline.sql.

ALTER TABLE "public"."dim_categories" ADD COLUMN "icon" "text";
ALTER TABLE "public"."dim_categories_users" ADD COLUMN "icon" "text";

ALTER TABLE "public"."dim_categories_users"
    ADD CONSTRAINT "dim_categories_users_icon_check"
    CHECK ("icon" IS NULL OR "icon" ~ '^[a-z0-9-]{1,40}$');

COMMENT ON COLUMN "public"."dim_categories_users"."icon" IS
    'Lucide icon name shown on the category tile. Null = chosen from the category name by the frontend.';

CREATE TEMPORARY TABLE "category_icon_defaults" ("category_name" "text" PRIMARY KEY, "icon" "text" NOT NULL);
INSERT INTO "category_icon_defaults" VALUES
    ('Paycheck', 'briefcase'),
    ('Money from Family', 'hand-heart'),
    ('Savings Funds Withdrawal', 'hand-coins'),
    ('Interest / Dividends', 'percent'),
    ('Other Income', 'arrow-down-left'),
    ('Selling Items', 'tag'),
    ('Business / Freelance', 'handshake'),
    ('Stipends', 'award'),
    ('Tax Refunds', 'landmark'),
    ('Groceries', 'shopping-cart'),
    ('Cafes', 'coffee'),
    ('Restaurants', 'utensils-crossed'),
    ('Cafes / Restaurants', 'utensils-crossed'),
    ('Sport (Classes, Entry Fees)', 'dumbbell'),
    ('Car (Fuel, Parking, Toll)', 'car'),
    ('Friends', 'users'),
    ('Clothes & Accessories', 'shirt'),
    ('Beauty / Personal Care', 'scissors'),
    ('Sport Gear', 'backpack'),
    ('Subscriptions (Media)', 'monitor-play'),
    ('Subscriptions (Netflix, Spotify)', 'monitor-play'),
    ('Subscriptions (Tech - AI, Tokens, Learning)', 'cpu'),
    ('Long-distance Transport', 'bus'),
    ('Gifts', 'gift'),
    ('Travel', 'plane'),
    ('Health / Doctors', 'stethoscope'),
    ('Public Transport', 'tram-front'),
    ('Household Supplies', 'spray-can'),
    ('Education / Personal Growth', 'graduation-cap'),
    ('Technology', 'laptop'),
    ('Other expenses', 'ellipsis'),
    ('Supplements', 'pill'),
    ('Culture (Cinema, Theater)', 'ticket'),
    ('Books', 'book-open'),
    ('Fees', 'receipt'),
    ('Games & Entertainment', 'gamepad-2'),
    ('Insurance', 'shield-check'),
    ('Repairs & Maintenance', 'wrench'),
    ('Wellness (Spa, Massage)', 'bath'),
    ('Internet / Mobile Plan', 'smartphone'),
    ('Utilities / Services / Energy', 'zap'),
    ('Rent / Housing', 'house'),
    ('Mortgage', 'building-2'),
    ('Pet Expenses', 'dog'),
    ('Monthly Saving', 'piggy-bank'),
    ('Other Saving', 'vault'),
    ('Emergency Fund Saving', 'life-buoy'),
    ('Monthly Investing', 'trending-up'),
    ('Crypto Investments', 'bitcoin'),
    ('Other Investing', 'chart-pie'),
    ('Retirement Contribution', 'hourglass'),
    ('Exclude', 'arrow-left-right'),
    ('Starting Balance', 'flag');

UPDATE "public"."dim_categories" c
SET "icon" = d."icon"
FROM "category_icon_defaults" d
WHERE c."category_name" = d."category_name" AND c."icon" IS NULL;

UPDATE "public"."dim_categories_users" c
SET "icon" = d."icon"
FROM "category_icon_defaults" d
WHERE c."category_name" = d."category_name" AND c."icon" IS NULL;

DROP TABLE "category_icon_defaults";

-- New users get the icons with the rest of the seed.
CREATE OR REPLACE FUNCTION "public"."seed_default_categories"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    AS $$
BEGIN
    INSERT INTO public.dim_categories_users
        (category_name, type, spending_type, is_active, icon, user_id_fk)
    SELECT
        category_name, type, spending_type, is_active, icon, NEW.id
    FROM public.dim_categories;

    RETURN NEW;
END;
$$;
