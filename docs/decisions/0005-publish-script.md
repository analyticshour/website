# 0005: New episodes are written to production by the publish script

Status: accepted · Date: 2026-12-19 · Issue: #11 · Decided by Tim

## Context

Decision 0002 says content is never deployed: episodes, pages and hosts are
entered in the production admin, and the one-time import at cutover is the
exception. From #314 (Jan 5, 2027) new episodes come from the post-production
runbook. Typing each one into the admin by hand is slow and error-prone (#107,
and #192's links without their episode).

## Decision

A second exception to 0002: `publish/episode.ts` writes new episodes to the site
through EmDash's content API, from the runbook's bundle (`publish/README.md`).

Limits:

- It only **creates** episodes, or **updates** one it created, found through its
  own write record (the site's D1 table `publish_records`; Tim, Dec 20). An episode it has no
  record of, or an imported one, it refuses.
- It **never deletes** anything. What the bundle no longer has is listed for
  removal in the admin.
- It **never touches pages** (nor hosts, sponsors or imported episodes; it adds
  guest terms and sponsor links for its own episodes).
- It writes through the content API, except the **episode columns** of the
  admin's Links and Last Calls lists (`episode_label`, `episode_date`,
  `link_titles`; Tim, Dec 21; #111). Those it copies by SQL onto the links and
  Last Calls its record names, at the end of each run, with the code
  `publish/refresh-episode-columns.ts` uses (0002, fourth exception). They are
  left out of the write record's hashes, so neither script's copies ever count
  as an edit made in the admin.
- It takes a **restore point** (D1 Time Travel bookmark) before writing.
- **Only Tim runs it.** On production it asks for a typed confirmation, so it
  needs a terminal.

The bundle is a working copy; EmDash is the final home. Episodes are a **draft
by default**. After writing, a completeness check runs on what the site holds:
title, number, audio URL (reachable), featured image, photo credit, SEO
description (under 160 characters), show notes, transcript, publish date, sponsors, and every
link's Episode set. All pass: scheduled for 1:05 AM Eastern on the release date.
Any fail: it stays a draft and the check lists what is missing. Except (Tim,
Dec 20): an episode Tim scheduled in the admin himself stays scheduled; the run
ends with the failures in a banner and exit code 1, for him to fix or unschedule.
`--draft` keeps it a draft regardless.

It works in stages: a key the bundle leaves out is left alone, so an early run
can create a shell (working title, guests, release date, sponsors) and a later
one fill in the rest. Edits made in the admin are kept: the record holds what
the script last wrote, and a field or record changed in the admin since is
never overwritten without `--force`.

## Consequences

- `import/transform.ts` is not rerun on production (already so since cutover);
  it would not know these episodes.
- Losing the write record means the script won't update that episode again.
  It lives in the site's D1 database with the content it describes, so a restore
  point takes both back together, and D1 Time Travel covers it (EmDash's own
  backups don't).
- The bundle is untrusted input: fixed file names, no links out of the folder,
  an HTML allowlist, checked image types.
