# 0004: One rule for "is this episode public yet?"

Status: accepted · Date: 2026-12-16

## Decision

An episode is public when it is **published**, not in the trash, and its
**publish date has passed**. One without a publish date isn't public.

The home page, `/episodes/`, episode pages, search and the sitemap all use this
one rule (`site/src/utils/public-yet.ts`). A hidden episode's page is a 404,
except to an editor previewing it. When the date passes, the episode appears by
itself. The site has no RSS feed of its own: the podcast feed is Libsyn's.

`site/test/public-yet.test.ts` holds the rule's three forms (SQL, EmDash
filter, loaded entry) to the same answers, and fails the build if a page
reads episodes around it.

## What EmDash does (1.7.1, tried on a copy of staging)

| What an editor does | What EmDash does | Public before the date? |
|---|---|---|
| **Schedules** a new episode | Status "scheduled", no publish date. The every-minute cron publishes it at the set time, with that time as its publish date | No, never was |
| **Changes the publication date** of a published episode to a future one | Saves the date; the episode stays published | **Yes, before this rule**: top of the home page, in the list and the sitemap |
| Unpublishes, sets a future date, clicks **Publish** | Published at once, with the future date | **Yes, before this rule** |
| Unpublishes, then **schedules** | Published at the set time, but with its **old** publish date | No. But it goes live under the old date, in the list and in its address |

So the normal way, scheduling, was always safe. The real case is the pencil
next to "Publication date", which takes a future date without a warning.

For the last row: after such an episode goes live, correct its publication date.

## Notes

- The address of an episode without a `legacy_path` (all new ones) follows its
  publish date, so changing the date changes the address.
- The sitemap: EmDash's goes by status only, so `/sitemap-episodes.xml` is our
  own. `/sitemap.xml` and `/sitemap-pages.xml` are still EmDash's. Browsers and
  search engines may keep a copy for an hour.
- EmDash's own search address (`/_emdash/api/search`) also goes by status only.
  Nothing on the site links to it.
- The rule covers episodes, not pages (About, FAQ, …).
