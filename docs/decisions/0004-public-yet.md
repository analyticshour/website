# 0004: One rule for "is this episode public yet?"

Status: accepted · Date: 2026-12-16

## Decision

An episode is public when it is **published**, not in the trash, and its
**publish date has passed**. One without a publish date isn't public.

The home page, `/episodes/`, episode pages, `/last-calls/`, search and the sitemap
all use this one rule (`site/src/utils/public-yet.ts`). A hidden episode's page is a 404,
except to an editor previewing it. When the date passes, the episode appears by
itself. The site has no RSS feed of its own: the podcast feed is Libsyn's.

EmDash's own search addresses (`/_emdash/api/search` and `/suggest`) go by
status only and are open to everyone. `site/src/middleware.ts` closes both to
visitors. Signed-in editors can still use the first, which the admin needs;
nothing uses `/suggest`, and an access token doesn't open either.

`site/test/public-yet.test.ts` holds the rule's three forms (SQL, EmDash
filter, loaded entry) to the same answers, and fails the build if a page
reads episodes around it in one of the usual ways. The filter's SQL is copied
from EmDash 1.7.1, so recheck it at upgrades. New code that reaches episodes
another way (through a reference, say) has to use the rule too.

## What EmDash does (1.7.1, tried on a copy of staging)

| What an editor does | What EmDash does | Public before the date? |
|---|---|---|
| **Schedules** a new episode | Status "scheduled", no publish date. The every-minute cron publishes it at the set time, with that time as its publish date | No, never was |
| **Changes the publication date** of a published episode to a future one | Saves the date; the episode stays published | **Yes, before this rule**: top of the home page, in the list and the sitemap |
| Unpublishes, sets a future date, clicks **Publish** | Published at once, with the future date | **Yes, before this rule** |
| **Schedules** an episode that is still published | It stays published; only its unpublished edits wait for the set time | It was public already, and stays so. To hide it, unpublish it first |
| Unpublishes, then **schedules** | Published at the set time, but with its **old** publish date | No. But it goes live under the old date, in the list and in its address |

So the normal way, scheduling, was always safe. The real case is the pencil
next to "Publication date", which takes a future date without a warning.

For the last row of the table: after such an episode goes live, correct its publication date.

## Notes

- The address of an episode without a `legacy_path` (all new ones) follows its
  publish date, so changing the date changes the address.
- The sitemap: EmDash's goes by status only, so `/sitemap-episodes.xml` is our
  own. It leaves out the SEO image EmDash's would add (no episode has one).
  `/sitemap.xml` and `/sitemap-pages.xml` are still EmDash's. Browsers and
  search engines may keep a copy for an hour.
- The rule covers episodes, not pages (About, FAQ, …).
