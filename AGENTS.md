# AGENTS.md

## Radars oficiales

- `public.official_radars` is filled only by the `refresh-official-radars` Edge Function, run by the managed cron every 6 hours; the app just reads the table. Never call Overpass from the client.
- `refresh-official-radars` accepts either Lovable's managed cron secret (`authenticateCronRequest`) or the Supabase service role key as a Bearer token. Keep both paths: the pg_cron job in `20261220020000_official_radars_refresh_cron.sql` authenticates with the service role key, so dropping either one leaves a scheduler unable to refresh the table.
- Query Overpass in ~2° tiles fetched concurrently, not one bbox for all of Spain: a country-wide request gets cut with a 504 by the public mirrors. Keep `maps.mail.ru` and `overpass.openstreetmap.fr` as the primary mirrors — `overpass-api.de`, `lz4.` and `z.` answer 406 and `kumi.systems` returns HTML error pages.
- The function must finish inside the platform's 150 s idle limit: keep the global deadline well below it and save whatever was fetched instead of failing the whole run.

## Vercel deployment

- Keep the catch-all rewrite in `vercel.json` pointed at `/index.html`: direct loads and refreshes of React Router routes must return the SPA on Vercel.
