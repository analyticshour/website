# Episode import (issue #12)

Moves WordPress episodes into the `episodes` collection in two steps. It can be rerun any time, including at cutover, and a rerun changes nothing that is already right.

1. **Stage** (`stage.ts`): copies the raw WordPress import (a database produced by EmDash's WordPress importer) to `import/.work/raw.db`. The source file is only read, never written.
2. **Transform** (`transform.ts`): maps every post to an episode and writes it through EmDash's own content API, never raw SQL. It writes `reports/episodes-<date>.md`.

A localhost `--url` uses the dev bypass. Any other URL needs two environment variables, as the schema scripts do; both are read from the environment only and never printed:

- `EMDASH_TOKEN`: an API token with `content:read`, `content:write` and `schema:read`.
- `EMDASH_HEADERS`: newline-separated `Name: Value` pairs sent with every request, e.g. the Cloudflare Access service-token headers.

Before reading or writing any episode, `transform.ts` checks the target's episodes collection: every field the import writes (including `title`) must exist and SEO must be enabled. Otherwise it stops with an error and writes nothing. This runs with `--dry-run` too. Use `--dry-run` first against any non-local site.

## Requirements

- Node 22.18 or later: the scripts are TypeScript run directly, using `node:sqlite`.
- `npm install` in `site/`. The transform uses the `emdash` package's client from `site/node_modules`.

## Run it

From the repository root:

```bash
# 1. A fresh local site booted from site/seed/seed.json (in its own terminal)
cd site && rm -rf .wrangler/state && npm run dev
curl -s "http://localhost:4321/_emdash/api/setup/dev-bypass?content=0"   # local dev setup, no token
cd ..

# 2. Stage a copy of the raw import: the database of a scratch EmDash site that
#    ran EmDash's WordPress importer (today: the Dec 11 export, backed up below;
#    the older spike backup is ~/aph-spike-backups/data-2026-11-30.db)
node import/stage.ts ~/aph-spike-backups/wp-import-2026-12-11/d1.sqlite

# 3. Transform; run it twice: the second run should report every episode "unchanged"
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
| `--dry-run` | off | Map and compare only; write nothing to EmDash |
| `--report` | `import/reports/episodes-<today>.md` | Where to write the report |
| `--stale-note` | none | A note to flag in the report's Skipped section (repeatable) |
| `--source-label` | none | What the staged raw import is, for the report's first line |
| `--compare` | none | An older staged raw import: adds a "Changes vs …" section (both sources through the same mapping; random Portable Text keys and media IDs ignored) |
| `--compare-label` | the file name | Name for the older source in that section |
| `--compare-note` | none | A note added to that section (repeatable) |

Set `NODE_NO_WARNINGS=1` to hide Node's "SQLite is experimental" warning.

## How a rerun stays idempotent

Each episode is looked up by slug. If it's missing, the transform creates it. If it exists, the transform compares every field plus the SEO description, status, published date and scheduled time, and writes only the ones that differ. Stored values that the source no longer has are cleared. Portable Text block keys come from the source, so unchanged content compares equal.

## Mapping rules

Source: `ec_posts` in the raw import, one row per WordPress post. Raw HTML blocks the WordPress importer left unconverted (#161 and the #110 rebroadcast, where stray `<!-- wp:... -->` comments sent the post down its "keep as HTML" path) are first converted with the importer's own `htmlToPortableText` (`lib/html-blocks.ts`), so they follow the same rules as every other episode. The body is parsed by `lib/wp-episode.ts`, copied from the spike and changed in how it finds links lists (see `spike/reports/episode-scan.md` on the `spike/import` branch for the quirks it handles).

| Target | Rule |
|---|---|
| slug | WordPress slug |
| title | WordPress title. "#NNN: ", "Episode #NNN: " and "#NNN - " are stripped from numbered episodes. Bonus and rebroadcast titles are kept as they are (decision of Dec 11) |
| status | Published stays published, with its WordPress publish date. Publish and schedule times are set to 01:05 America/New_York on the WordPress local date (WordPress used a fixed UTC−4), so the admin list's Date column shows the episode date in US Eastern, Central and Mountain time and the URL's UTC date doesn't change (decision of Dec 11). Drafts stay drafts. Scheduled posts are scheduled for their time; one whose time has passed is published at that time, because EmDash only schedules future times (decision of Dec 11) |
| skipped | Drafts with under 1,000 characters of body text. Each is listed in the report (decision of Dec 11) |
| legacy_path | From `data/legacy-paths.json` (322 paths from the live sitemap). Never computed from the date. Posts not in the sitemap get none |
| episode_number | From the title's #NNN. Empty for bonus episodes and for rebroadcasts, whose title carries the original's number (decision of Dec 11) |
| audio_url | First line of the WordPress `enclosure`, with any `media.blubrry.com/<show>/` prefix removed (none in the Nov 30 or Dec 11 data) |
| show_notes | Show-notes column before the first links list, with any notes after it appended. Left out: the links lists with their headings (links collection, later), the photo credit and inline images (media, later). A list counts as a links list when any item has a link and either most items do or it sits right under a heading-like line; other lists (prose like "a simple couple of questions:" followed by a numbered list) stay in the notes. A post can have several links lists |
| photo_credit | "Tim Wilson" for anything published before #151 (2020-10-06), by date (decision of Dec 11). Otherwise the post's photo-credit line(s); if the show notes have none, a credit placed as the last line(s) of the transcript (#159, #160), which is then taken out of the transcript |
| transcript | Contents of the "Episode Transcript" toggle; empty when there is no toggle |
| transcript_source | `legacy_machine` when there is a transcript, otherwise `none` |
| SEO description | Yoast's `seo_description` as-is when it is 200 characters or fewer. Longer values are mostly episode blurbs, so they're left out (empty SEO description) and listed in the report; nothing is truncated (decision of Dec 11, revised) |
| SEO title | Not set: the raw import has no Yoast title |
| featured_image | Not set (media upload is out of scope). The report lists each source image |

Out of scope for Phase 1: guests, tags, episode_type, rebroadcast_of, the links collection, and media (featured and inline images).

## Before running against staging

- Run `schema/2026-12-11-add-episode-title.sh` there first. Episodes need a `title` field.
- Rerun stage and transform from the latest WordPress export if posts changed after Dec 11.
- Use a token with `content:read`, `content:write` and `schema:read`, and run with `--dry-run` first.
- Route check against the site: `EMDASH_HEADERS=... node scripts/check-episode-routes.mjs --url <site>` (from `site/`).
