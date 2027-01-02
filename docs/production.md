# Production

How production is set up, how code gets there, and the launch checklist.
The reasoning is in `docs/decisions/0002-production-promote.md`.

## What exists

| What | Name | Notes |
|---|---|---|
| Worker | `aph-site-production` | `env.production` in `site/wrangler.jsonc`. Not connected to Workers Builds |
| Address | https://analyticshour.io | Custom domain since Dec 18. The workers.dev address is off (until cutover it was behind Cloudflare Access) |
| D1 | `aph-production` | `7cca3f28-1ec9-46ad-97aa-41505703eb91`. Time Travel: 7 days (Workers Free; 30 on the paid plan) |
| R2 | `aph-media-production` | Media. Under `backups/`, two old EmDash backups (Dec 15 and 16) |
| KV | `aph-production-session` | Astro sessions |
| Cron | every minute | EmDash maintenance (its own backups are off: see "Backups"); Propose a Topic retries |
| Cron | every two minutes, `1-59/2 * * * *` | The monthly link check (#18), nothing else; production only |

Worker secrets (`wrangler secret put <NAME> --env production`, value piped from
the keychain, never typed or printed; see `docs/credentials.md`):

| Secret | Value |
|---|---|
| `EMDASH_ENCRYPTION_KEY` | keychain `aph-production-emdash-encryption-key` (production's own; a copy in the Passwords note) |
| `FORM_WEBHOOK_SECRET` | keychain `aph-form-webhook-secret`, the Topic Manager's shared secret |
| `TURNSTILE_SECRET_KEY` | keychain `aph-production-turnstile-secret`, the analyticshour.io widget's secret (since Dec 17) |
| `STICKER_SLACK_WEBHOOK_URL` | keychain `aph-sticker-slack-webhook`, the Slack incoming webhook for "New sticker request" (#75) |

From `site/`. Each `secret put` deploys the secret by itself: no deploy follows. Each
value is checked before it is sent, so a missing keychain item can't set an empty
secret. The first command makes the encryption key, once: generated straight into the
keychain, never shown.

```bash
key="$(npx emdash secrets generate | grep -oE 'emdash_enc_v1_[A-Za-z0-9_-]{43}')" &&
  printf 'add-generic-password -a aph -s aph-production-emdash-encryption-key -w %s\n' "$key" | security -i; unset key
v="$(security find-generic-password -s aph-production-emdash-encryption-key -w)" && [ -n "$v" ] &&
  printf '%s' "$v" | npx wrangler secret put EMDASH_ENCRYPTION_KEY --env production; unset v
v="$(security find-generic-password -s aph-form-webhook-secret -w)" && [ -n "$v" ] &&
  printf '%s' "$v" | npx wrangler secret put FORM_WEBHOOK_SECRET --env production; unset v
v="$(security find-generic-password -s aph-production-turnstile-secret -w)" && [ -n "$v" ] &&
  printf '%s' "$v" | npx wrangler secret put TURNSTILE_SECRET_KEY --env production; unset v
v="$(security find-generic-password -s aph-sticker-slack-webhook -w)" && [ -n "$v" ] &&
  printf '%s' "$v" | npx wrangler secret put STICKER_SLACK_WEBHOOK_URL --env production; unset v
```

The key goes into `security` on its input, not as an argument. Copy it from
the keychain to the Passwords note: production backups with encrypted settings
can't be read without it.

Never add a variable in the dashboard: the next deploy deletes it.

## Shipping code: the promote

From `site/`, on main, after the PR is merged and `git pull`:

```bash
npm run deploy:production -- --dry-run
npm run deploy:production
```

The first shows what would run and builds, and changes nothing. The second takes a
restore point, runs the pending schema scripts and deploys. (Commands here have no
comments in them: the Mac's Terminal passes a pasted `# …` on to the command.)

It stops unless the checkout is a clean main equal to origin/main. (Until
cutover it also required the workers.dev address to answer with a Cloudflare
Access sign-in; `ACCESS_EXPECTED=0` since Dec 18.) It
installs the lockfile's dependencies (`npm ci`), prints the D1 restore point,
runs every `schema/` script not yet recorded in production's `aph_schema_runs`
table, in file-name (date) order, then builds with `CLOUDFLARE_ENV=production`
and deploys. Each stage prints its time. It also checks site search before the scripts,
after each one and after the deploy, and stops if search worked and no longer does
(docs/decisions/0003-site-search.md).

Scripts marked `seed` were already in `seed.json` when production was created,
which the setup wizard applied; the first non-dry run after the wizard records
them as applied without running them. Only scripts added after Dec 14 run for
real (plus the topics terms and the `topic_submissions` table).

- `--schema-only`: the scripts, no deploy (the cutover import starts with this).
- `--first-deploy`: once, to create the Worker with workers.dev off.
- A new schema script needs a `# deploy-production: <how>` line (values in the
  header of `site/scripts/deploy-production.sh`); `seed` is refused after Dec 14.
- Credentials: `aph-cloudflare-production-token`; for EmDash scripts also
  `aph-production-emdash-token` and `aph-production-emdash-media-token`.

To undo: `npx wrangler rollback --env production` for code;
`npx wrangler d1 time-travel restore aph-production --bookmark=<printed bookmark>`
for the database. The restore doesn't remove files added to R2 since.

## Package updates

What the site is built from is in `site/package.json`; the exact versions are in
`site/package-lock.json` (#95).

- **Monthly PR.** Dependabot (`.github/dependabot.yml`) opens one PR a month with the
  minor and patch updates that have been out for a week, and another when a GitHub Action
  has an update. Check the staging preview, merge, and deploy with the promote above.
- **Not in it:** EmDash and major versions of npm packages (update those by hand, in a PR of
  their own), and most indirect packages, the ones our packages bring along. Those move with
  their parent, on a security fix, or with `npm update` now and then. That command would
  also move EmDash: first set `emdash` and `@emdash-cms/cloudflare` in `package.json` to the
  exact installed version, then put the ranges back and run `npm install`.
- **Security alerts.** GitHub checks the lockfile against its list of known problems and
  emails the repository's admins about new ones; they are listed under the repository's
  Security tab. When a fixed version can be installed, Dependabot opens a PR for it
  without waiting for the month. Both are switched on in the repository's settings
  (Settings, Advanced Security: "Dependabot alerts" and "Dependabot security updates").
  The email also depends on each person's own setting: https://github.com/settings/notifications,
  Dependabot alerts, Email.
- **Installing.** `site/.npmrc` holds new releases back for three days (EmDash excepted),
  refuses packages from git or web addresses, and stops the install if a package that isn't in
  `allowScripts` (`site/package.json`) wants to run a script. If that happens, find out
  why it needs one before adding it, as `true` or `false`. A security fix less than three
  days old has to wait, or be let through with `min-release-age-exclude`; Dependabot's own
  PR for it may fail or come late for the same reason.
- **npm version.** These settings need npm 11.17 or later: an older one ignores them,
  so the promote stops and says how to update. `packageManager` in `package.json` is how
  Workers Builds (staging) is told which npm to use.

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
   Leave Settings → Backups off ("Backups", below). The wizard must run on
   the build from `--first-deploy`: `seed` scripts are those in that build's
   seed.json (`SEED_BASELINE` in the promote script). If a schema script merges
   before the wizard runs, redeploy first and update `SEED_BASELINE` in a PR.
5. Don't invite Michael (see "Michael's sign-in" below). Create the two API
   tokens (scopes as staging's, in `docs/credentials.md`) and put them in the
   keychain.
6. A Turnstile widget for analyticshour.io, www.analyticshour.io and the
   workers.dev host. Its secret is in the keychain as
   `aph-production-turnstile-secret` and is the Worker secret
   `TURNSTILE_SECRET_KEY`; its site key, `0x4AAAAAAGxJHFoys-FGbShy` (public), is
   in `env.production.vars`. Production has used both since Dec 17, so the form
   on the workers.dev address runs the real check; `FORM_WEBHOOK_TEST` "true"
   keeps those submissions tests until launch. `TURNSTILE_HOSTNAME` lists the
   workers.dev host until the launch PR removes it.
7. The www Redirect Rule (zone analyticshour.io → Rules → Redirect Rules):
   when hostname equals `www.analyticshour.io`, redirect to
   `concat("https://analyticshour.io", http.request.uri.path)`, status 301,
   preserve query string. It does nothing while www is DNS only, so it can be
   made now; launch step 7 checks it.
8. Cloudflare Web Analytics, for page views: no cookies, so no consent banner (#23).
   Done: its automatic setup is on for analyticshour.io, so Cloudflare adds the
   script to the pages. Don't set `WEB_ANALYTICS_TOKEN` as well: every visit would
   count twice.

### Telltale Bot (#124)

Tells people, AI agents and bots apart; reports at https://app.telltale.bot (Tim's
account, site "Analytics Power Hour"). It blocks nobody.

- The tag is `site/src/components/TelltaleBot.astro`, on production only: it needs
  `TELLTALE_PATH` and `TELLTALE_KEY`, set in `env.production.vars`. Both are public.
  To take it off, remove the two vars and deploy.
- It never loads for anyone signed in to the admin (so not on `/sticker-requests/`,
  `/link-check/` or drafts), nor on a preview link opened signed out. Hosts' signed-in
  visits are therefore not in its reports.
- **Before the promote that ships it** (Tim): the privacy policy, edited in the
  production admin, names it: what it reads and why, Quantable as processor, the
  transfer to the US. Any promote after the merge turns the tag on. Also, email
  support@telltale.bot to opt out of pooled use of our data, and tick "Opt this site
  out of any published statistics" in its Site settings.
- After it: open an episode and `/about/` in a private window (signed in, there is no
  tag). In Telltale, Site settings > General shows "Receiving reports".
- If Telltale changes its tag, copy the new one from Site settings > Installation
  into the component, keeping its two changes.

## The import (rehearsal and cutover)

Done Dec 18; kept as the record of what ran. Don't run it again on production:
it would reset episodes edited in the admin since (#313 among them, decisions
README). The commands below use the workers.dev address and Access headers of
the time.

Each step is rerunnable. The cutover import runs on top of the rehearsal's data:
no wipe (decided Dec 14). What a rerun does to what is already there
(`import/README.md`): episodes are brought back in line with WordPress (fields,
topics, links; the old sponsor text is left out, and the link records made from
it at the rehearsal go to the trash), so no episode edits on production before
cutover; pages and
hosts that exist are left alone, so a WordPress page edited after the rehearsal
isn't brought over again. Sponsors that exist are left alone too.

`stage.ts` doesn't read a WordPress export file. EmDash's `.xml` upload doesn't
bring the `enclosure` (audio URL) and `seo_description` fields, and `transform.ts`
needs both. They come only through the **EmDash Exporter** plugin, which copies
the live WordPress site into an empty scratch EmDash site on this Mac.

All commands run from the repository root of the main checkout (`website/`)
unless a step says otherwise.

**1. Last Calls.** Export the review Sheet as CSV to
`../design-handoff/last-calls-reviewed.csv`. A bad row stops the import before
it writes anything; step 5's dry run finds it.

**2. Scratch site.** A fresh worktree, so `.wrangler/state` is empty. In its own
terminal (skip the `remove` if the folder isn't there):

```bash
git fetch origin
git worktree remove --force ../website-wp-import
git worktree add --detach ../website-wp-import origin/main
cd ../website-wp-import/site && npm ci && npm run dev -- --port 4322
```

Open `http://localhost:4322/_emdash/api/setup/dev-bypass?content=0&redirect=/_emdash/admin/import/wordpress`.
It signs in without a passkey; `content=0` keeps the sample content out.

**3. WordPress into the scratch site (Tim).** In WordPress, activate EmDash
Exporter and generate a key under Tools → EmDash Migration. The key contains a
WordPress login: paste it only into the scratch site's import screen.

- Select posts and pages only. Check that posts list an `enclosure` field; leave SEO on.
- Click Import Media, not Skip, and wait for the final results screen.
- Deactivate the plugin, and revoke its application password (Users → Profile) if one is left.

**4. Stage.** Stop the scratch site first. `.backup` also picks up writes still
in the database's `-wal` file, which a plain copy would miss. The copy has
commenters' email addresses in it: keep it out of the repository. Running this
twice on one day replaces that day's folder, reports included.

```bash
S=../website-wp-import/site/.wrangler/state/v3
OUT=~/aph-wp-import/$(date +%F)
rm -rf "$OUT" && mkdir -p "$OUT/wrangler-state/v3"
sqlite3 "$(ls $S/d1/miniflare-D1DatabaseObject/*.sqlite | grep -v metadata)" ".backup '$OUT/d1.sqlite'"
cp -R $S/r2 "$OUT/wrangler-state/v3/r2"
node import/stage.ts "$OUT/d1.sqlite" --media "$OUT/wrangler-state/v3/r2"
cp import/.work/raw.db "$OUT/raw.db"
```

**5. Production: check.** In the same terminal as step 4: the restore point and
schema scripts (prints the bookmark), then a dry run compared with the
rehearsal's data. Before this step, every merged PR must already be on
production through a full `npm run deploy:production`: `--schema-only` runs a
pending schema script without the code that reads it (for
`schema/2026-12-17-photo-credit-rich-text.sh`, the old episode page would show
"[object Object]" as the photo credit). `--dry-run` lists any pending script.

```bash
git pull --ff-only
(cd site && npm run deploy:production -- --schema-only)
PROD=https://aph-site-production.analytics-power-hour.workers.dev
CSV=../design-handoff/last-calls-reviewed.csv
kc() { security find-generic-password -s "$1" -w; }
export EMDASH_TOKEN="$(kc aph-production-emdash-media-token)"
export EMDASH_HEADERS="$(printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s' "$(kc aph-production-access-id)" "$(kc aph-production-access-secret)")"
node import/transform.ts --url $PROD --last-calls $CSV --dry-run --report "$OUT/dry-run.md" \
  --compare ~/aph-wp-import/2026-12-15/raw.db --compare-label "the Dec 15 rehearsal"
```

Before going on, check that the promote printed a bookmark and ended without an
error, and read `$OUT/dry-run.md`: the "Changes vs" section lists what
really changed in WordPress since the rehearsal. Also check the skipped posts,
the images not found, and that links and Last Calls are mostly "unchanged". "Old
sponsor text left out" should say 42 paragraphs and 53 links; at the first run
after Dec 16, as many links "would move to the trash". If the report lists links
"not in the source", check them: they stay on the site.

**6. Production: import.** Reports go in `$OUT`, not the repository: the promote
refuses a checkout with untracked files. Commit them later from a worktree.

```bash
caffeinate -i node import/transform.ts --url $PROD --last-calls $CSV --report "$OUT/episodes.md" --source-label "WordPress import of $(date +%F)"
node import/pages.ts --url $PROD --report "$OUT/pages.md"
node import/hosts.ts --url $PROD
node import/sponsors.ts --url $PROD
node import/old-uploads.ts --url $PROD --out "$OUT/old-uploads.json"
diff -q site/src/data/old-uploads.json "$OUT/old-uploads.json"
(cd site && node scripts/check-episode-routes.mjs --url $PROD)
unset EMDASH_TOKEN EMDASH_HEADERS
```

`sponsors.ts` also reads `../design-handoff/stape-tracker.csv` (Stape's tracker,
exported as CSV). It only adds what is missing, so sponsors corrected in the
admin stay corrected; a logo taken away there comes back. It doesn't need a cutover: see "Sponsors, once".

`old-uploads.ts` lists the files uploaded to WordPress that are now in the media
library, so their old addresses redirect. If `diff` says the list differs from the
repository's, the new list goes in the launch PR (launch step 4).
It asks WordPress for its files, so run it before the domain moves.

**7. Clean up**, once the launch is settled and the reports in `$OUT` are
committed: `git worktree remove --force ../website-wp-import`, and delete
`~/aph-wp-import` and `import/.work`, in this checkout and any sibling worktree
(all have commenters' email addresses).

### Rehearsal, Dec 15

| Stage | First import | Second run, same staged import |
|---|---:|---:|
| WordPress content into the scratch site (343 items, one a duplicate test draft; comments) | about 30 s | |
| WordPress media into the scratch site (456 items, 440 files, 296 MB) | 4 min 15 s | |
| Copy and `stage.ts` | 2 s | |
| Restore point and schema scripts | 34 s | |
| `transform.ts --dry-run` | 59 s | 5 min 12 s |
| `transform.ts` | 3 h 22 min 26 s | 5 min 15 s |
| `pages.ts` | 30 s | 4 s |
| `hosts.ts` | 17 s | 1 s |
| Old-URL check | | 16 s |
| **Total, first import and URL check** | **3 h 30 min** | |

- Result: 323 episodes (322 published, #313 scheduled), 3,654 links, 405 Last
  Calls, 9 pages, 5 hosts. The second run wrote nothing.
- Old-URL check: 321 of 322 old paths return the right episode; the other, the
  2018 video bonus, redirects to YouTube as decided.
- Restore point from before the import:
  `0000000e-00000048-00005142-aba57327c5255359744c57559a9b745c` (16:57 UTC).
- After a wipe, or a restore to before the rehearsal, allow 4 hours again.

### After the rehearsal

Changed since, so the numbers above are not what cutover will see:

- A fresh WordPress import no longer rewrites every episode: the random keys
  EmDash gives text blocks are ignored, and only episodes that really changed are
  written. The dry run before cutover should say about 320 "unchanged".
- Last Calls are grouped by the person the Sheet ends up naming. A Y row marked
  with `reassign_to` works as it is; no other cell needs editing.
- The rehearsal left broken file links in three episodes: the image in #153's
  transcript, six images' click-throughs in #82 and the PDF in #240. The next
  import repairs them.

Writing can't be made faster by doing more at once. Measured on staging: 3.4 s a
record (a link or Last Call) with one episode at a time, 3.3 s with 6, 3.4 s with
16, with no errors. The database takes one write at a time, so the others wait.
Six at once does make reading faster. Expected times on production:

| Run | Expect | Based on |
|---|---:|---|
| Dry run, or a rerun with nothing to write | 2 min | Measured on production, Dec 15: a dry run took 1 min 39 s (episodes are now read six at a time) |
| Cutover, after a fresh WordPress import | 5 min | Estimate: 2 min, plus 2.7 s a changed link or Last Call, 4 s a changed episode and about a minute a new one with its links |
| The final Sheet, before cutover (below) | 50 to 60 min | Estimate: 1,077 records at the rehearsal's 2.7 s (staging took 3.5 s each) |
| Everything from empty | 3 h 45 min | Estimate: 4,400 records at 2.7 s, plus 20 min for episodes and images |

### The final Sheet, before cutover

To keep cutover day short, import the final Sheet first, on the same Dec 15 data
so nothing else changes: step 1, then this in place of steps 2 to 4, then steps
5 and 6.

```bash
IN=~/aph-wp-import/2026-12-15
OUT=~/aph-wp-import/$(date +%F)-sheet && mkdir -p "$OUT"
node import/stage.ts "$IN/d1.sqlite" --media "$IN/wrangler-state/v3/r2"
```

Expect 2 episodes "would update" (#82 and #153) and 2 files uploaded. The rest
depends on the Sheet:

| In the Sheet | Links "would update" | Last Calls "would create" | New people |
|---|---:|---:|---:|
| The AI pass's 721 rows | 722 | 355 | 0 |
| Also the 19 high-confidence Ys it left to Tim | 741 | 368 | 13 |

Read the names in the line "last calls the sheet doesn't list":
a misspelled guest would be there. In step 6 use
`--source-label "WordPress import of 2026-12-15"`.

## Episode search, once

Any time before launch (Tim): in the production admin, Content Types → Episodes →
under Features, tick **Search** and save. Straight after, `/search/?q=attribution` must
show #28, "Attribution!", first. If it doesn't, untick Search, save, tick it and save
again (docs/decisions/0003-site-search.md). Until that is done, `/search/` says search
isn't working.

The promote on Dec 16 unticked the box: `schema/2026-12-15-episodes-searchable-fields.sh`
does that on its first run, because the box was ticked with no index behind it. It is
recorded as applied and won't run again. The imports keep the index current; nothing to
redo after them. The promote, `transform.ts` and `pages.ts` check search before and after,
and stop with an error if it worked and no longer does. To check it yourself, with
`EMDASH_HEADERS` set as in step 5 of the import: `node site/scripts/check-search.ts $PROD`.

## Backups

Decision: `docs/decisions/0008-backups.md`. Every night at 4:30 AM Eastern the Mac Mini
copies the database and the media files to a private folder in Tim's Google Drive
(`backup/backup.ts`). Whatever failed is tried again every hour, and Tim gets one Slack
message a day. Leave EmDash's own backups off (Settings → Backups), and don't use "Back up now":
they run out of memory, and on the schedule they take the publishing job down with them.

**Set it up** (also on a new Mac, after cloning the repo; it needs Node 22.18 or later, and no `npm install`):

1. In Cloudflare: Manage account → Account API tokens → Create token → Custom token,
   named `aph-backup`, with Account permissions **D1: Read** and **Workers R2 Storage: Read**
   and nothing else, for the Analytics Power Hour account.
2. In Terminal. It asks for the token; paste it there, nowhere else:

   ```bash
   security add-generic-password -a aph -s aph-backup-token -U -w
   ```

   A new Mac also needs `aph-sticker-slack-webhook` in the keychain, for the Slack message.
3. In My Drive, make a folder `APH website backups`. Share it, as Viewer, only with
   your own other Google account, the one Claude's Drive connector uses: the weekly check
   needs it. Share it with nobody else.
4. From the repo's main folder, a first backup by hand, with the folder's real path
   (drag the folder into Terminal to get it):

   ```bash
   node backup/backup.ts --to "<folder>"
   ```

   If macOS asks whether Terminal or node may use files in Google Drive, allow it.
5. Turn on the nightly one:

   ```bash
   node backup/backup.ts --to "<folder>" --install
   ```

   It makes a full backup again at once (do this after 4:30 AM): macOS asks separately for a
   job it starts itself, so allow "node" into Google Drive, and check that the log then has a
   `database:` and a `media:` line. The Mini's checkout must be on main. Run it again if the folder, the repo or Node moves. `--uninstall` turns it off. The log
   is `~/Library/Logs/aph-backup.log`.

**Check it once a week**, in Google Drive in the browser, not on the Mini: the newest file in
`database/` is from today or yesterday. Claude does this with its Monday check of the
packages. The script can't tell whether Drive uploaded the file, and some failures send no
message: the Mini off, the keychain locked, Node or the checkout broken.

**Restore:**

- *A bad edit or script, noticed within 7 days:* D1 Time Travel, as above. It takes back
  everything saved since.
- *Something older, or one record:* unpack a copy and look in it (never in the Drive folder):

  ```bash
  (umask 077; gunzip -c "<folder>/database/aph-production-2027-01-05.sqlite.gz" > /tmp/aph.sqlite)
  sqlite3 /tmp/aph.sqlite "SELECT title FROM ec_episodes WHERE episode_number = 314"
  ```

- *One image:* it is in `media/` under its storage key (an earlier version, if the file changed,
  ends in `.replaced-` and a date). Upload it again in the admin.
- *The whole database*, into a new one. From `site/`:

  ```bash
  export CLOUDFLARE_API_TOKEN="$(security find-generic-password -s aph-cloudflare-production-token -w)"
  npx wrangler d1 create <new database>
  node ../backup/restore.ts --from "<copy>" --sql /tmp/aph-restore.sql
  npx wrangler d1 execute <new database> --remote --file /tmp/aph-restore.sql
  node ../backup/restore.ts --from "<copy>" --compare <new database's id>
  unset CLOUDFLARE_API_TOKEN
  ```

  The last one reads it back: "all N tables are the same". Then put the new name and id in
  `site/wrangler.jsonc` (a PR) and deploy. Search needs nothing: the SQL fills its index.
  The Free plan allows 100,000 row writes a day, index entries included, so a full restore
  may need the paid plan ($5) for a month. Delete `/tmp/aph*` afterward: personal data.
- *The media bucket:* make it (with the token as above), then upload what it lacks (try `--dry-run` first):

  ```bash
  npx wrangler r2 bucket create <bucket>
  node ../backup/restore.ts --from "<copy>" --media "<folder>/media" --bucket <bucket>
  ```

- *The Cloudflare account:* all of the above in a new one, with `account_id` changed in
  `site/wrangler.jsonc` first, then the secrets (`docs/credentials.md`) and DNS.

## Publishing an episode (#11)

Tim only, on the Mini, from the main checkout on main (`git pull` first). The bundle
format and what a run does: `publish/README.md`. Why the script may write content:
decision 0005. It reads its credentials from the keychain itself
(`aph-production-emdash-media-token` and `aph-cloudflare-production-token`; on staging
the staging items), so nothing needs exporting. Once per database, before the first
run: `schema/2026-12-20-create-publish-records.sh` (the write records' table) and
`schema/2026-12-22-episode-columns.sh` (the admin lists' episode columns); on
production `npm run deploy:production` runs both, and the script refuses to run without them.

```bash
node publish/episode.ts ~/APH/episodes/314-the-slug --site production --dry-run
node publish/episode.ts ~/APH/episodes/314-the-slug --site production
```

- The dry run reads only: it shows what would change and the completeness check on
  what the site would hold. Then the real run asks for `publish 314`, prints a restore
  point, writes, checks, and schedules it (all pass) or leaves it a draft (with what is
  missing).
- Preview it in the admin (Episodes → the episode → Preview). Edit it there if needed,
  draft or scheduled, and only save (autosave counts): the scheduled publish takes the
  latest saved edits (staging, Dec 21: 9315 went live at 1:05 AM with the title Tim had
  changed in the admin and only autosaved), and later runs keep admin edits. Changing it
  in the bundle and rerunning works too.
- **Never click "Publish now" or "Publish changes" on an episode before its release
  time** (scheduled, or a draft). Either publishes it at once and drops the schedule;
  a dialog that says it "publishes immediately" or will be "visible on the site
  immediately" is the sign to cancel (staging, Dec 20: 9313, scheduled for Dec 29, went live when Tim
  published a slug change). If it happens, the script's next run says so in a banner.
  To undo: unpublish it in the admin, then rerun with `--reschedule`. Unpublishing alone
  keeps the early publish date, which would date the page (and its address) by the
  mistake; the script clears it before scheduling (tested on staging, Dec 20).
- Rerun as often as needed: a rerun with nothing new changes nothing.
- It also fills in the episode columns of the admin's Links and Last Calls lists, on the
  records it writes. After changing the episode's title or date in the admin, rerun this
  or see "Refresh the episode columns" below.
- `--draft` keeps it a draft this run (and takes it off the schedule); to hold a scheduled one
  across runs, unschedule it in the admin instead (a draft the script made stays one only
  with `--draft` on each run); `--at 2027-01-05T06:05:00Z`
  sets another time, kept for later runs until `--at default`; `--reschedule` lets the
  script set the status again after it was changed in the admin (unscheduled, or
  scheduled for another time: that hold stays until then, even if a check fails, in
  which case the run ends with the failures in a banner and exit code 1); `--force <name>` overwrites
  an admin edit.
- A rerun that writes anything to a scheduled episode takes it off the schedule first
  and schedules it again at the end, so a run that stops partway leaves a draft (it
  says so), not half an update going live. Run it again once the error is fixed.
- The write record, row `episode-314` of `publish_records` in the site's D1 database, is
  how the script knows the episode is its own. A restore point takes it back with the
  content; don't delete it.
- On release morning: the episode page, `/episodes/` and the home page show it, and in
  the admin it is Published. EmDash logs only a failed scheduled publish, so there is
  no "published" line to look for.
- To undo a run: `npx wrangler d1 time-travel restore aph-production --bookmark=<printed>`
  from `site/`, with `CLOUDFLARE_API_TOKEN` from `aph-cloudflare-production-token`. It
  rolls back the whole database to that moment: topic submissions and sticker requests
  made since are lost too, so prefer fixing by hand in the admin. An uploaded image stays in R2.

### Rehearsal on staging (by Dec 30)

Test entries are numbered 9313 and up, so they can't collide with real episodes. Use
#313's material (its audio URL, notes, image, transcript) as the content. Each step
with `--site staging`:

| Step | Expect |
|---|---|
| Before anything: a restore point, then `schema/2026-12-20-create-publish-records.sh aph-site-staging` (from `site/`), twice | The table under "after"; the second run shows it under "before" too, unchanged |
| Shell bundle (number 9313, slug, working title, release date, guests, sponsors): dry run, then run | A draft; guests and sponsor link made; the check fails on audio, image, notes and so on |
| Change the working title and add a guest in the admin | |
| Full bundle (same folder, the rest added, new title): run | Title left alone and listed (edited in both); the admin's guest kept; everything else written; all checks pass; scheduled for 1:05 AM Eastern on the release date |
| Preview in the admin | Passed (Tim, Dec 20, on 9313 while scheduled): "Scheduled for December 29, 2026", with the notes, sponsors, the With line and the Last Calls |
| Rerun unchanged | Nothing written |
| Fix a typo in the notes; drop the first show-notes link | Notes updated; links renumbered in place; the last one listed as a leftover; back to draft. Delete it in the admin, rerun: scheduled again |
| Make a Last Call link in the admin without its Episode | The check fails ("links' Episode") |
| In the admin, change only the title of the full, scheduled episode; then fix a typo in the bundle's notes and rerun | Notes updated; title "edited in the admin, kept"; no conflict on show notes, photo credit or transcript; scheduled again |
| Fix another typo in the bundle of the scheduled 9313 and rerun with `--at` 30 minutes ahead (done Dec 20, instead of the evening before its date) | Passed: notes updated, scheduled again; went live on time (5:08 PM Eastern), the live page had the fix and not the old text, and it is dated by its scheduled time |
| 9315, scheduled for Dec 21 1:05 AM: change its title in the admin, let it autosave, don't click Publish (Tim, Dec 20) | Passed: live at 1:05 AM with the new title, no draft left over. Saving in the admin is a safe way to edit a scheduled episode |
| An early publish undone (done Dec 20 on 9313, after "Publish changes"): unpublish in the admin, rerun, then `--reschedule` | The rerun holds it as a draft; `--reschedule` clears the early publish date and schedules it for its release time; the next rerun writes nothing |
| Change the slug of the draft 9314 in the bundle and rerun, twice | First run writes the slug, the second writes nothing; after it goes live the new address works |
| Move a show-notes link of 9313 to the trash in the admin; rerun; then `--force links`; rerun | The first rerun lists it ("removed in the admin") and leaves it; `--force links` brings it back from the trash; the last rerun writes nothing |
| Change 9313's slug in the admin; rerun; then change it in the bundle too and rerun | First rerun: "edited in the admin, kept"; then listed as left alone (`--force slug` would overwrite) |
| Schedule 9313 for another time in the admin, then drop the first show-notes link in the bundle and rerun; put the link back and rerun | First: still scheduled for the admin's time, with "STAYS SCHEDULED … check(s) FAIL" in a banner and exit code 1; then the same time, no banner |
| Unschedule 9313 in the admin; rerun twice; then `--reschedule` | Both reruns leave it a draft; `--reschedule` schedules it |
| #314's audio URL, as soon as Tony uploads it to Libsyn (scheduled, not released), in a dry run | The audio check passes: Libsyn serves a scheduled episode's file before release (on Dec 20 #313's file answered with audio while the Libsyn feed's newest item was still #312; #313 is due Dec 22). If #314's doesn't, check its Libsyn setting ("media files are always available") |
| A bundle that lists a host (e.g. "Moe Kiss") under `guests`: dry run | Refused before anything is written |
| A second test entry (9314) with `--at` 10 minutes ahead | The cron publishes it on time: check `/YYYY/MM/DD/slug/`, the home page, `/episodes/`, a topic and a guest filter, `/search/`, `/sitemap-episodes.xml`, the sponsor box |
| Overnight: a third (9315) with a release date of the next day | Passed: live at 1:05 AM Eastern (Dec 21) with nobody signed in |
| After | Move the test entries, their links, Last Calls and sponsor links to the trash in the admin; check they're gone from search and the sitemap |

Then on production, Jan 3–4: #314's dry run, then the real run, then Tim previews.

## Replacing old transcripts (#20)

`publish/transcripts.ts` replaces the transcripts of imported episodes, a batch at a
time (decision 0007). It may run without Tim once he has approved the batch's
corrections. On the Mini, from the main checkout on main (`git pull` and, in `site/`,
`npm ci` first). It reads its credentials from the keychain itself, the same items as
`publish/episode.ts`.

```bash
node publish/transcripts.ts <batch-folder> --site production --dry-run
node publish/transcripts.ts <batch-folder> --site production
```

The folder holds `batch.json` and one `NNN.txt` per new transcript, in the format of
the bundle's `transcript.txt` (`publish/README.md`):

```json
{
  "format": 1,
  "approved": "Tim, 2026-12-30: corrections for batch 1",
  "episodes": [
    { "number": 90, "replaces": "<fingerprint>", "difference_pct": 93.9, "other_episode": true },
    { "number": 30, "replaces": "<fingerprint>", "difference_pct": 4.6 },
    { "number": 295, "replaces": "<fingerprint>", "fix": [["Moenopoly", "Monopoly"]] }
  ]
}
```

- `replaces` is the fingerprint of the old transcript: the SHA-256 of its lowercase
  letters a to z and digits, first 32 characters. If the site's differs, the run stops.
- `other_episode`: the old transcript was another episode's. `edited_ok`: Tim said a
  transcript edited in the admin may go. `fix`: no `NNN.txt`; the old transcript stays,
  with these whole words replaced.
- Any problem with any episode stops the run before anything is written. A write that
  fails stops the rest. A rerun skips what is done.
- The run adds to the folder: `replaced/<site>/`, the old transcripts, and `log.jsonl`,
  what was written and when. Keep both.
- The script can't tell its own earlier write from an edit in the admin. To replace an
  episode a second time, Tim says so, and it goes in a new batch folder with `edited_ok`.
- To undo one episode, paste its old transcript back in the admin, or restore a revision
  there. To undo a whole batch soon after, use the restore point the run prints.

## Refresh the episode columns (#111)

Tim only, from the main checkout on main (`git pull` first). In the admin, the Links and
Last Calls lists show and sort by each record's episode (`#313: Title` and its date), and
Last Calls also show their links' titles. EmDash can't look these up, so they are copies
on each record ("auto-filled" in the form; don't edit them, a refresh puts them back).
`publish/episode.ts` keeps them right on the links and Last Calls it writes. For
everything else, run this **after changing an episode's title, number, date or schedule in
the admin, or adding or changing a link or Last Call by hand** (trashing, bringing back
from the trash and restoring an old revision count too). An episode going live at its
scheduled time needs no refresh. The first time: after `npm run deploy:production` has
added the fields.

```bash
node publish/refresh-episode-columns.ts --site production --dry-run
```

```bash
node publish/refresh-episode-columns.ts --site production
```

- The dry run lists what would change, with counts. The real run asks for `refresh <count>`,
  prints a restore point, writes, and reads everything back. All 4,400 records take about
  half a minute; a second run writes nothing.
- It writes only the copied fields, by SQL, never an episode or anything the site shows
  (decision 0002, fourth exception). It needs `aph-cloudflare-production-token`, which it
  reads from the keychain itself.
- To find an episode's records, type `#313` or part of its title in the list's search box.
- An empty Episode column means the record has no episode, its episode
  is in the trash, or a refresh is due. A record
  without an episode date shows its updated date in the Date column.
- "Saved changes not yet published": that record gets the old copies back when its changes
  are published. Run it again after that.

## Guests, once (#50)

After the PR that adds the `guests` taxonomy is merged. Takes about 4 minutes.

1. From `site/`, on main after `git pull`: `npm run deploy:production`. It prints a
   restore point, runs `schema/2026-12-19-create-guests-taxonomy.sh` (the taxonomy,
   no terms yet) and deploys the guest filter. Until step 3 the filter has no guests
   to offer and episode pages show none: nothing looks broken.
2. A restore point just before the backfill, from `site/`:
   ```bash
   CLOUDFLARE_API_TOKEN="$(security find-generic-password -s aph-cloudflare-production-token -w)" npx wrangler d1 time-travel info aph-production
   ```
3. From the repository root, in the main checkout (the backfill reads
   `import/.work/raw.db`, the copy of WordPress the cutover import used):
   ```bash
   export EMDASH_TOKEN="$(security find-generic-password -s aph-production-emdash-media-token -w)"
   node import/guests.ts --url https://analyticshour.io --dry-run
   node import/guests.ts --url https://analyticshour.io
   node import/guests.ts --url https://analyticshour.io
   unset EMDASH_TOKEN
   ```
   The last line is a rerun: 0 created, 0 given guests, "hosts taken off as guests: 0",
   "Last Calls made a host's: 0".
   Expect 192 guest terms and about 227 episodes given guests (staging, Dec 19:
   196 and 231 in 3 min 18 s, before hosts were left out), "hosts taken off as
   guests: 0" and 3 Last Calls made a host's (Moe on #51, Val on #136 and #214).
   The rerun: all four numbers 0. It is a one-time run: it skips any
   episode that already has a guest, so a rerun leaves guests edited in the admin
   alone. No other field changes; only the 3 Last Calls are republished.
4. Check `/episodes/?guest=josh-crowhurst` (the seven year-in-review episodes), an
   episode page's "With …" line (on every episode with a guest),
   `/guests/josh-crowhurst/` (to the filter), `/guests/moe-kiss/` (to /about/#hosts),
   `/guests/jim-cain/` (to #200), and #51's
   Last Calls (Moe as Host).

New guests after this are added in the admin (Episodes → the episode → Guests), or by
the publish script (#11) from the bundle.

## Hosts per episode, once (#93)

After the PR that adds the `episode_hosts` taxonomy is merged. Takes about 5 minutes.

1. In the admin's Hosts list, check that no published host has "Active" unticked: they
   would show under Host Emeritus from this deploy on. Then, from `site/`, on main after
   `git pull`: `npm run deploy:production`. It prints a
   restore point, runs `schema/2026-12-31-create-episode-hosts-taxonomy.sh` (the
   taxonomy and its six hosts) and `schema/2026-12-31-hosts-active-label.sh` (the
   label of a host's "Active" box), and deploys. Until step 3 the host filter isn't shown.
2. A restore point just before the backfill, from `site/`:
   ```bash
   CLOUDFLARE_API_TOKEN="$(security find-generic-password -s aph-cloudflare-production-token -w)" npx wrangler d1 time-travel info aph-production
   ```
3. From the repository root:
   ```bash
   export EMDASH_TOKEN="$(security find-generic-password -s aph-production-emdash-media-token -w)"
   node import/episode-hosts.ts --url https://analyticshour.io --dry-run
   node import/episode-hosts.ts --url https://analyticshour.io
   node import/episode-hosts.ts --url https://analyticshour.io
   unset EMDASH_TOKEN
   ```
   The last line is a rerun: 0 given hosts, 325 already have hosts.
   Expect 325 episodes given hosts: Jim 37, Michael 279, Tim 295, Moe 213, Val 56,
   Julie 61. (#314 and #315 are among them; one that isn't on the site by then is listed as
   skipped, the numbers are lower, and its hosts go in its bundle.) The episodes "on the site but not in the file" are those after #315: tick
   their hosts in the admin, or add `hosts` to their bundles. The hosts come from
   `import/data/episode-hosts.json`, which says where each was found; a mistake is
   fixed in the admin (Episodes → the episode → Episode hosts), and a rerun leaves it.
4. Check `/episodes/?host=jim-cain` (#1 to #37, not #200) and
   `/episodes/?host=moe-kiss&host=julie-hoyer&match=all` (only episodes with both).

## Hosts: when one joins or leaves

A host is in two places in the admin: **Hosts** (name, photo, bio: the About page and
the home page) and the taxonomy **Episode hosts** (the names ticked on each episode).

- **Leaves:** Hosts → the host → untick "Active", rewrite the bio if needed, publish. They
  move from "Your hosts" to "Host Emeritus" on the About page ("Hosts Emeriti" when there
  are several) and off the home page. Leave Episode hosts alone: their episodes stay findable.
- **Jim Cain**, who has no entry yet: Hosts → new, with name, sort name "Cain", LinkedIn
  address, photo and bio, "Active" unticked, slug `jim-cain`; publish.
- **Joins:** add them in Hosts first, then in Episode hosts with the same slug. The host
  filter offers them once a published episode has them; without an active entry in Hosts
  it marks them "(emeritus)".
- **To hide a host altogether,** unpublish their entry in Hosts. The host filter still
  offers them, as "(emeritus)", while published episodes have them.

## Sponsors, once

After the first promote that includes `schema/2026-12-16-create-sponsors.sh`, any
time before launch. The rehearsal's episodes are enough: a sponsor's dates come
from its first and last episode.

1. In the admin (Tim): Settings → General, check that the timezone is
   America/New_York, before anyone types a date, and leave it there. The admin turns
   the day you type into a moment in that timezone, and the site reads the day back in
   the same one: changing it later can move a sponsor's first or last day by one.
2. With `PROD`, `EMDASH_TOKEN` and `EMDASH_HEADERS` set as in step 5 of the import,
   from the repository root: `node import/sponsors.ts --url $PROD --dry-run`, then
   without `--dry-run`. Expect 7 sponsors, with the logos that
   `import/data/sponsors.json` names, and 15 Stape links created, then, on a
   second run, 22 left alone. Then `unset EMDASH_TOKEN EMDASH_HEADERS`.
3. In the admin (Tim): check the sponsors, and upload a logo for any that the
   script says has none.

## Sponsors: adding one, and setting an episode's link

For post-production. Everything is in the admin, and nothing needs a deploy.

The site works out who to show: an episode page shows every sponsor whose dates
cover the day the episode came out, and the home page shows the sponsors of the
latest episode. A new sponsor appears there with their first episode, and one who
leaves is gone when the next episode comes out.
Nobody picks sponsors per episode. With two sponsors, odd and even episodes swap
the order, as the audio does.

**Add a sponsor.** Sponsors → Add New.

- **Name**: as visitors should see it. It is also the logo's description for
  screen readers, and it shows in place of the logo until there is one.
- **Logo**: a PNG with a transparent background, at least 500 pixels wide, with
  no empty space around it. It has to read on a light background; if it doesn't,
  tick **Dark box behind the logo** to give it a navy one.
- **Default link**: where the logo goes, unless an episode has a link of its own.
- **First day**: the day of their first episode. The box asks for a time too: pick
  any, it is ignored.
- **Last day**: the day of their last episode; that day still counts. Leave it
  empty while they are a sponsor.
- **Placement**, **Format** and **Segment name** are for our records. The site
  doesn't show them.

Save, then **Publish**. Until it is published, nobody sees it.

**When a sponsor leaves**, fill in **Last day** and publish. Don't delete or
unpublish them: their past episodes would lose the logo.

**A new logo** replaces the old one everywhere, past episodes included.

**Give one episode its own link** (Stape sends a new one for most episodes).
Sponsor links → Add New.

- **Episode** and **Sponsor**: "Add reference", and pick one of each.
- **Link for this episode**: the full address, starting with https://.
- **Slug**: the episode number and the sponsor, such as `314-stape`. The list
  shows it, and it is how you find the link again.

Save, then **Publish**. The episode can still be a draft or scheduled. An episode
without a link of its own uses the sponsor's default link, so there is nothing to
do for those. To change a link, edit the one that is there; if an episode has two
for one sponsor, the newest is used.

### #192, by hand, after the final import

WordPress has #192's show notes, links heading and links list run together in one
paragraph, so the import can't separate them. In the admin:

1. Episodes → #192 → show notes: delete everything after "…regardless of your level
   in your organization." That takes the two sponsor links (ObservePoint and
   Conductrics) with it; don't add those again.
2. Links → Add New, for each of these, with the episode set to #192, then Publish:

| Position | Label | Kind | Link |
|---:|---|---|---|
| 1 | Emilie Schario | | http://emilieschario.com/ |
| 2 | Marketing Analytics Summit. Use promo code APH15 for a 15% discount on tickets! | Event | https://marketinganalyticssummit.com/ |
| 3 | Run Your Data Team like a Product Team by Emilie Schario and Taylor A. Murphy, PhD | Article | https://locallyoptimistic.com/post/run-your-data-team-like-a-product-team/ |
| 4 | APH #189: The Many Hats of the Chief Data Officer with Mai AlOwaish | Podcast | /2022/03/22/189-the-many-hats-of-the-chief-data-officer-with-mai-alowaish/ |
| 5 | Thanks for the Intro, Moving You to BCC by Claire Carroll | Article | https://clrcrl.com/2022/03/05/moving-you-to-bcc.html |
| 6 | There is No Such Thing as a "Non-Technical" Data Analyst by Emilie Schario | Article | https://blog.getdbt.com/there-is-no-such-thing-as-a-non-technical-data-analyst/ |
| 7 | Twitter thread with discussion of statistics in data science | | https://twitter.com/tunguz/status/1506657625026760705 |
| 8 | Locally Optimistic | | https://locallyoptimistic.com/community/ |

3. Last Calls → Add New, for each of these four (from the review Sheet), with the
   episode set to #192, then Publish. Then pick it as that link's Last Call and
   publish the link again: until then the page shows the link as an ordinary one. The
   timestamp sets the order on the page.

| Link | Name | Role | Timestamp |
|---:|---|---|---|
| 5 | Emilie Schario | guest | 0:55:42 |
| 6 | Moe Kiss | host | 0:56:36 |
| 7 | Tim Wilson | host | 0:58:18 |
| 8 | Michael Helbling | host | 1:00:00 |

## Listener reviews: adding, changing or hiding one (#14)

Everything is in the admin, and nothing needs a deploy. The home page shows
three reviews above the hosts, and the next three when an episode comes out. With
15 reviews, that is five episodes before one comes back. It shows none until
three are published and active.

**The first 15, once** (Tim), after the promote that creates the Reviews list. From
the repository root, with `npm ci` done in `site/` (the promote does it):

```bash
node import/reviews.ts --site production --dry-run
node import/reviews.ts --site production
```

The first prints the quotes and writes nothing. The second asks you to type "add 15",
then publishes them.

It reads the words from Apple's review feeds. A rerun leaves alone every review
that is in the list or its trash, your edits included. If it says that a review is
gone or has changed, it has written nothing: take that review's line out of
`import/data/reviews.json`, or choose its words again, and rerun.

**Add one.** Reviews → Add New.

- **Quote**: the listener's exact words, up to about 35, without quotation marks
  (the page adds them). Where you leave words out between two passages, put "…". Don't fix or
  reword.
- **Reviewer**: the name the review was posted under.
- **Where it was posted**: Apple Podcasts, unless you change it.
- **Year** shows after it: "Apple Podcasts · 2021". **Country** is for our
  records; the site doesn't show it.
- **Active**: untick to hide a review without deleting it.

Save, then **Publish**. Reviews take their turns in the order they were added.
Adding or hiding one can change which three are showing now.

## Launch checklist

In this order (done Dec 18, ahead of #313; decisions README):

1. Final import (above) against production; the old-URL check passes, and
   `/search/?q=attribution` shows #28 first (see "Episode search, once").
   `/sitemap-episodes.xml` lists the episodes. The home page shows the current
   sponsors with their logos (see "Sponsors, once"). Then fix #192 by hand (below);
   another run of `transform.ts` would undo it.
2. Attach analyticshour.io to `aph-site-production` as a custom domain,
   removing its WordPress A record as you do. Replace www's WordPress A record
   with a proxied record (AAAA `100::`) so the www Redirect Rule (setup step 7) answers it. The site is public from here, still with
   `FORM_WEBHOOK_TEST` "true": keep steps 2 to 4 short.
3. Move the admin to analyticshour.io before workers.dev goes away (Tim, the
   only admin until step 9):
   - Settings → General → "Change domain" to https://analyticshour.io. It checks
     the domain answers, so it fails until step 2's domain and certificate are
     active: wait and retry. Skip its "Email all users?" offer: production has
     no email provider, so it can't send. Invite and sign-in links use the new domain from then on.
   - Signed in at the workers.dev address, use "Continue on analyticshour.io"
     to add a passkey there (a passkey only works on the host it was made on),
     then sign in on analyticshour.io to confirm. Admins use analyticshour.io, not www.
4. Merge the launch PR: in `env.production.vars`, `FORM_WEBHOOK_TEST` "false" and
   `TURNSTILE_HOSTNAME` without the workers.dev host; `workers_dev: false` in
   `env.production`, and in `site/scripts/deploy-production.sh` `SITE_URL`
   https://analyticshour.io and `ACCESS_EXPECTED=0`. Also `$OUT/old-uploads.json` as
   `site/src/data/old-uploads.json`, if the final import said it differs.
5. From `site/`, `npx wrangler secret list --env production` (names only): if it
   fails, sign in with `npx wrangler login` first. Then `npm run deploy:production`.
   The Turnstile keys are already the real ones (setup step 6).
6. Remove the Cloudflare Access application for the workers.dev address (the
   deploy turned that address off).
7. The rate-limit rule (see "Rate limits" below), now that analyticshour.io
   goes through Cloudflare. Then check again that Tim can sign in on analyticshour.io, and that
   https://www.analyticshour.io/about/?x=1 redirects (301) to
   https://analyticshour.io/about/?x=1. The addresses in `/sitemap-episodes.xml`
   start with https://analyticshour.io. Old addresses redirect: from `site/`,
   `EMDASH_HEADERS="X-Check: 1" node scripts/check-episode-routes.mjs --url https://analyticshour.io`
   ends with "all checks passed" (it insists on a header; any will do now that Access
   is off). The rate-limit check in "Rate limits" below.
8. One real Propose a Topic submission; confirm it reaches the Topic Manager and
   contact@. Run `npx wrangler tail --env production` (from `site/`) in another
   terminal first: if the form refuses it, a `[topic-form]` line says why (no
   line: the widget gave no token, so check its site key and hostnames). The
   Turnstile check accepts only tokens from `TURNSTILE_HOSTNAME` (wrangler.jsonc).
   Then one real sticker request at /request-a-sticker/: Tim gets the Slack DM
   "New sticker request" with a link, the list at /sticker-requests/ shows it
   (signed in as an admin), and Delete removes it. The form's log lines (a
   refused request, a failed Slack message) are tagged `[request-a-sticker]`;
   the list's `[sticker-requests]`.
   **Close the Google Form** (Google Forms → Responses → "Accepting responses"
   off). Keep its responses: they're Tim's.
9. Invite Michael in the admin on analyticshour.io and DM him the link (no
   email provider: the admin shows it). The link expires after 7 days.
10. Put a link to an episode and one to the home page in a share checker (LinkedIn
    Post Inspector): each shows a picture.
11. The day after launch, check that Web Analytics shows visits. If it shows none,
    switch to the site's own script: in the dashboard, Web Analytics → Manage site →
    "Enable with JS Snippet installation", and the token from the snippet shown
    there as `WEB_ANALYTICS_TOKEN` in `env.production.vars` (a PR, then the promote).


### Request a Sticker, once (#75)

Before the promote that ships it: the Worker secret `STICKER_SLACK_WEBHOOK_URL`
(above). The promote creates the table (`schema/2026-12-17-create-sticker-requests.sh`).
After it, while production is still behind Access, the form and the list need
no content: both are code pages.

- The FAQ's sticker answer links to the old Google Form; the site sends that
  link to /request-a-sticker/ (`currentHref` in `site/src/utils/links.ts`).
  Tim changes the FAQ's words "this Google Form" and its link in the production
  admin, by hand.
- The Google Form is closed at launch step 8. Its responses stay: they're Tim's.
- The list is at /sticker-requests/, for admins only. Delete a request when
  its sender asks. A deleted request is gone from the site at once. Older copies
  still have it for a while: D1 Time Travel for 7 days, the nightly backups for 30
  (and then Google Drive's trash, for up to 30 more).

### Link check, once (#18)

The promote that ships it creates its tables (`schema/2026-12-28-create-link-checks.sh`)
and its cron. Nothing to set: the Slack DM uses `STICKER_SLACK_WEBHOOK_URL`. The
first check starts on the 1st of the month (UTC), or within minutes of a deploy up
to the 20th; the page at /link-check/ (signed
in as an admin) says how many links are left. Its log lines are tagged `[link-check]`.

The day after it starts, check in the dashboard (Workers & Pages → aph-site-production →
Settings or Metrics → Cron events) that the `1-59/2 * * * *` runs succeed. If many
end with "Exceeded CPU Limit", set `LINKS_PER_RUN` to 1 in
`site/src/utils/link-check.ts`: the check then takes about five days instead of
three. To stop the check, take its cron out of `env.production` in
`site/wrangler.jsonc` and deploy; `site/test/link-check.test.ts` expects it there.

### Michael's sign-in (decided Dec 14)

Michael accepts no invite on production until after cutover. Launch step 9:
Tim invites him on analyticshour.io and sends him the link in a DM. Until then
Tim is the only admin, so launch step 3 needs only Tim.

Why: production has no email provider (no SMTP at launch; post-launch
issue #70), so invites give a link to pass on by hand and there are no magic or
recovery links. A passkey only works on the host it was made on, and EmDash
refuses a second invite for an address that already has a user (an accepted
invite creates the user; an unaccepted one blocks nothing). An invite made on
analyticshour.io after cutover avoids all three.

## Rate limits

One Cloudflare rate-limit rule on the analyticshour.io zone, for `/search/` (each
search runs a query) and the Propose a Topic page. It only sees traffic through
the zone, so it does nothing until launch step 2; the workers.dev address is never
covered.

The zone is on the Free plan (checked Dec 17), which allows one rate-limit rule,
counted per IP, over 10 seconds, blocking for 10 seconds, matching on the path
only: not on the request method. So both pages share one rule, and the form page
counts views as well as submissions. 5 requests in 10 seconds is about 30 a
minute. Turnstile already stops automated submissions; this rule stops one
address hammering search or the form. Two rules with their own limits (30 a
minute for search, 5 a minute for the form) need the Pro plan; counting only
POSTs needs Business.

Dashboard (Tim), zone analyticshour.io:

1. Security → Security rules → Create rule → Rate limiting rules.
2. Rule name: `Search and Propose a Topic`.
3. If incoming requests match: Field "URI Path", Operator "is in", values
   `/search/`, `/search`, `/propose-a-topic/`, `/propose-a-topic`. Then "And",
   Field "Verified Bot", value off. "Edit expression" should then show
   `(http.request.uri.path in {"/search/" "/search" "/propose-a-topic/" "/propose-a-topic"} and not cf.client.bot)`.
   Verified bots are left out so that Google recrawling old addresses that led to a
   search (the 196 `/guests/<name>/` pages did until Dec 20) isn't blocked and doesn't
   slow its crawl of the whole site. The exception stays.
4. With the same characteristics: IP (the only choice).
5. When rate exceeds: Requests `5`, Period `10 seconds`.
6. Then take action: Block. Duration: `10 seconds`.
7. Deploy. The rule is listed as active.

To check it (launch step 7): about ten quick searches from one browser (Cloudflare
counts approximately, per data center); one of them shows Cloudflare's block page
(HTTP 429), and searching works again about 10 seconds later. Security → Analytics
→ Events lists the block under the rule's name.

Scripts that search the site count too: `scripts/check-search.ts` (run by the
promote around every schema script, and by the imports) waits out a 429 before
asking again. Anything new that searches the site in a loop has to space its
requests out the same way; a header can't exempt it on this plan.
