# 0002: Production is its own environment, and code reaches it only by a manual promote

Status: accepted · Date: 2026-12-14 · Issue: #47

## Context

Staging (Worker `aph-site-staging`) deploys from main through Workers Builds,
and its PRs get preview URLs. Production needs the opposite: nothing ships
unless someone decides it should, and schema scripts run before the code that
needs them (0001). Content on production is entered in the admin, so a
deploy must never carry content.

## Decision

- **Separate resources.** Production has its own Worker `aph-site-production`,
  D1 `aph-production`, R2 `aph-media-production` and Session KV
  `aph-production-session`. Nothing is shared with staging. They are the
  `production` environment in `site/wrangler.jsonc`; the top level stays staging.
- **Code ships only by the promote step**, `npm run deploy:production` in
  `site/` (`site/scripts/deploy-production.sh`). It runs only from a clean
  main that matches origin/main, prints a D1 restore point, runs every
  `schema/` script not yet applied to production in date order, then builds
  with `CLOUDFLARE_ENV=production` and runs `wrangler deploy`. There is no
  Workers Builds hookup for production. `--schema-only` runs the scripts
  without deploying; `--dry-run` changes nothing.
- **Which scripts have run** is recorded in production's own D1, table
  `aph_schema_runs` (script, sha256, applied_at, git_commit), which the promote
  script creates. A Time Travel restore rewinds it along with the schema it
  describes. A recorded script whose file has changed stops the promote: a
  script that has run on production never changes; add a new dated one.
- **Every script in `schema/` says how production runs it**, in a
  `# deploy-production: <how>` line (`skip`, `seed`, `d1`, `site-schema`,
  `site-content`, `site-schema-content`; see the promote script's header). A
  script without one stops the promote before anything changes. Scripts run in
  file-name order.
- **The scripts already in `seed.json` are a baseline, not runs.** Production
  is created empty and the setup wizard applies `seed.json`, which holds the
  whole model (0001 keeps it in step). The scripts written for staging before
  Dec 14 assume the model they started from and stop on the finished one, so
  they are marked `seed` and recorded as applied without running. The topics
  script (its terms come with sample content, which stays off) and the D1
  table script run. `seed` is refused on any script dated after Dec 14
  (`SEED_BASELINE`, which must match the seed.json the setup wizard applied).
- **Content is never deployed.** Episodes, pages and hosts are entered in the
  production admin; the one-time import at cutover is the exception
  (`docs/production.md`), with its guests backfill (`import/guests.ts`, which
  only gives guests to imported episodes that have none; Dec 19). A second
  exception: new episodes are written by `publish/episode.ts` from the
  runbook's bundle, within the limits in 0005 (Dec 19). A third exception,
  one time (approved by Tim, Dec 20; #110): `import/link-kinds/apply.ts` sets
  the Kind, and one link's label, that Tim reviewed in a Sheet, on existing
  links on #250 and later. Only those two fields, only the links listed in the
  reviewed CSV, and never a link edited in the admin since the export. It takes
  a restore point first, and only Tim runs it. A fourth exception (Tim, Dec 21;
  #111): `publish/refresh-episode-columns.ts` writes the copied fields behind the
  admin's Links and Last Calls lists, and only those: `episode_label` and
  `episode_date` on both, `link_titles` on Last Calls. It writes them by SQL
  (EmDash 1.7.1 keeps values written that way when a record is saved, and it
  makes no revisions), only where they differ, after a restore point, and only
  Tim runs it. There is no recurring job for these and no save hook: an
  episode's date and title rarely change. A fifth exception (Tim, Dec 28; #18,
  0006): an admin's answers at `/link-check/` change a link's `url`,
  `last_status`, `archive_url` and `last_checked`, by SQL. The monthly job that
  finds the links writes only its own tables. A sixth exception, one time (Tim,
  Dec 29; #14): `import/reviews.ts` creates and publishes the 15 listener
  reviews Tim chose. It changes nothing that exists, takes a restore point
  first, and only Tim runs it. A seventh exception (Tim, Dec 29; #20, 0007):
  `publish/transcripts.ts` replaces the transcripts of imported episodes, and may
  run without Tim once he has approved a batch's corrections. An eighth
  exception, one time (#93): `import/episode-hosts.ts` gives the past episodes
  their hosts. It writes only `episode_hosts` terms, never on an episode that has
  any, after a restore point, and only Tim runs it.
- **Until cutover**, production's workers.dev address is behind Cloudflare
  Access (issue #47 said Access off; changed Dec 14 so nobody sees or claims
  the site before launch). No noindex tag anywhere (editor previews and the Propose a Topic
  page excepted): Access keeps crawlers out, and a forgotten noindex would
  hide the real site. `FORM_WEBHOOK_TEST` stays
  "true". Removing Access and setting it to "false" are launch-checklist items.
- **The first deploy creates the Worker with workers.dev off**
  (`--first-deploy`), so the site is never reachable before Access protects
  it. `wrangler.jsonc` says `workers_dev: true`, so every later deploy keeps it
  on, and until cutover the promote refuses unless the address answers with a
  Cloudflare Access sign-in. At cutover the launch PR sets `workers_dev: false`
  after the custom domains are attached (dashboard changes to it would be undone
  by the next deploy).
- **Every secret is a Worker secret** (`wrangler secret put … --env
  production`), never a var in `wrangler.jsonc` or a dashboard Text variable:
  a deploy deletes dashboard variables. Production has its own
  `EMDASH_ENCRYPTION_KEY`.
- **Backups:** EmDash's daily backups (Settings → Backups, on), stored in
  `aph-media-production` under `backups/`, run by the cron trigger, as on
  staging. D1 Time Travel gives restore points for the last 30 days.

## Consequences

- A merged PR is on staging within minutes but on production only after
  someone runs the promote. The PR says what production needs.
- A new schema script needs its `deploy-production` line; the promote refuses
  it otherwise. Two scripts on the same date are named so they sort in run order.
- Restore points cover D1 only. Media uploaded to R2 after a restore point
  stays in the bucket if D1 is rolled back.
