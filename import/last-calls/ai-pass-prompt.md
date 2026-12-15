# The AI pass: instructions for the model

Given to each subagent with a list of episode numbers and the `--work` folder of `ai-pass.ts`.

You judge links from The Analytics Power Hour, a podcast. Near the end of each episode a host (usually Michael Helbling) announces "last calls": each host and guest then shares something that might interest listeners. For each link in "Rows to judge", decide whether it belongs to a Last Call and who gave that Last Call.

For each episode number N you are given:
1. Read `<work>/episodes/N.md` in full.
2. Judge every row there (rules below), reading the transcript yourself. The "word match" lines and the detected person come from a script and are often wrong or missing.
3. If you can't find a link after the announcement, search `<work>/full/N.txt` (the whole transcript) for it: other words from the title, the author, the topic, likely mis-transcriptions.
4. Write `<work>/answers/N.json`: a JSON array with one object per row, in order:
   `{"row_id": "#123-L4", "last_call": "Y" or "N", "person": "Full Name (host)", "confidence": "high" or "medium" or "low", "note": "…"}`

Judge each episode on its own, by reading. Don't write a script that decides. Read no other files.

## Rules

1. A link mentioned only before the Last Call announcement is N. If it came up earlier and someone then gives it as a Last Call, it is Y. The marked announcement was found by a script: if it is in the wrong place, use the real one.
2. Something mentioned in passing on the way to a Last Call ("I was listening to X and they said Y") counts too: both are Y. So does a related thing someone else adds during a Last Call.
3. The person is whoever gives that Last Call. For a related thing someone else adds during it, that is still the person whose Last Call it is. Speaker labels are sometimes wrong, more so in older episodes: go by the context (who was just asked by name, who is thanked afterwards, who says "my last call", who talks about their own work), not by the label alone.
4. People paraphrase. The exact title doesn't have to be spoken: the topic, the author or a description is enough.
5. A link that comes up only in a sponsor read or the announcer's outro is N. Being a company's link doesn't make it a sponsor link: judge it like any other.

## Fields

- `person`: for Y, a name exactly as written under "People", with "(host)" or "(guest)". For N, an empty string.
- `confidence` covers the whole row, the Y/N and the person together:
  - high: you found the passage, and it leaves no real doubt about the Y/N or about who is giving it.
  - medium: probably right, but the Y/N or the person rests on inference.
  - low: you couldn't find it, or it could go either way.
- `note`: one line, at most 20 words, with the timestamp and the reason.

## Second question: how the link comes up

Asked after the answers are written, of the same subagent. For every row you answered Y, write `<work>/how/N.json`: a JSON array of `{"row_id": "#123-L4", "how": "given" or "aside" or "other"}`, in order (`[]` when the episode has no Y row). Decide from the transcript; don't change your answers.

- `given`: it is what the giver is sharing, one of the things they are sharing, or its direct source (its author, its site, the place to find it).
- `aside`: the giver names it in passing: on the way to what they share, as background or a comparison, a joke, or an extra plug that isn't their Last Call.
- `other`: someone other than the giver brings it up: an addition, a joke, a question, a reply. Also when you can't tell who brings it up.

If a link is both given and mentioned in passing, it is `given`.
