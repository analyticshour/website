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
| `kinds.ts` | Proposes a kind from the label's parenthetical (taken as ground truth, with any source kept: "… (WSJ)"), then from words near the mention, the page's og:type and title, and the site. The site alone is never enough for high confidence. Profiles are Person, home pages Organization (Tool/Software for known software), and a Wikipedia page goes by its subject: a birth date on the page → Person, otherwise Article. |
| `linkcheck.ts` | Classifies each link as live, redirected (with the final URL), dead (404, 410, or a domain that no longer exists; a server error is unknown, not dead), hijacked (a live page whose title is spam or a parked domain, sharing no word with the label), or blocked (a bot wall, so the status is unknown). Dead and hijacked links get the Internet Archive copy closest to the episode's date; for a hijacked link, only one from before or within a year of the episode. It sends at most 4 requests at a time and one per site per second (one per 3 seconds to the sites linked most, one per 8 to the Archive), and leaves a site alone after 8 refusals in a row, with a named user agent and retries with backoff. |
| `run.ts` | Assigns each link to a Last Call (including "yes, and" links and their `added_by`), a sponsor read, the announcer, or the show. Then writes the CSV. |

How links are assigned:
- A link spoken inside the segment belongs to the Last Call being given at that moment, whatever its position in the list.
- A link spoken there by someone other than the giver is a "yes, and" link.
- Sponsors are recognized by the names in "our sponsor, X", "brought to you by X" and "the X Quiz".
- A link to one of the speakers (the guest's LinkedIn page, for example) is a bio link, not a Last Call.
- A link the transcript never names is attached by list order only as a low-confidence guess.

## Full run

```
node import/last-calls/run.ts --episodes all --out ../design-handoff/last-calls-full.csv --links-out ../design-handoff/last-calls-full-other-links.csv
```

Link checks are saved as they come in, so run the same command again after an interruption. Checks that failed are tried again (`--no-retry` keeps them too); the rest are reused for 7 days.

`row_id` identifies a row across reruns: `#123-L7` (episode and link position) or `#123-LC2-nolink` (a Last Call with no link). The run stops without writing a CSV if one repeats.

What goes in the sheet:
- Every Last Call row. `accept` is already `Y` when both the Last Call and the kind are high confidence and the page title fits the label; the rest need review, including Last Calls with no link.
- Sponsor reads are not Last Calls. One is listed only when its link was spoken inside the segment.
- Other links are never listed for their kind: a high-confidence kind is used, anything else leaves `kind` empty.

Only spam and parked pages are marked hijacked automatically. Any other title that shares no word with the label gets a note in the sheet, because most of those are the right page under another name.

## The AI pass

Proposes "Last Call?" and `reassign_to` for the rows Tim hasn't filled, so he reviews only the uncertain ones. It works on local files: it fetches nothing and never changes the sheet. `ai-pass.ts` prepares, scores and writes; a model does the judging in between, with `ai-pass-prompt.md` as its instructions.

```
node import/last-calls/ai-pass.ts prep  --work <dir>
#   subagents, about 9 episodes each, follow ai-pass-prompt.md and write <dir>/answers/<n>.json,
#   then answer its second question in <dir>/how/<n>.json
node import/last-calls/ai-pass.ts score --work <dir>
node import/last-calls/ai-pass.ts write --work <dir> --fill high:Y:given,high:Y:aside,high:Y:other --out ../design-handoff/last-calls-ai-pass.csv \
  --disagree-out ../design-handoff/last-calls-ai-pass-prefilled.csv
```

- `prep` leaves out Tim's values and the detector's confidence, so the calibration is blind.
- `score` compares the answers with Tim's values for the episodes he has reviewed (#290 and up, `--reviewed-from`), per band, next to the original detector. A band is the confidence, the Y/N, and for a Y how the link comes up: given, the giver's aside, or brought up by someone else (`other`). Choose bands on the table of rows the detector didn't pre-accept (its `accept` column, read from `last-calls-full.csv`): those are like the rows to fill, and the pre-accepted ones are easier. Run it on those episodes before judging the rest, and don't change the prompt in between. (In the Dec 15 run the answers were blind, but the second question was added after seeing the calibration misses, so its 46 of 48 on `high:Y:given` is somewhat optimistic.)
- `write` covers the blank rows with a link below that episode. `--fill` names the bands that go in without review (`fill` = yes), such as `high:Y:given`. Asides and other people's additions (`high:Y:aside`, `high:Y:other`) are filled too: Tim decided on Dec 15 that they count as Last Calls, so they are in by his rule, not by the calibration. A row the import would refuse (a `reassign_to` who has no Last Call in the sheet for that episode, or a Y on a row with no `last_call_id`) is always left to Tim, with the reason in its note. Before writing, it checks that the sheet with the filled rows still imports.
- A link spoken only before the announcement is N without asking the model. The detector already leaves those out of the sheet, so in practice this only guards against a detector change.

`--disagree-out` lists rows that already have a value the pass disagrees with. Below #290 those values are the detector's pre-accepted Ys, not Tim's. The pass never changes them.

The CSV holds `row_id`, `last_call`, `reassign_to`, `confidence`, `note` and `fill`. It is not in the repository.
