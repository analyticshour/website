# 0008: Nightly backups outside Cloudflare

Status: accepted · Date: 2027-01-02 · Issue: #136 · Decided by Tim

## Context

EmDash's daily backup builds the whole database in memory. The last one stored is from
Dec 16, so it has probably failed since the import filled the database. From Dec 31 the attempt ran out of
memory every minute, and took down the cron run that also publishes scheduled episodes.
Tim's OK to turn it off came on Jan 2, and the errors stopped within a minute. EmDash
1.8.0 works the same way.

What was left: D1 Time Travel, which is 7 days on Workers Free (our docs said 30, the
paid plan's), and nothing at all for the media files (#136).

## Decision

- The Mac Mini copies **the whole database and every media file** to a private folder in
  Tim's own Google Drive, every night at 4:30 AM Eastern: `backup/backup.ts`, started by
  macOS (launchd). No deploy, no new service, no cost.
- Database copies are kept **30 days**. Media files are added, never deleted.
- EmDash's own backups stay off.
- The Cloudflare token it uses can only read.

## How, and why not otherwise

- **It reads tables page by page** through D1's API into a SQLite file, rather than use
  `wrangler d1 export`. An export blocks every other query while it runs, refuses a
  database with search tables, and in the form that takes them can't be loaded back into D1.
  The price: the copy is made over a minute or so, not in one instant, so an edit saved
  at 4:30 AM may be only partly in that night's copy.
- **A copy counts only when it has been checked:** row counts, SQLite's integrity check,
  published episodes present, and the file read back from the Drive folder.
- **GitHub Actions** would put a key to the production database in GitHub, and its run
  files on a public repo can be downloaded by others. **A second R2 bucket** is in the
  same account. **The paid plan** alone gives 30 days of Time Travel, but doesn't cover
  the media files or losing the account.

## Consequences

- The copies hold personal data: sticker requests' names and home addresses, topic
  submissions, admin accounts. The folder must never be shared. A request deleted on the
  site stays in old copies for up to 30 days, then in Drive's trash for up to 30 more.
- It depends on the Mini being on with Tim signed in. A missed night is made up when it is back.
- A failure sends Tim a Slack message, but a Mini that is off can't. So something else has
  to check now and then that the newest copy is recent.
- The restore is tested on every pull request, on a database made by the installed
  EmDash (`backup/lib/backup.test.ts`).
