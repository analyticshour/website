# 0006: The monthly link check

Decided by Tim, Dec 28, 2026 (#18). Replaces the issue's weekly checks of Last Call links.

## What
- **Every show-notes link of the public episodes, once a month.** Until now only Last Calls had their dead links marked: the December import wrote the check's results to Last Call links only.
- **The site checks them itself,** on a cron of its own in the production Worker (`1-59/2 * * * *`): two links every two minutes, so about three days for some 3,700 links, starting on the 1st (UTC). A check never starts after the 20th: a first deploy late in a month waits for the next one.
- **A problem counts after a second look 24 hours later** that finds the same one; one that keeps changing counts after three days. Then the Internet Archive is asked for a copy near the episode's date.
- **One Slack DM a month,** when the month's check is finished, with how many links are open; none when nothing is. It uses the sticker requests' webhook.
- **Tim answers on `/link-check/`** (admins only): use the archived copy, show as plain text, a new address, or it's fine. The page opens on the open links only, so it is empty when everything is handled. Undo takes an answer back.
- **What isn't answered stays open** and is counted in the next month's DM. A link that works again drops off by itself. Answers aren't kept past the next month's start, except "it's fine", which leaves the link out for a year.

## What counts as a problem
| | |
|---|---|
| Dead | 404 or 410, a domain that no longer exists, a video YouTube doesn't have, or a page that says it isn't found |
| Hijacked | A spam or for-sale page whose title shares no word with the link's |
| Moved | Leads to the site's home page, or to another site's page whose title shares no word with the link's. Any other redirect is fine: the visitor arrives |
| Not working | Doesn't answer, or answers with an error |
| Couldn't check | The site refuses automated checks (Amazon, LinkedIn and others). Says nothing about the page, so these are listed apart, by site |

Links already marked dead or hijacked, and links to analyticshour.io, aren't checked.

## Writes to production
The job writes only its own tables, `link_checks` and `link_check_runs`. A link changes only when an admin answers: its `url`, `last_status`, `archive_url` and `last_checked`, by SQL. This is decision 0002's fifth exception, approved by Tim. The link's version and updated date move on, as for any edit, and its published revision gets the same values: EmDash copies that revision back over the link when it is published again. A link edited since the check, or with unpublished changes in the admin, is left alone.

## Why this way
- **Not on the Mini:** a monthly job there depends on it being on, and on its setup surviving a new machine.
- **Not a Sheet:** answers would need a script, run by hand, to reach the site.
- **Not buttons in Slack:** that needs a full Slack app, and the first month could mean 100 or more messages. It could be added later on the same tables.
- **A cron of its own,** because the account is on the Free plan: 10 ms of processing and 50 requests a run, 5 million database rows read a day. A run that goes over is stopped by itself, not together with the one that publishes scheduled episodes, and its links come up again an hour later. Measured locally with 3,700 links: 37,000 to 56,000 rows read by the month's first run, 22 by the others.
