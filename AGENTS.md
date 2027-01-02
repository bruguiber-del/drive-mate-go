# AGENTS.md

## Radars oficiales

- `public.official_radars` is filled only by the `refresh-official-radars` Edge Function, run by the managed cron every 6 hours; the app just reads the table. Never call Overpass from the client.
- `refresh-official-radars` accepts either Lovable's managed cron secret (`authenticateCronRequest`) or the Supabase service role key as a Bearer token. Keep both paths: the pg_cron job in `20261220020000_official_radars_refresh_cron.sql` authenticates with the service role key, so dropping either one leaves a scheduler unable to refresh the table.
- Query Overpass in ~2° tiles fetched concurrently, not one bbox for all of Spain: a country-wide request gets cut with a 504 by the public mirrors.
- The mirror list (`OVERPASS_MIRRORS` in the function) is free, third-party, and drifts week to week — don't treat it as settled. As of 2027-01-02: `maps.mail.ru` and `overpass.openstreetmap.fr` still sometimes work but are flaky (504s, or 405s that only hit some requests — likely load-balanced across inconsistent backends); `overpass-api.de` (plus `lz4.`, `z.`, `kumi.systems`) has never responded in any test so far, kept last only in case it recovers. `overpass.osm.ch` answers fast with `200 OK` but, in production, came back with 0 elements for a 2° tile that other mirrors return hundreds of radars for — a false success, not a real "no radars here". If radar coverage stalls again, re-test candidate mirrors with a REAL 2°-size tile known to contain radars (not a tiny bbox — a small one can legitimately return 0 and hide this exact failure mode), and never trust a single 200-with-zero-results response at face value; `fetchTile` now only accepts an empty result as final once every mirror in the list has agreed it's empty, precisely because of this. `tilesFailed` staying high (or `totalFound` dropping to near-zero) across several manual reruns in a row, with the `official_radars` row count not growing, means the mirrors are down, not a client bug.
- The function must finish inside the platform's 150 s idle limit: keep the global deadline well below it and save whatever was fetched instead of failing the whole run.

## Vercel deployment

- Keep the catch-all rewrite in `vercel.json` pointed at `/index.html`: direct loads and refreshes of React Router routes must return the SPA on Vercel.
