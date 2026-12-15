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
# from site/. Each `secret put` deploys the secret by itself: no deploy follows.
# Each value is checked before it is sent, so a missing keychain item can't set
# an empty secret.
# The encryption key, once: generated straight into the keychain, never shown
key="$(npx emdash secrets generate | grep -oE 'emdash_enc_v1_[A-Za-z0-9_-]{43}')" &&
  printf 'add-generic-password -a aph -s aph-production-emdash-encryption-key -w %s\n' "$key" | security -i; unset key
v="$(security find-generic-password -s aph-production-emdash-encryption-key -w)" && [ -n "$v" ] &&
  printf '%s' "$v" | npx wrangler secret put EMDASH_ENCRYPTION_KEY --env production; unset v
v="$(security find-generic-password -s aph-form-webhook-secret -w)" && [ -n "$v" ] &&
  printf '%s' "$v" | npx wrangler secret put FORM_WEBHOOK_SECRET --env production; unset v
# Cloudflare's public always-pass test secret, until launch
printf '%s' 1x0000000000000000000000000000000AA | npx wrangler secret put TURNSTILE_SECRET_KEY --env production
```

The key goes into `security` on its input, not as an argument. Copy it from
the keychain to the Passwords note: production backups with encrypted settings
can't be read without it.

Never add a variable in the dashboard: the next deploy deletes it.

## Shipping code: the promote

From `site/`, on main, after the PR is merged and `git pull`:

```bash
npm run deploy:production -- --dry-run   # what would run; builds; changes nothing
npm run deploy:production                # restore point, pending schema scripts, deploy
```

It stops unless the checkout is a clean main equal to origin/main and, until
cutover, the workers.dev address answers with a Cloudflare Access sign-in. It
installs the lockfile's dependencies (`npm ci`), prints the D1 restore point,
runs every `schema/` script not yet recorded in production's `aph_schema_runs`
table, in file-name (date) order, then builds with `CLOUDFLARE_ENV=production`
and deploys. Each stage prints its time.

Scripts marked `seed` were already in `seed.json` when production was created,
which the setup wizard applied; the first non-dry run after the wizard records
them as applied without running them. Only scripts added after Dec 14 run for
real (plus the topics terms and the `topic_submissions` table).

- `--schema-only`: the scripts, no deploy (the cutover import starts with this).
- `--first-deploy`: once, to create the Worker with workers.dev off.
- A new schema script needs a `# deploy-production: <how>` line (values in the
  header of `site/scripts/deploy-production.sh`); `seed` is refused after Dec 14.
- Credentials: `aph-cloudflare-production-token`; for EmDash scripts also
  `aph-production-emdash-token`, `aph-production-emdash-media-token`,
  `aph-production-access-id` and `aph-production-access-secret`.

To undo: `npx wrangler rollback --env production` for code;
`npx wrangler d1 time-travel restore aph-production --bookmark=<printed bookmark>`
for the database. The restore doesn't remove files added to R2 since.

## One-time setup (Dec 2026)

1. `npm run deploy:production -- --first-deploy`: creates the Worker with
   workers.dev off and creates the `topic_submissions` table.
2. Set the three secrets above (no deploy after: a deploy now would refuse,
   since workers.dev is off).
3. Dashboard (Tim): an Access application for the workers.dev address with
   staging's policy and production's own service token (`aph-production-cli`,
   keychain `aph-production-access-id` / `-secret`); then turn workers.dev on.
4. The EmDash setup wizard at the workers.dev address, before any other
   promote. Leave sample content off: the topics come from the schema script.
   Then Settings → Backups on, with staging's retention. The wizard must run on
   the build from `--first-deploy`: `seed` scripts are those in that build's
   seed.json (`SEED_BASELINE` in the promote script). If a schema script merges
   before the wizard runs, redeploy first and update `SEED_BASELINE` in a PR.
5. Michael: see "Michael's sign-in" below before inviting him. Create the two API tokens (scopes as staging's, in
   `docs/credentials.md`) and put them in the keychain.
6. A Turnstile widget for analyticshour.io, www.analyticshour.io and the
   workers.dev host. Its secret goes in the keychain as
   `aph-production-turnstile-secret`; its site key goes in the launch PR. Both
   are used at launch.
7. The www Redirect Rule (zone analyticshour.io → Rules → Redirect Rules):
   when hostname equals `www.analyticshour.io`, redirect to
   `concat("https://analyticshour.io", http.request.uri.path)`, status 301,
   preserve query string. It does nothing while www is DNS only, so it can be
   made now; launch step 7 checks it.

## The import (rehearsal and cutover)

Order from `docs/decisions/README.md`. Each step is rerunnable; time each.
The cutover import runs on top of the rehearsal's data: no wipe (decided
Dec 14). What a rerun does to what is already there (`import/README.md`):
episodes are brought back in line with WordPress (fields, topics, links), so
don't edit imported episodes in the production admin before cutover; pages and
hosts that exist are left alone, so a WordPress page edited after the rehearsal
isn't brought over again.
The exact commands are settled in the rehearsal (#47 step 3): `stage.ts` reads
the database of a scratch site that ran EmDash's WordPress importer, plus its
media (`--media`), not the WordPress export itself.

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

1. Final import (above) against production; the old-URL check passes.
2. Attach analyticshour.io to `aph-site-production` as a custom domain,
   removing its WordPress A record as you do. Replace www's WordPress A record
   with a proxied record (AAAA `100::`) so the www Redirect Rule (setup step 7) answers it. The site is public from here, still with the test
   Turnstile keys and `FORM_WEBHOOK_TEST` "true": keep steps 2 to 4 short.
3. Move the admin to analyticshour.io before workers.dev goes away (every
   admin; see "Michael's sign-in" below):
   - Settings → General → "Change domain" to https://analyticshour.io. It checks
     the domain answers, so it fails until step 2's domain and certificate are
     active: wait and retry. Skip its "Email all users?" offer: production has
     no email provider, so it can't send. Invite and sign-in links use the new domain from then on.
   - Each admin, signed in at the workers.dev address, uses "Continue on
     analyticshour.io" to add a passkey there (a passkey only works on the host
     it was made on; the handover only works for the signed-in user), then signs
     in on analyticshour.io to confirm. Admins use analyticshour.io, not www.
4. Merge the launch PR: `FORM_WEBHOOK_TEST` "false" and the real
   `TURNSTILE_SITE_KEY` in `env.production.vars`, `workers_dev: false` in
   `env.production`, and in `site/scripts/deploy-production.sh` `SITE_URL`
   https://analyticshour.io and `ACCESS_EXPECTED=0`.
5. The real Turnstile secret, then the promote straight after (the test site
   key and the real secret don't work together in between):
   `v="$(security find-generic-password -s aph-production-turnstile-secret -w)" && [ -n "$v" ] && printf '%s' "$v" | npx wrangler secret put TURNSTILE_SECRET_KEY --env production; unset v`,
   then `npm run deploy:production`.
6. Remove the Cloudflare Access application for the workers.dev address (the
   deploy turned that address off).
7. Check again that every admin can sign in on analyticshour.io, and that
   https://www.analyticshour.io/about/?x=1 redirects (301) to
   https://analyticshour.io/about/?x=1.
8. One real Propose a Topic submission; confirm it reaches the Topic Manager and
   contact@.


### Michael's sign-in

Production has no email provider (no SMTP in Settings → Email, no email
plugin): invites still work, but the admin shows the link to pass on by hand,
and magic links and recovery links are unavailable. EmDash refuses an invite
for an email address that already has a user (the user is created when an
invite is accepted; an unaccepted invite blocks nothing and expires after 7
days), and can't delete a user. An invite's link points at the address in use
when it was made. The ways to have Michael signed in after cutover:

- He accepts an invite before cutover and does the handover in launch step 3
  himself, in the cutover window.
- He doesn't accept an invite until after cutover; Tim invites him on
  analyticshour.io and sends him the link.
- He accepts one before cutover and isn't there at cutover: Tim changes that
  user's email to another address and disables it, then invites Michael's real
  address on analyticshour.io. (The users API allows the email change; not
  checked in the admin screen.)
- An email provider (SMTP in Settings → Email, e.g. DreamHost's, needing mail
  credentials): then "Send recovery" emails him a sign-in link on
  analyticshour.io after cutover, and magic links work too.

