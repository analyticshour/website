# 0001: Schema changes go through reviewed scripts in PRs

Status: accepted · Date: 2026-11-30

## Context

EmDash keeps collections and fields in the database, not in code. The seed
file only applies to an empty database on first boot, so editing it changes
nothing on a running site. Schema edits made in the admin panel take effect
immediately, leave no review trail, and are hard to repeat exactly on a second
environment. The `emdash schema` CLI commands are not idempotent, and
`remove-field` deletes the column and its data.

## Decision

- Each schema change is a dated script in `schema/` (`YYYY-MM-DD-what.sh`),
  reviewed and merged in a PR. No schema edits in the admin panel on preview
  or production.
- Scripts take the site URL as their only argument and read the token from
  `EMDASH_TOKEN`, never `--token` or a file. Use a token with only the
  `schema:read` and `schema:write` scopes.
- Scripts stop on the first error, print the schema before and after, and
  skip a change that is already applied, so a rerun is harmless.
- The same PR updates the seed (`emdash export-seed`) and generated types,
  so a fresh environment boots with the model the code expects.
- Order: an additive change (new optional field) runs before the code that
  uses it is deployed. For a removal, deploy code that stops using the field
  first, then remove it.

## Exception: collection settings the CLI can't set

As of emdash 1.7.1, the CLI can't set a collection's `supports` or
`urlPattern`, and can't change any setting of an existing collection. For
these settings only:

- `seed.json` holds the full definition, so a fresh database boots with it.
- On an existing database, set them once in the admin's Content Types
  screen, matching `seed.json` exactly.
- The PR records which environment was changed and when.

Field changes still go through scripts.

## Settings the API can change (scripted)

Field order, the admin list columns (`admin.listColumns`) and the list's
Date column (`dateField`) are not in the CLI either, but EmDash's schema
API can change them on an existing collection, so they go through scripts
like field changes, not the admin:

- Field order: `POST /_emdash/api/schema/collections/{slug}/fields/reorder`
  with `{"fieldSlugs": [...]}`. Always send every field: unknown slugs are
  ignored and unlisted fields keep their old position.
- List columns: `PUT /_emdash/api/schema/collections/{slug}` with
  `{"admin": {...}}`. This replaces the whole `admin` object, so merge into
  the current one.
- Date column: `PUT /_emdash/api/schema/collections/{slug}` with
  `{"dateField": "publishedAt"}` (or a datetime field's slug).
- A field's label: `PUT /_emdash/api/schema/collections/{slug}/fields/{field}`
  with `{"label": "…"}` (`schema/2026-12-31-hosts-active-label.sh`).
- Reference fields (added Dec 12): the CLI's `add-field --type reference`
  can't name the target, and the server refuses a reference field without
  one. `POST /_emdash/api/schema/collections/{slug}/fields` with
  `{"type": "reference", "validation": {"targetCollection": "episodes"}}`
  creates the field and the relation behind it. A field on the target that
  reads the other end binds to that relation by its slug:
  `{"validation": {"relation": "links_episode", "relationSide": "child",
  "multiple": true}}`. Content writes reference values through the content
  API's `references` property, not `data`.
- Select choices: the same fields endpoint with `{"type": "select",
  "validation": {"options": [...]}}` (or `multiSelect`). The CLI can create a
  select but can't set its choices.
- Changing a select's choices when entries hold values that are leaving:
  widen the choices to old + new, rewrite the stored values through the
  content API, check none is left, then narrow to the new list. The content
  writes need a second token with `content:read` and `content:write`
  (`EMDASH_CONTENT_TOKEN`), as `schema/2026-12-12-link-kinds-timestamp-added-by.sh`
  does.
- URL fields: `{"type": "url"}` through the same endpoint (the CLI's type
  list doesn't offer it).
- Default values: `{"defaultValue": true}` on the same endpoint. The admin's
  form for a new entry starts with it (`schema/2026-12-12-create-hosts.sh`).
- File fields: the same endpoint with `{"type": "file", "validation":
  {"allowedMimeTypes": [...]}}`. Uploads made through the field are checked
  against this list instead of EmDash's default one, which has no
  spreadsheets (`schema/2026-12-12-add-page-attachment.sh`).
- A field's `searchable` flag: `PUT /_emdash/api/schema/collections/{slug}/fields/{field}`
  with `{"searchable": true}`. A collection's `supports`: `PUT
  /_emdash/api/schema/collections/{slug}` with `{"supports": [...],
  "hasSeo": …}`. Always send `hasSeo` too, or EmDash resets it from the list.
  Turning search on is the one step left to the admin (0003)
  (`schema/2026-12-15-episodes-searchable-fields.sh`).
- A collection without public routes (`"routable": false`) and its admin
  Title column (`"titleField"`): `POST /_emdash/api/schema/collections` and
  `PUT /_emdash/api/schema/collections/{slug}`.

- Taxonomies and their terms: `POST /_emdash/api/taxonomies` and
  `POST /_emdash/api/taxonomies/{name}/terms`. The schema scopes don't cover
  them: the token needs `content:read` and `taxonomies:manage`, which
  `content:write` includes (`schema/2026-12-12-create-topics-taxonomy.sh`).

Scripts call the API through the `emdash` package's own client (token from
`EMDASH_TOKEN`, headers from `EMDASH_HEADERS`), as
`schema/2026-12-11-episodes-admin-layout.sh` and
`schema/2026-12-12-create-links-and-last-calls.sh` do. They follow the same
rules as CLI scripts: check what exists first, stop before changing anything
if an existing field differs, and print the schema before and after. Keep `seed.json` in step.

## Addendum (Dec 14): tables the Worker owns

Some D1 tables are read and written by the site's Worker directly and are not
EmDash collections (first: `topic_submissions`, the Propose a Topic form's
submissions). EmDash's CLI and schema API don't manage them, so:

- Each is created or changed by a dated, rerunnable script in `schema/`
  (`schema/2026-12-14-create-topic-submissions.sh`), reviewed in a PR like any
  other schema change.
- The script takes the D1 database name as its argument (`--local` for
  wrangler dev's database) and the Cloudflare API token from
  `CLOUDFLARE_API_TOKEN` (keychain `aph-cloudflare-d1-token`), never as an
  argument or from a file.
- Otherwise the same rules: stop on the first error, print the table before
  and after, a rerun changes nothing, restore point first, run before the
  code that uses it is deployed.
- They are not in `seed.json`, which holds only EmDash's model. They are
  listed in the production run order in `docs/decisions/README.md` instead.

## How to run a schema script

1. Back up the preview database (SQLite: `sqlite3 data.db ".backup 'x.db'"`
   while running; D1: an export or Time Travel bookmark).
2. Run the script against preview, then check the admin, the affected pages
   and `emdash types`.
3. Back up production the same way, then run the same script against it.
4. In the PR, note which environments ran it and when.
