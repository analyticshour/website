# Episode import (issue #12)

Moves WordPress episodes into the `episodes` collection in two steps. It can be rerun any time, including at cutover, and a rerun changes nothing that is already right.

1. **Stage** (`stage.ts`): copies the raw WordPress import (a database produced by EmDash's WordPress importer) to `import/.work/raw.db`, and with `--media` that site's media files to `import/.work/media/`. The sources are only read, never written.
2. **Transform** (`transform.ts`): maps every post to an episode, uploads the images episodes use through EmDash's media API, writes each episode through EmDash's content API (never raw SQL), sets each episode's topics, applies the reviewed Last Calls sheet to the links (see Last Calls, below), and writes them as `last_calls` and `links` records. It writes `reports/episodes-<date>.md`.

A localhost `--url` uses the dev bypass. Any other URL needs two environment variables, as the schema scripts do; both are read from the environment only and never printed:

- `EMDASH_TOKEN`: an API token with `content:read`, `content:write`, `schema:read`, `media:read` and `media:write`.
- `EMDASH_HEADERS`: newline-separated `Name: Value` pairs sent with every request, e.g. the Cloudflare Access service-token headers.

For staging, the token is the macOS keychain item `aph-staging-emdash-media-token` (it has all five scopes; the older `aph-staging-emdash-content-token` lacked the media scopes and is revoked). The Access headers come from `aph-staging-access-id` and `aph-staging-access-secret`. Read them with `security find-generic-password -s <name> -w` straight into the environment variables; never print or log them.

Before reading or writing any episode, `transform.ts` checks the target's schema: the episodes collection must have every field the import writes (including `title`) and SEO enabled, the `links` and `last_calls` collections must exist with their references and every kind choice, and the `topics` taxonomy must have every topic. Otherwise it stops with an error and writes nothing. This runs with `--dry-run` too. Use `--dry-run` first against any non-local site.

## Requirements

- Node 22.18 or later: the scripts are TypeScript run directly, using `node:sqlite`.
- `npm install` in `site/`. The transform uses the `emdash` package's client from `site/node_modules`.

## Run it

From the repository root:

1. A fresh local site booted from `site/seed/seed.json`, in its own terminal. The seed
   already has the links and last_calls collections:
   ```bash
   cd site && rm -rf .wrangler/state && npm run dev
   ```
   Then, from `site/` in another terminal, the local dev setup (no token; `?content=0`
   leaves out the seed's topics along with its sample content) and the script that adds
   the topics:
   ```bash
   curl -s "http://localhost:4321/_emdash/api/setup/dev-bypass?content=0"
   ../schema/2026-12-12-create-topics-taxonomy.sh http://localhost:4321
   cd ..
   ```
2. Stage a copy of the raw import: the database of a scratch EmDash site that ran
   EmDash's WordPress importer through the EmDash Exporter plugin, not an .xml upload
   (`docs/production.md`, "The import"; here the Dec 11 one; the older spike backup is
   `~/aph-spike-backups/data-2026-11-30.db`; both are on Tim's MacBook), plus that
   site's media files (its R2 state directory):
   ```bash
   node import/stage.ts ~/aph-spike-backups/wp-import-2026-12-11/d1.sqlite \
     --media ~/aph-spike-backups/wp-import-2026-12-11/wrangler-state/v3/r2
   ```
3. Transform. Run it twice: the second run should report every episode "unchanged":
   ```bash
   node import/transform.ts --db import/.work/raw.db --url http://localhost:4321 \
     --source-label "copy of the Dec 11 WordPress import" \
     --compare import/.work/raw-2026-11-30.db --compare-label "the Nov 30 source"
   ```

To compare with an earlier source, stage that one first and rename the copy (`import/.work/raw-2026-11-30.db` is the Nov 30 one).

Options for `transform.ts`:

| Option | Default | Meaning |
|---|---|---|
| `--db` | `import/.work/raw.db` | Staged raw import |
| `--url` | `http://localhost:4321` | EmDash site origin. Non-local needs `EMDASH_TOKEN` and `EMDASH_HEADERS` |
| `--media-dir` | `import/.work/media` | Staged media files, one per raw-import storage key |
| `--last-calls` | `../design-handoff/last-calls-reviewed.csv` (next to the repository) | The reviewed Last Calls sheet, exported as CSV. Not in the repository. Required: without it the import stops |
| `--dry-run` | off | Map and compare only; upload and write nothing to EmDash |
| `--report` | `import/reports/episodes-<today>.md` | Where to write the report |
| `--stale-note` | none | A note to flag in the report's Skipped section (repeatable) |
| `--source-label` | none | What the staged raw import is, for the report's first line |
| `--compare` | none | An older staged raw import: adds a "Changes vs …" section (both sources through the same mapping; random Portable Text keys and media IDs ignored) |
| `--compare-label` | the file name | Name for the older source in that section |
| `--compare-note` | none | A note added to that section (repeatable) |
| `--media-note` | none | A note added to the report's Media section (repeatable) |

Set `NODE_NO_WARNINGS=1` to hide Node's "SQLite is experimental" warning.

## How a rerun stays idempotent

Each episode is looked up by slug. If it's missing, the transform creates it. If it exists, the transform compares every field plus the SEO description, status, published date and scheduled time, and writes only the ones that differ. Stored values that the source no longer has are cleared. EmDash gives every text block, span and link a new random key on each WordPress import; the comparison leaves those out (`lib/pt-keys.ts`), so a fresh import rewrites only the episodes that really changed. An episode left alone keeps the keys it has.

Links are matched by slug, `<episode slug>--link-<position>`. Each is compared on label, url, kind, position, its episode reference and its status, and written only if one differs. A link that points at an episode but matches none of its records (the source list got shorter, or an editor added one) is listed in the report and left in place, never deleted. One exception: a record made from an old sponsor link (below) is moved to the trash, if its label and url are still the imported ones. A link in the trash keeps its slug, so one that the import wants (again) is restored and brought in line, also if it was trashed by hand.

Topics are compared with the episode's current terms and written only if they differ. The mapping wins: a topic added or removed in the admin is put back by a rerun, as with the other episode fields. A topic change doesn't touch the episode's fields or make a revision.

An episode that is no longer in the source, or was added to `drop_episodes` after it was imported, is not deleted by a rerun: move it to the trash by hand.

Media is matched on content hash (EmDash's `sha1:` of the file's bytes). Before uploading, the transform lists the target's media library; a file whose hash is already there is reused, so a rerun uploads nothing. Each staged file's hash is checked against the raw import's before use, and the upload also asks EmDash to deduplicate. Images compare by the media item they point at (and alt text), since EmDash adds dimensions and placeholders to what it stores.

## Mapping rules

Source: `ec_posts` in the raw import, one row per WordPress post. Raw HTML blocks the WordPress importer left unconverted (#161 and the #110 rebroadcast, where stray `<!-- wp:... -->` comments sent the post down its "keep as HTML" path) are first converted with the importer's own `htmlToPortableText` (`lib/html-blocks.ts`), so they follow the same rules as every other episode. The body is parsed by `lib/wp-episode.ts`, copied from the spike and changed in how it finds links lists (see `spike/reports/episode-scan.md` on the `spike/import` branch for the quirks it handles).

| Target | Rule |
|---|---|
| slug | WordPress slug |
| title | WordPress title. "#NNN: ", "Episode #NNN: " and "#NNN - " are stripped from numbered episodes. Bonus and rebroadcast titles are kept as they are (decision of Dec 11) |
| status | Published stays published, with its WordPress publish date. Publish and schedule times are set to 01:05 America/New_York on the WordPress local date (WordPress used a fixed UTC−4), so the admin list's Date column shows the episode date in US Eastern, Central and Mountain time and the URL's UTC date doesn't change (decision of Dec 11). Drafts stay drafts. Scheduled posts are scheduled for their time; one whose time has passed is published at that time, because EmDash only schedules future times (decision of Dec 11) |
| skipped | Drafts with under 1,000 characters of body text (decision of Dec 11), and the posts in `drop_episodes` in `data/topics.json` (decision of Dec 12; their old URLs redirect in `site/astro.config.mjs`). Each is listed in the report |
| topics | The post's WordPress tags mapped through `by_tag` in `data/topics.json`, plus `by_episode` for its legacy path (decision of Dec 12). Tags mapped to nothing add nothing, and categories are ignored. A tag the file doesn't list is reported as an issue on the episode. The report counts episodes per topic and lists any with none |
| legacy_path | From `data/legacy-paths.json` (322 paths from the live sitemap). Never computed from the date. Posts not in the sitemap get none |
| episode_number | From the title's #NNN. Empty for bonus episodes and for rebroadcasts, whose title carries the original's number (decision of Dec 11) |
| audio_url | First line of the WordPress `enclosure`, with any `media.blubrry.com/<show>/` prefix removed (none in the Nov 30 or Dec 11 data) |
| show_notes | Show-notes column before the first links list, with any notes after it appended. Left out: the links lists with their headings (they become `links` records, below) and the photo credit. Inline images stay in place, uploaded and pointed at the target's media (see featured_image for how they're found), and so does an image's click-through to a file of its own; one that can't be found is left out and listed in the report. A list counts as a links list when any item has a link and either most items do or it sits right under a heading-like line; other lists (prose like "a simple couple of questions:" followed by a numbered list) stay in the notes. A post can have several links lists. The old Ask-Y and Stape paragraphs are left out too (Old sponsor text, below) |
| photo_credit | Rich text (Portable Text). "Tim Wilson" for anything published before #151 (2020-10-06), by date (decision of Dec 11). Otherwise the post's photo-credit line(s) with their links as WordPress has them, utm parameters included; if the show notes have none, a credit placed as the last line(s) of the transcript (#159, #160), which is then taken out of the transcript |
| transcript | Contents of the "Episode Transcript" toggle; empty when there is no toggle. Images as in show_notes |
| transcript_source | `legacy_machine` when there is a transcript, otherwise `none` |
| SEO description | Yoast's `seo_description` as-is when it is 200 characters or fewer. Longer values are mostly episode blurbs, so they're left out (empty SEO description) and listed in the report; nothing is truncated (decision of Dec 11, revised) |
| SEO title | Not set: the raw import has no Yoast title |
| featured_image | The source's featured image, uploaded to EmDash media (only images an episode uses). Found by the raw import's media URL; the few inline images the WordPress importer left at their original `wp-content/uploads` URL are matched by filename, a resized copy (`name-300x168.png`) by its full-size original. Alt text from the media row. Episodes without one get none (the site shows a navy tile). The report lists each image and any that couldn't be found |

| links | Every item of every links list becomes a `links` record with its episode reference, in list order (`position` from 1 within the episode). An item with one link: label = the item's text, url = the link (a link to a WordPress upload, such as a PDF, points at the target's copy of the file). An item with several links ("DFP, Splunk"): one record per link, labelled with that link's own text. An item with no link: kept, url empty, counted in the report. A leading "(Book)" or "[Book]" sets `kind`: the prefix maps by keyword to one of the closed list in `docs/requirements/last-calls-and-link-types.md` (`KIND_RULES` in `lib/links.ts`; Website, Course and Other are left to editors and the classifier pass) and is removed from the label; a prefix that names no kind ("(Google) Data Studio") stays in the label with no kind. With several links only the first record gets the kind. The bare sponsor links of #171 to #201 are left out (Old sponsor text, below), and the links after them keep their positions. The reviewed sheet then sets `last_call` and corrects `kind` (below) |

Out of scope for Phase 1: guests, episode_type, rebroadcast_of.

## Old sponsor text

The site shows sponsors from the `sponsors` collection, so every run leaves their old text out (`lib/sponsor-text.ts`, decision of Dec 16):

- Paragraphs that start "This episode is (also) brought to you by" Prism from Ask-Y or Stape: 42, in #287 to #313. One over 300 characters stays, because something else is run into it. Any other paragraph with "brought to you by" stays and is listed in the report as an issue.
- Links named just "ObservePoint" or "Conductrics" to their home page or the show's page there, in #171 to #201: 53. One that the Last Calls sheet puts in a Last Call stays. Links to their articles and tools stay.

Recast's "Measurement Bite" paragraphs (#280 to #289) stay: they say what the segment covered. In #192 the intro, links heading and links list are one paragraph and it has no link records, so it is fixed by hand after the final import (`docs/production.md`, "#192").

## Last Calls

The reviewed Google Sheet, exported as CSV, is a corrections layer: `lib/reviewed-links.ts` applies it to the links after they are read from WordPress, so every run on every site gives the same result (decision of Dec 12). `row_id` joins a row to a link: `#307-L10` is link 10 of episode #307. Columns are found by name: their order doesn't matter, and columns the import doesn't use (such as `filled_by_claude`) are ignored.

| Column | Rule |
|---|---|
| `Last Call?` | Y: the link belongs to a Last Call. N or blank: an ordinary link |
| `kind_override` | Replaces the proposed kind, on any row. Without it, a Y row takes the proposed kind; an N or blank row takes it only at high confidence (requirements, section 2), otherwise it keeps the kind from WordPress, if any |
| `reassign_to` | Whose Last Call the link belongs to, when it isn't the row's `person`: "Name (host)" or "Name (guest)". Only on Y rows |
| `row_type` | `last_call (no link)` rows are never imported. They only say that a person gave a Last Call, and when |
| `status`, `archive_url`, `added_by` | Stored on links in a Last Call (`last_status`, `archive_url`, `added_by`). The site sends a dead link to its archive copy, or shows plain text when there is none |

- Last Calls are grouped by person, not by `last_call_id`: each person gets at most one per episode, holding every Y link whose `reassign_to` (or `person`, when that is blank) is them. Two rows with one `last_call_id` can go to two people, as in #293.
- Each Last Call with at least one link becomes a `last_calls` record with the giver's name, role and timestamp. Its slug is `<episode slug>--last-call-<n>`, with n from the person's own `last_call_id` in that episode.
- Someone with no `last_call_id` of their own in the episode gets a new Last Call, slug `<episode slug>--last-call-<name>`. So does the person a Y row without a `last_call_id` (a sponsor link) is reassigned to. Its timestamp is that of the Last Call they spoke during; a sponsor link gives none, and the site then lists that person last. The console and the report name everyone who got one, so a misspelled guest is easy to spot.
- `description` is left empty; one written in the admin survives a rerun.
- The import stops before writing anything, and lists every problem, if `reassign_to` is on an N or blank row, a Y row's person can't be read as "Name (host)" or "Name (guest)", a host's name isn't a host anywhere else in the sheet, someone is a host in one row and a guest in another row of the same episode, a value isn't one of the allowed ones, or a row's label or URL is no longer the link at that position in WordPress.
- Changing a Y to N or blank makes the link ordinary again on the next run. A Last Call left with no links stays in EmDash, is listed in the report, and doesn't show on the site.
- The sheet's `proposed_label` column isn't used: labels are as WordPress has them.

## Pages (one-time)

`pages.ts` brings the WordPress pages into the `pages` collection. It is not part of the episode import and reruns of `transform.ts` never touch pages: after this import they are edited in the admin.

The first command is the same as above.

```bash
node import/stage.ts <raw-import.db> --media <r2-state-dir>
node import/pages.ts --url http://localhost:4321 --dry-run
node import/pages.ts --url http://localhost:4321 --report import/reports/pages-<date>.md
```

- Same `--url`, `EMDASH_TOKEN` and `EMDASH_HEADERS` rules as `transform.ts`.
- Run `schema/2026-12-12-add-page-attachment.sh` first; without the `attachment` field the import stops before writing anything.
- A page that already exists is left alone, so a rerun can't undo an edit. Three exceptions: the starter template's placeholder About page is replaced, a page left as an unfinished draft by an interrupted run is published, and the survey page gets its dataset if its `attachment` is empty.
- The survey dataset (.xlsx) is uploaded through the survey page's `attachment` field, whose allowlist accepts it (EmDash's default list doesn't), and attached to the page. The page links to `/survey/listener-survey-2024-data.xlsx`, a route that redirects to whatever file is attached, so nothing depends on an environment's media IDs. To replace the file, change the attachment in the admin.
- It reads the WordPress export, so running it against another site (production) brings the WordPress text, not edits made on staging.
- `--only <slug>` handles one page and leaves the rest (and the survey dataset) unread. To bring a page in again, change its slug and then delete it: a page in the trash keeps its slug, and the import stops with `SLUG_CONFLICT`.
- About's "Your Hosts" section is left out: the page shows the hosts collection there (see Hosts, below).
- Which pages, and their slugs: `PAGES` in `lib/map-page.ts` (`/welcome/` becomes `/about/`). Redirects for moved and dropped pages are in `site/astro.config.mjs`.
- The first heading becomes the page title. Collapsible questions and accordion sections become headings with their text below. Sidebars are left out.
- EmDash's WordPress importer drops iframes, `feed://` links and underlines, and merged some Privacy Policy headings into a paragraph. `REPAIRS` in `lib/map-page.ts` restores them from the live pages (Dec 12); the import stops if a repair no longer fits the source.

## Hosts

`hosts.ts` creates the show's hosts in the `hosts` collection from `data/hosts.json`, with the photos in `site/public/hosts/`. The home page and the About page show the active ones in `sort_name` order, and the About page the others under Host Emeritus.

```bash
node import/hosts.ts --url http://localhost:4321 --dry-run
node import/hosts.ts --url http://localhost:4321
```

- Same `--url`, `EMDASH_TOKEN` and `EMDASH_HEADERS` rules as `pages.ts`. Run `schema/2026-12-12-create-hosts.sh` first; without the collection nothing is written.
- A host that already exists (by slug or name, in any status, including the trash) is left alone, so edits made in the admin survive a rerun. Later changes to `hosts.json` don't reach an existing host either.
- Turning off `active` in the admin moves a host to Host Emeritus on the About page and off the home page (#93). To take one off the site, unpublish the entry.

## Sponsors

`sponsors.ts` creates the show's sponsors, past and current, in the `sponsors` collection from `data/sponsors.json`, and Stape's link for each episode in `sponsor_links` from the tracker Stape keeps (a Sheet, exported as CSV to `../design-handoff/stape-tracker.csv`, next to the repository; `--stape-links` for another path).

```bash
node import/sponsors.ts --url http://localhost:4321 --dry-run
node import/sponsors.ts --url http://localhost:4321
```

- Same `--url`, `EMDASH_TOKEN` and `EMDASH_HEADERS` rules as `pages.ts`. Run `schema/2026-12-16-create-sponsors.sh` and `transform.ts` first: a sponsor's dates are the publish dates its first and last episode have on that site. If one of those episodes is missing there, nothing is written.
- A sponsor or link that already exists is left alone, in any status, including the trash, so edits made in the admin survive a rerun. Later changes to `sponsors.json` or to a link in the tracker don't reach an existing one either. A link made by hand counts as existing, whatever its slug.
- Logos are the PNG files in `data/sponsor-logos/` that `sponsors.json` names (EmDash refuses SVG uploads): made on Dec 16 from the sponsors' own files, with empty edges trimmed, at most 1,000 by 300 pixels. `dark_box` goes with the file: a navy box behind a logo too light for the usual one (ObservePoint's is yellow). A sponsor with no logo gets the one named there and its `dark_box`, also on a rerun, and nothing else about it changes; so a logo taken away in the admin comes back. One that has a logo keeps it.
- Two more exceptions. A draft that has this import's slug and was never published is taken for one that an interrupted run left half done, and is published. And a link in the trash is only recognised by its slug: one made by hand and then trashed is made again if the tracker has that episode.
- A rerun adds links the tracker has gained, for episodes that exist by then.
- The tracker is read by its `Episode #` and `Stape Link` columns. Rows without a link are passed over; a bad address or an episode listed twice stops the import before it writes anything.
- How the site uses all this: `docs/production.md`, "Sponsors".

## Hosts per episode

`episode-hosts.ts` gives the past episodes, up to #315, their hosts (#93) from `data/episode-hosts.json`, whose `_comment` says where they come from. One time; an episode that has a host already is left alone. How to run it on production: `docs/production.md`, "Hosts per episode, once".

## Guests

`guests.ts` gives the imported episodes the guests WordPress had (#50). It reads the
staged raw import (`--db`, default `import/.work/raw.db`), corrected by
`data/guests.json` (terms that aren't guests, a misspelled name, one term that named
two people, and hosts, who are never guests), and gives each episode that has no guest yet the post's guests, creating
the terms it needs. It is a one-time run: an episode that already has a guest is never
touched, so a rerun can't undo admin edits. It never touches another field, and leaves
alone a term renamed in the admin and any episode the publish script made. It also takes
the hosts in `data/guests.json` off as guests where WordPress listed them, and makes their
Last Calls under "guest" a host's (only that field; one with unpublished admin changes is
listed instead). Run `schema/2026-12-19-create-guests-taxonomy.sh`
first. Production: `docs/production.md`, "Guests, once".

```bash
EMDASH_TOKEN=... EMDASH_HEADERS=... node import/guests.ts --url <site> --dry-run
```

## Link Kinds (one-time)

Sets the Kinds Tim reviewed in a Sheet, for links on #250 and later (#110; decision 0002, third exception). Both scripts read their credentials from the keychain (`docs/credentials.md`); the CSVs are in `../design-handoff/`, not in the repository.

1. `link-kinds/export.ts` writes `link-kinds-export.csv`: every link in scope, read from production. It writes nothing else.
2. Tim reviews it in a Sheet (`kind` is the reviewed Kind) and saves that as `link-kinds-reviewed.csv`. Don't run the export again before step 3: the apply compares with it.
3. `link-kinds/apply.ts` writes the Kinds that changed, and one label ("Netflix" on #271), through the content API. It checks both CSVs in full first, skips and lists any link edited since the export, takes a restore point, and reads every link back. A rerun only does what is left.

```bash
node import/link-kinds/export.ts
node import/link-kinds/apply.ts --site production --dry-run
node import/link-kinds/apply.ts --site production
```

Tim runs the last one, in a terminal: it asks for a typed confirmation.

## Listener reviews (one-time)

`reviews.ts` creates and publishes the listener reviews Tim chose (#14) in the `reviews` collection. `data/reviews.json` has each review's id, a hash of its text and which words to use, not the words: the text comes from Apple's review feeds, and a review that is gone or changed stops the run before anything is written. A review already in the list or its trash is left alone. How to run it: `docs/production.md`, "Listener reviews".

For a local test with made-up feeds (`us.json`, `gb.json`, in Apple's shape): `node import/reviews.ts --site local --data <picks.json> --feeds <folder>`.

## Before running against staging

- Run `schema/2026-12-11-add-episode-title.sh`, `schema/2026-12-12-create-links-and-last-calls.sh` and `schema/2026-12-12-create-topics-taxonomy.sh` there first. Episodes need a `title` field, links the `links` collection, topics the `topics` taxonomy. Then run the other `schema/2026-12-12-*` scripts for links and Last Calls, ending with `schema/2026-12-12-last-calls-links-view.sh`.
- Rerun stage and transform from a fresh WordPress import if posts changed since the last one. How to make one: `docs/production.md`, "The import".
- Use a token with `content:read`, `content:write`, `schema:read`, `media:read` and `media:write` (staging: `aph-staging-emdash-media-token`), and run with `--dry-run` first.
- Route check against the site: `EMDASH_HEADERS=... node scripts/check-episode-routes.mjs --url <site>` (from `site/`).

## Old file addresses

`old-uploads.ts` lists WordPress's address for every uploaded file that is in the site's media library, in `site/src/data/old-uploads.json`; the site redirects those addresses to the file. It only reads the site. It asks WordPress for its list of files, so it works only until the domain moves.

```bash
EMDASH_TOKEN=... EMDASH_HEADERS=... node import/old-uploads.ts --url <site>
```
