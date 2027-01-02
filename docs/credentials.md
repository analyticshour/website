# Working together: credentials

Names only. Never put a value in the repo, a PR, a log or a chat.

## Staging

| Keychain item (macOS) | What it's for |
|---|---|
| `aph-staging-emdash-token` | Schema token: scripts in `schema/` (`schema:read`, `schema:write`). Passed as `EMDASH_TOKEN` |
| `aph-staging-emdash-media-token` | Media token: `publish/episode.ts --site staging` (reads it, the Access items and `aph-cloudflare-d1-token` from the keychain itself), `import/transform.ts`, `import/pages.ts`, `import/hosts.ts`, `import/sponsors.ts`, `import/old-uploads.ts`, `import/guests.ts`, `import/link-kinds/apply.ts --site staging`, `import/reviews.ts --site staging` and `publish/transcripts.ts --site staging` (testing; these read their items from the keychain themselves) and the taxonomy scripts (`schema/2026-12-12-create-topics-taxonomy.sh`, `schema/2026-12-19-create-guests-taxonomy.sh`) (`content:read`, `content:write`, `schema:read`, `media:read`, `media:write`). Passed as `EMDASH_TOKEN` |
| `aph-staging-access-id` | Cloudflare Access service token ID. Sent in `EMDASH_HEADERS` as `CF-Access-Client-Id` |
| `aph-staging-access-secret` | Cloudflare Access service token secret. Sent in `EMDASH_HEADERS` as `CF-Access-Client-Secret` |
| `aph-form-webhook-secret` | `FORM_WEBHOOK_SECRET`: signs Propose a Topic submissions to the Topic Manager. A Worker secret on staging; locally, passed to `astro dev` in the environment with `CLOUDFLARE_INCLUDE_PROCESS_ENV=true` |
| `aph-cloudflare-d1-token` | Cloudflare API token for D1 (edit): scripts in `schema/` for tables the Worker owns (decision 0001, Dec 14 addendum) and Time Travel restore points (`import/link-kinds/apply.ts --site staging`, `import/reviews.ts --site staging`, `publish/transcripts.ts --site staging` and `publish/episode.ts --site staging` take one before writing; the last also reads and writes its write records in `publish_records` with it, dry runs included, and the episode columns of the Links and Last Calls lists, as `publish/refresh-episode-columns.ts --site staging` does). Passed as `CLOUDFLARE_API_TOKEN` |
| `aph-sticker-slack-webhook` | Slack incoming webhook for "New sticker request" (#75): the Worker secret `STICKER_SLACK_WEBHOOK_URL`. The address is itself the credential. Staging's messages start with "[test]" |

## Production (docs/production.md)

| Keychain item (macOS) | What it's for |
|---|---|
| `aph-cloudflare-production-token` | Cloudflare API token for production: `npm run deploy:production` (deploys, D1 schema scripts, restore points, including the one `publish/episode.ts --site production` takes before writing; the script also reads and writes its write records in production's `publish_records` with it, dry runs included, and writes the episode columns), `publish/refresh-episode-columns.ts` (reads and writes D1, restore point), `import/link-kinds/export.ts` (reads D1) and `import/link-kinds/apply.ts` (restore point), `import/reviews.ts` and `publish/transcripts.ts` (restore point), `wrangler secret put --env production`, creating the production D1, R2 and KV. Also `backup/restore.ts --media` (writes R2). Passed as `CLOUDFLARE_API_TOKEN`. It is account-wide, so it is also used to set staging Worker secrets: `wrangler secret put <NAME>` for `aph-site-staging` (as for `STICKER_SLACK_WEBHOOK_URL` on Dec 17) |
| `aph-production-emdash-encryption-key` | `EMDASH_ENCRYPTION_KEY`, a Worker secret on production only. Generated straight into the keychain; a copy in the Passwords note. Without it, encrypted settings in a production backup can't be read |
| `aph-production-emdash-token` | Schema token on production (`schema:read`, `schema:write`): EmDash schema scripts run by `npm run deploy:production`. Passed as `EMDASH_TOKEN` |
| `aph-production-emdash-media-token` | Content and media token on production (`content:read`, `content:write`, `schema:read`, `media:read`, `media:write`): the import scripts (`import/guests.ts` among them), the taxonomy scripts, `publish/episode.ts`, `publish/transcripts.ts`, `import/link-kinds/export.ts`, `import/link-kinds/apply.ts` and `import/reviews.ts` (these five read it from the keychain themselves). Passed as `EMDASH_TOKEN` (or `EMDASH_CONTENT_TOKEN`) |
| `aph-production-access-id` | Production's own Cloudflare Access service token ID, until cutover (Dec 18). Retired once launch step 6 removes the Access application: revoke the token and delete both items |
| `aph-production-access-secret` | Its secret. Sent in `EMDASH_HEADERS` as `CF-Access-Client-Secret` |
| `aph-form-webhook-secret` | As on staging: also a Worker secret on production (same Topic Manager, same secret) |
| `aph-production-turnstile-secret` | The analyticshour.io Turnstile widget's secret key: the Worker secret `TURNSTILE_SECRET_KEY` on production (since Dec 17) |
| `aph-sticker-slack-webhook` | As on staging: also the Worker secret `STICKER_SLACK_WEBHOOK_URL` on production, where the monthly link check (#18) uses it too. The nightly backup reads it from the keychain, to say a backup failed |
| `aph-backup-token` | Cloudflare API token that can only read (D1: Read, Workers R2 Storage: Read): the nightly backup on the Mini, `backup/backup.ts`, and `backup/restore.ts --compare`. Set up in docs/production.md, "Backups". It needs no copy: make a new one |

Read them with `security find-generic-password -s <name> -w`, straight into the environment variable.
