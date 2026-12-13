# Last Calls library and link types: requirements

Status: draft, 2026-12-12. Decisions below are confirmed by Tim unless marked open.

## 1. Data model

- A **Last Call** is its own record: episode, person (host or guest), timestamp, short text of what was said, and 0..n links.
- A Last Call with no link is still a Last Call and gets a record.
- **"Yes, and" links** (another person adds a related link during someone's Last Call) attach to the original Last Call and record who said them.
- People and events someone mentions inside their own Last Call are part of that Last Call too.
- Links that are **not** Last Calls stay as ordinary "Mentioned in the show" links:
  - sponsor links at the end of the show notes that are never spoken in the segment
  - links mentioned only in the announcer's outro
- A Last Call whose link appears earlier in the show notes (because the item came up earlier in the conversation) is still attached to the Last Call. List order does not decide membership.
- Check: the existing `last_call` field on links should be a reference to a Last Call record, not a yes/no flag. If it is a flag, change it before populating.

## 2. Link types

- Closed list, stored as a field on each link (`kind`): **Book, Movie, Article, Video, Podcast, Paper/Research, Tool/Software, Website, Course, Event, Person, Organization, Other.** (Person and Organization added Dec 12: profiles are Person, company home pages Organization; a Wikipedia page goes by its subject, a person → Person, a concept → Article.)
- No TV category (move to Other if one ever appears).
- Applies to all links, not only Last Calls.
- A link that isn't a Last Call gets a kind only when it is high confidence; otherwise `kind` stays empty (no pill) and the link isn't sent to review.
- Existing parentheticals in link labels: use them as ground truth to measure the classifier's accuracy. They appear as prefixes ("(Website) The Archive of…") and suffixes ("… (Udemy course)", "… (WSJ article)", "… (Wikipedia)").
  - Parenthetical that is only a type word ("(Website)", "(short story)"): set `kind`, strip it from the label.
  - Parenthetical that also names a source ("(WSJ article)", "(Udemy course)", "(Zohar Strinka's website)", "(Wikipedia)"): set `kind`, keep the source in the label, e.g. "… (WSJ)", "… (Udemy)". Never lose the source.
- Replace any existing kind values outside this list (e.g. "Film or TV" → Movie).

## 3. One pass: link check + type proposal

For each of the 3,654 links, in one run (both need the page fetched):

1. Check status: live, redirected (record final URL), or dead. Fill `last_checked` and `last_status`.
2. Propose a `kind` with a confidence (high/medium/low), using in order:
   1. existing parenthetical in the label
   2. transcript text around the mention ("this book", "a podcast I've been listening to")
   3. fetched page metadata (og:type, title) and site (YouTube, arXiv, Goodreads, IMDb…)
   4. for dead links: Internet Archive snapshot + transcript
3. Domain alone is never enough for high confidence (e.g. Amazon is not always a book).
4. Dead links are kept and flagged, with an archive link where one exists, never deleted. `last_status` is "dead", or "hijacked" when a live page clearly isn't the one cited any more (e.g. the domain now serves a gambling site). The original `url` stays stored; the site links to `archive_url` when there is one, otherwise shows the label as plain text.
5. Be polite to remote sites: rate-limit, identify the user agent, retry with backoff.

## 4. Last Call detection

- Segment start: a host's set phrase ("one thing we do… last call", "go around the horn"). Skip jokes ("Is that gonna be your last call?") and sponsor breaks.
- Episodes before the segment existed (e.g. #023) get no Last Calls.
- Assign each Last Call to a speaker from the transcript. Older transcripts use initials and some labels are wrong (e.g. #230 labels Michael's line "TW"), so speaker attribution needs review.

## 5. Review in a Google Sheet

One row per candidate Last Call, plus one row per link where the type confidence is below high or sources disagree. Only those rows need human review; high-confidence rows are pre-accepted but visible.

Columns:
- episode number, title, link to episode page
- timestamp, with a link that plays the audio from that point
- person (host/guest) as detected
- the Last Call text / transcript excerpt around the timestamp
- link label, URL, status (live/redirected/dead), archive link
- proposed kind + confidence
- **review columns:** accept (Y/N), kind override, reassign to a different Last Call/person, mark as sponsor or announcer (not a Last Call), add a Last Call that has no link, notes

The Sheet's edits are imported back as a **corrections layer** that the importer applies after reading WordPress, so a later import rerun does not overwrite reviewed data.

## 6. Ongoing (after cleanup)

- New episodes: the publish runbook proposes Last Calls and kinds, Tim confirms. Fold into the existing post-production runbook rather than a separate step.

## 7. Site display

- All external links open in a new tab (`target="_blank" rel="noopener"`). Internal links (other episodes, guest pages) open in the same tab.
- Last Calls block on the episode page, grouped by person, showing kind pills. It shows when the episode has at least one Last Call link; the other links go under "Mentioned in the show", which is left out when every link is a Last Call (launch version, decided Dec 12).
- Search box available on the episode page (missing from the mockup).

## Source fixes

- Errors in the WordPress source are fixed in WordPress while it remains the import source, so reruns stay consistent. Done: #046 link 1 label (",=" removed).
- Not an error: #283 link 6. The URL slug says "leadership-not-leaderboards" but the page's title is "The Alignment Trap…" (the post was retitled after publishing). So the link check compares the label to the **fetched page title**, never to the URL slug, when flagging mismatches.
