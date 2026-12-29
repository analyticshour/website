# 0007: Old transcripts are replaced in batches, without a person at the keyboard

Status: accepted · Date: 2026-12-29 · Issue: #20 · Decided by Tim

## Context

#90 shows #89's transcript, #1 to #50 have rough machine transcripts, and a few
between #274 and #307 lost speech to repeated words. The runbook's process, run
again on the old audio, gives better ones (the test is in #20). Decisions 0002 and
0005 say only Tim runs what writes to production, and `publish/episode.ts` refuses
imported episodes. Tim wants this to need little of his time: he reviews what goes
into `corrections.txt`, not each transcript, and said automated updates are fine
even if a rule has to change (Dec 29).

## Decision

A seventh exception to 0002: `publish/transcripts.ts` replaces transcripts of imported
episodes, a batch at a time, and **may run without Tim** once he has approved the
batch's corrections. `batch.json` says when he did.

Limits:

- It writes `transcript` and `transcript_source`, and **nothing else**, through the
  content API, on live episodes that came from WordPress. It creates and deletes nothing.
- It never replaces a transcript that was **edited in the admin** since the import,
  unless the batch says that one may go (`edited_ok`), which only Tim decides.
- It writes only if the site still holds the transcript the new one was compared with,
  and nothing on the episode is saved but unpublished.
- The new text must be the same recording as the old one: they must share a fifth of
  their five-word runs (of the episodes tested, old and new shared 68% or more, and
  different episodes 1% or less). #90, where the old text is another episode's, says so in the batch.
- Every check runs for every episode before the first write. Any problem stops the
  run with nothing written. A failed write stops the rest.
- It takes a **restore point** first, saves each old transcript next to the batch, and
  reads each episode back.

An episode can also keep its transcript and have some words put right (`fix`), for
the "Mo" to "Moe" replacement that once ran inside words ("Moeneyball").

## Consequences

- `transcript_source` becomes `runbook` on a replaced transcript. An imported episode
  still has its `legacy_path`, so `publish/episode.ts` keeps refusing it.
- Rerunning `import/transform.ts` would bring the old transcripts back. It isn't rerun
  on production (0005).
- The rule for everything else stands: only Tim runs it.
