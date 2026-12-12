# Last Calls and link types (test pass)

Builds sections 1–4 of `docs/requirements/last-calls-and-link-types.md` and writes the section 5 review rows as a CSV. Read-only: it reads the staged raw import (`import/.work/raw.db`), fetches the linked pages, and writes nothing to EmDash.

```
node import/last-calls/run.ts --episodes 23,46,68,97,150,175,200,230,285,308 --out ../design-handoff/last-calls-test.csv
```

Options:
- `--db`: the raw import. Default `import/.work/raw.db`.
- `--cache`: the link-check cache. Default `import/.work/link-check.json`. Results are reused for 7 days.
- `--no-fetch`: skip the link check.

| File | What it does |
|---|---|
| `transcript.ts` | Splits transcript lines into turns. Handles the four timestamp/speaker formats and expands initials (MH, TW…) to names using the hosts list and the guest named in the title. |
| `segment.ts` | Finds where the segment starts (a host's set phrase; a short aside like "Is that gonna be your last call?" is skipped) and where it ends (the outro, "keep analyzing", thanks for coming on). Splits it into one Last Call per person, by who is handed to by name or who says "my last call". It also flags a turn that addresses its own speaker, which suggests a wrong speaker label. |
| `match.ts` | Finds where each link is spoken. The link's words are weighted by how rare they are in the episode. Near spellings count ("Labatut"/"Labotute"), and adjacent words are joined ("Observe Point"). The speakers' own names and the show's name don't count. |
| `kinds.ts` | Proposes a kind from the label's parenthetical (taken as ground truth, with any source kept: "… (WSJ)"), then from words near the mention, the page's og:type and title, and the site. The site alone is never enough for high confidence. |
| `linkcheck.ts` | Classifies each link as live, redirected (with the final URL), dead (with an Internet Archive snapshot where one exists), or blocked (a bot wall, so the status is unknown). It sends at most 4 requests at a time and one per site per second, with a named user agent and retries with backoff. |
| `run.ts` | Assigns each link to a Last Call (including "yes, and" links and their `added_by`), a sponsor read, the announcer, or the show. Then writes the CSV. |

How links are assigned:
- A link spoken inside the segment belongs to the Last Call being given at that moment, whatever its position in the list.
- A link spoken there by someone other than the giver is a "yes, and" link.
- Sponsors are recognized by the names in "our sponsor, X", "brought to you by X" and "the X Quiz".
- A link to one of the speakers (the guest's LinkedIn page, for example) is a bio link, not a Last Call.
- A link the transcript never names is attached by list order only as a low-confidence guess.
