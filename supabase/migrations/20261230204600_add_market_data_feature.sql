-- Benchmark prices (Twelve Data) and stock search (Yahoo) may not be shown to other people under
-- those suppliers' terms, so they sit behind a feature flag that is off unless granted.
--
-- Turn it on for one account afterwards (SQL editor):
--   UPDATE public.dim_features_users SET is_enabled = true, updated_at = now()
--   WHERE feature_key = 'market_data'
--     AND user_id_fk = (SELECT id FROM auth.users WHERE email = '<you@example.com>');

INSERT INTO public.dim_features (feature_key, feature_name, feature_description)
VALUES ('market_data', 'Market data',
        'Index comparison, past crashes and the Modeling tab, which use licensed market prices')
ON CONFLICT (feature_key) DO NOTHING;

INSERT INTO public.dim_features_users (user_id_fk, feature_key, is_enabled)
SELECT u.id, 'market_data', false FROM auth.users u
ON CONFLICT (user_id_fk, feature_key) DO NOTHING;
