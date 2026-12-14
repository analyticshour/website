# Production

How production is set up, how code gets there, and the launch checklist.
The reasoning is in `docs/decisions/0002-production-promote.md`.

## What exists

| What | Name | Notes |
|---|---|---|
| Worker | `aph-site-production` | `env.production` in `site/wrangler.jsonc`. Not connected to Workers Builds |
| Address until cutover | https://aph-site-production.analytics-power-hour.workers.dev | Behind Cloudflare Access |
| D1 | `aph-production` | `7cca3f28-1ec9-46ad-97aa-41505703eb91`. Time Travel: 30 days |
| R2 | `aph-media-production` | Media, and EmDash's backups under `backups/` |
| KV | `aph-production-session` | Astro sessions |
| Cron | every minute | EmDash maintenance and backups; Propose a Topic retries |

Worker secrets (`wrangler secret put <NAME> --env production`, value piped from
the keychain, never typed or printed; see `docs/credentials.md`):

| Secret | Value |
|---|---|
| `EMDASH_ENCRYPTION_KEY` | keychain `aph-production-emdash-encryption-key` (production's own; a copy in the Passwords note) |
| `FORM_WEBHOOK_SECRET` | keychain `aph-form-webhook-secret`, the Topic Manager's shared secret |
| `TURNSTILE_SECRET_KEY` | until launch, Cloudflare's always-pass test secret; at launch, the analyticshour.io widget's secret |

```bash
# from site/
security find-generic-password -s aph-form-webhook-secret -w | npx wrangler secret put FORM_WEBHOOK_SECRET --env production
```

Never add a variable in the dashboard: the next deploy deletes it.

## Shipping code: the promote

From `site/`, on main, after the PR is merged and `git pull`:

```bash
npm run deploy:production -- --dry-run   # what would run; builds; changes nothing
npm run deploy:production                # restore point, pending schema scripts, deploy
```

It stops unless the checkout is a clean main equal to origin/main. It prints
the D1 restore point first, then runs every `schema/` script not yet recorded
in production's `aph_schema_runs` table, in date order, then builds with
`CLOUDFLARE_ENV=production` and deploys. Each stage prints its time.

- `--schema-only`: the scripts, no deploy (the cutover import starts with this).
- `--first-deploy`: once, to create the Worker with workers.dev off.
- A new schema script needs a `# deploy-production: <how>` line (values in the
  script's header).
- Credentials: `aph-cloudflare-production-token`; for EmDash scripts also
  `aph-production-emdash-token`, `aph-production-emdash-media-token`,
  `aph-production-access-id` and `aph-production-access-secret`.

To undo: `npx wrangler rollback --env production` for code;
`npx wrangler d1 time-travel restore aph-production --bookmark=<printed bookmark>`
for the database. The restore doesn't remove files added to R2 since.

## One-time setup (Dec 2026)

1. `npm run deploy:production -- --first-deploy`: creates the Worker with
   workers.dev off and creates the `topic_submissions` table.
2. Set the three secrets above.
3. Dashboard (Tim): an Access application for the workers.dev address with
   staging's policy and the production service token; then turn workers.dev on.
4. The EmDash setup wizard at the workers.dev address. Leave sample content
   off: the topics come from the schema script. Then Settings → Backups on, with
   staging's retention.
5. Invite Michael. Create the two API tokens (scopes as staging's, in
   `docs/credentials.md`) and put them in the keychain.
6. A Turnstile widget for analyticshour.io, www.analyticshour.io and the
   workers.dev host. Its keys are used at launch.

## The import (rehearsal and cutover)

Order from `docs/decisions/README.md`. Each step is rerunnable; time each.

1. Restore point: `npx wrangler d1 time-travel info aph-production`.
2. `npm run deploy:production -- --schema-only`.
3. A fresh export of the Last Calls review Sheet as CSV.
4. From the repository root: `import/stage.ts` from the latest WordPress
   export, then `import/transform.ts --url <production> --last-calls <csv>`
   (`--dry-run` first), `import/pages.ts`, `import/hosts.ts`, each with
   `EMDASH_TOKEN` = `aph-production-emdash-media-token` and `EMDASH_HEADERS`
   from the production Access service token.
5. The old-URL check: `node scripts/check-episode-routes.mjs --url <production>`
   from `site/`, with the same `EMDASH_HEADERS`.

## Launch checklist

In this order, right after an episode publishes (decisions README: after #313):

1. Final import (above) against production; old-URL check passes.
2. PR: `FORM_WEBHOOK_TEST` "false" and the real `TURNSTILE_SITE_KEY` in
   `env.production.vars`; `SITE_URL` in `scripts/deploy-production.sh` to
   https://analyticshour.io. Merge, then
   `npm run deploy:production`.
3. The real Turnstile secret as a Worker secret:
   `security find-generic-password -s aph-production-turnstile-secret -w | npx wrangler secret put TURNSTILE_SECRET_KEY --env production`.
4. Attach analyticshour.io and www.analyticshour.io to `aph-site-production` as
   custom domains, removing the two WordPress A records as you do.
5. Remove Cloudflare Access from production (and the workers.dev address with
   it, or turn workers.dev off).
6. Check admin sign-in on analyticshour.io (passkeys are tied to the host they
   were made on).
7. One real Propose a Topic submission; confirm it reaches the Topic Manager and
   contact@.
