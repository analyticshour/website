# 0003: Site search: EmDash's index, our own query

Status: accepted · Date: 2026-12-15 · Replaces "EmDash's built-in search at launch"

## Decision

- EmDash builds and updates the search index (SQLite FTS5, the tables
  `_emdash_fts_episodes` and `_emdash_fts_pages`). Its triggers keep the index
  current on every save, `import/transform.ts` included.
- The site reads that index with its own SQL (`site/src/utils/search.ts`).
  Order: episode number, then title or guest, then topic or show notes, then
  transcript. Results show the words around the match.
- Transcripts are searchable at launch.
- Only public episodes are found: published, and their publish date has passed
  (0004).
- One search box, in the header on every page. Results at `/search/?q=…`.
- A rebroadcast is shown under its original when both match. Alone, it is
  listed with its own title, which says "(Rebroadcast)".
- The APH Librarian comes later (#15), for questions in plain language.

## Why not only one of the two

- EmDash's search shows snippets from the title only and doesn't look at
  topics or guests. Its weights can't put "MMM" in the Media Mix Modeling
  episode first; a synonym list can.
- An index of our own would need its own triggers on EmDash's tables, to do
  what EmDash's already do.

## The catch: EmDash's internal tables

The index isn't a public EmDash API, so an upgrade can change it.
`site/test/search.test.ts` builds a database with the installed emdash
version, checks the index's layout and runs the site's queries on it. `npm run
build` runs it first, so a changed layout stops the build, on staging and in
`npm run deploy:production`. If it fails after an upgrade, read the new
`node_modules/emdash/src/search/fts-manager.ts` and fix `search.ts`.

If the index is missing, empty or different on a running site, `/search/` says search
isn't working (HTTP 503) and the Worker logs why, without the visitor's words.

## Turning it on, once per site

A person does this, because EmDash asks for the full admin scope and our
tokens don't have it:

1. `schema/2026-12-15-episodes-searchable-fields.sh` has run.
2. In the admin: Content Types → Episodes → under Features, check that **Search** is ticked (if not, tick it and save). A tick alone proves nothing: on staging it was ticked with no index behind it.
3. Straight away, before any edit or import, check `/search/?q=attribution`: #28, "Attribution!", comes first. EmDash's
   admin says "Saved" even if building the index failed. If #28 isn't first,
   untick Search, save, tick it and save again.

A new site gets the index from the setup wizard, as long as the seed has searchable
fields (episodes had none in `seed.json` until #78).

## Keeping it on (Dec 16)

On production the box came ticked from the setup wizard, with no index behind it, so
episode search had never worked there. The script in step 1 unticks it on its first run,
to leave the admin one step; that happened in the Dec 16 promote. From here on no
script may switch search off unnoticed:

- `site/test/search-stays-on.test.ts` fails if a schema script or an import could switch
  it off. It runs in every build, and in the promote before any schema script. A script
  that is stopped for nothing goes in the test's list, with the reason.
- `npm run deploy:production` checks search before the schema scripts, after each one and
  after the deploy. If it worked and stops working, the promote stops; if it can't be
  checked first, no script runs. The script that did it is already recorded as applied,
  so run the promote again only after an admin has turned search on: the second run
  would deploy with just a note.
- `import/transform.ts` and `import/pages.ts` check it before and after a run, and exit
  with an error if it stopped working. `hosts.ts` and `sponsors.ts` don't touch
  anything searchable.

The last two ask the site, with `site/scripts/check-search.ts`: "attribution" must show
#28 first, and "privacy" must find the Privacy Policy page.

## Notes

- Synonyms (MMM, imposter/impostor, A/B test) are a list in `search.ts`.
- Guests match once the `guests` taxonomy exists (#50). Until then, guest names
  are found in titles, show notes and transcripts.
- What visitors search for is in the page's address. The site doesn't store or
  log it; the privacy policy has to say so before launch (#24).
