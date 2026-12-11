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

Scripts call the API through the `emdash` package's own client (token from
`EMDASH_TOKEN`, headers from `EMDASH_HEADERS`), as
`schema/2026-12-11-episodes-admin-layout.sh` does. Keep `seed.json` in step.

## How to run a schema script

1. Back up the preview database (SQLite: `sqlite3 data.db ".backup 'x.db'"`
   while running; D1: an export or Time Travel bookmark).
2. Run the script against preview, then check the admin, the affected pages
   and `emdash types`.
3. Back up production the same way, then run the same script against it.
4. In the PR, note which environments ran it and when.
