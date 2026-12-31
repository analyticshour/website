# Publishing an episode: the bundle and `publish/episode.ts`

The runbook writes one **bundle** per episode, a folder on the Mini, and copies it to
the episode's Drive folder. The bundle is a working copy; EmDash is the episode's
final home. `publish/episode.ts` writes the bundle to the site through EmDash's
content API (decision 0005). How to run it: `docs/production.md`, "Publishing an
episode".

## The folder (format 1)

```
~/APH/episodes/314-the-slug/      any folder; one per episode
  episode.json                    the manifest (required)
  image.jpg                       the featured image: image.jpg, image.png or image.webp, at most one
  transcript.txt                  the transcript
```

Nothing else may be in the folder (files starting with "." are ignored). Links
(symlinks) are refused. The image is checked from its first bytes, so its name must
match what it is; at most 10 MB.

## `episode.json`

Only the first five keys are required. **A key left out is left alone** on the site,
so an early run can create a shell and a later one fill in the rest (below).

| Key | Required | What |
|---|---|---|
| `format` | yes | `1` |
| `episode_number` | yes | Whole number, or `null` for a bonus episode |
| `slug` | yes | Lowercase letters, digits, hyphens; starts with `<number>-`. Becomes the URL `/YYYY/MM/DD/<slug>/`. Can change until the episode is live, not after (keep the folder's name when it does: a bonus episode is found by its folder). A slug changed in the admin is kept, like any field |
| `title` | yes | Without "#314:" (the site adds it). A working title is fine early on |
| `release_date` | yes | `YYYY-MM-DD`. It goes live at 1:05 AM Eastern that day |
| `hosts` | | The hosts on the episode, by name or slug, e.g. `["Tim Wilson", "Moe Kiss"]` (#93). Only hosts the site has (refused otherwise; a new host: `docs/production.md`, "Hosts: when one joins or leaves"). Someone who only reads an ad isn't on the episode. Left out, the run says so at the end but holds nothing up; the host filter on /episodes/ then misses the episode |
| `guests` | | Names, e.g. `["Jane Doe"]`. Matched to the site's guests by name or slug; a new name becomes a new guest. Never a host (refused): hosts are hosts on every appearance, and a host's Last Call has `giver_role` "host" |
| `sponsors` | | `[{"sponsor": "stape", "url": "https://…"}]`. `sponsor` is the sponsor's slug in the admin; `url`, optional, is this episode's own link (Stape's per-episode link). `[]` means no sponsors, on purpose. Leaving the key out fails the check |
| `audio_url` | | https on libsyn.com |
| `seo_description` | | Under 160 characters (159 at most; the runbook keeps it to 155, Tim, Dec 20); not the start of the show notes |
| `show_notes_html` | | The notes before the links list, as HTML (no links list in it) |
| `photo_credit_html` | | E.g. Unsplash's attribution HTML, as it comes |
| `image_alt` | with an image | What the image shows, for screen readers |
| `topics` | | Topic slugs: `ai`, `statistics-and-data-science`, … (the 12 on /episodes/) |
| `links` | with `last_calls` | Show-notes links: `[{"label": "…", "url": "https://…", "kind": "Book"}]`; `kind` optional. A `url` that is a path on the site (`/2026/05/26/298-…/`) becomes `https://analyticshour.io` + the path, on every site (Last Calls' links too, and `href`s in the HTML below) |
| `last_calls` | with `links` | `[{"giver_name": "Tim Wilson", "giver_role": "host", "timestamp": "0:52:10", "description": "optional", "confirmed": true, "links": [ …as above… ]}]` |

- **HTML** (`show_notes_html`, `photo_credit_html`): only `p`, `a href`, `strong`/`b`,
  `em`/`i`, `ul`, `ol`, `li`, `br`, `h2`, `h3`, `blockquote`. No other tags or
  attributes, no comments; links are absolute `http(s)` addresses, or paths on the
  site (`href="/2026/05/26/298-…/"`), which become `https://analyticshour.io` + the path;
  write `&lt;` for a literal `<`. Anything else stops the run with the line it is on.
- **`kind`**: one of Book, Movie, Article, Video, Podcast, Paper/Research,
  Tool/Software, Website, Course, Event, Person, Organization, Other.
- **Last Calls**: one per person; `giver_role` is `host` or `guest`. The runbook
  always writes `"confirmed": false`; Tim checks it and sets `true`. The script refuses
  a bundle with an unconfirmed Last Call.
- **`links` and `last_calls` come together** (`[]` for none): links are numbered across
  both, show-notes links first.

## `transcript.txt`

One turn per line, blank lines ignored, UTF-8:

```
00:00:00.00 | Announcer: Welcome to the Analytics Power Hour.
00:00:15.32 | Tim Wilson: Hi, everyone.
```

Each line becomes a paragraph with `00:00:15.32 | Tim Wilson:` in bold, as the
WordPress transcripts are. A line that doesn't match stops the run with its number.

## Example

```json
{
  "format": 1,
  "episode_number": 314,
  "slug": "314-the-slug-in-words",
  "title": "The Title in Words",
  "release_date": "2027-01-05",
  "hosts": ["Michael Helbling", "Tim Wilson"],
  "guests": ["Jane Doe"],
  "sponsors": [{ "sponsor": "stape", "url": "https://stape.io/?utm_source=aph314" }, { "sponsor": "ask-y" }],
  "audio_url": "https://traffic.libsyn.com/analyticshour/APH_-_Episode_314_-_….mp3",
  "seo_description": "Under 160 characters.",
  "show_notes_html": "<p>…</p>",
  "photo_credit_html": "Photo by <a href=\"https://unsplash.com/@x?utm_source=…\">X</a> on <a href=\"https://unsplash.com/?utm_source=…\">Unsplash</a>",
  "image_alt": "What the image shows",
  "topics": ["ai"],
  "links": [{ "label": "Jane Doe on LinkedIn", "url": "https://www.linkedin.com/in/…", "kind": "Person" }],
  "last_calls": [
    { "giver_name": "Tim Wilson", "giver_role": "host", "timestamp": "0:52:10", "confirmed": true,
      "links": [{ "label": "A book", "url": "https://…", "kind": "Book" }] }
  ]
}
```

## Stages

The same bundle and script work early and late:

1. **Shell**, when the episode is booked: `format`, `episode_number`, `slug`, working
   `title`, `release_date`, `hosts`, `guests`, `sponsors`. The run creates a draft (the check
   fails: no audio yet), so it can't go live.
2. **Fill in**, after the audio is back: the same folder with the rest added. The run
   updates what changed and keeps what was edited in the admin (only save there;
   never Publish before release time, draft or scheduled: see below). When every check passes, the episode is scheduled.

For #314 it runs once, at the end.

## What a run does

1. Reads and checks the whole bundle; stops before writing anything if a value is wrong.
2. On staging and production, takes a D1 restore point and prints it. On production
   it first asks Tim to type `publish 314`. A new image is uploaded only after this.
3. If the episode is scheduled, takes it off the schedule before writing anything (a
   run that stops partway leaves a draft and says so; the next run carries on). Writes the episode, its hosts, guests and topics, its Last Calls and links (each link
   with its Episode set, a Last Call's links too), and the sponsor links.
   The episode columns of the admin's Links and Last Calls lists are copied onto its
   links and Last Calls at the very end (#111); they never count as admin edits.
4. Runs the completeness check on what the site holds: title, number, audio URL
   (fetched: it must answer with audio), featured image, photo credit, SEO description
   (under 160 characters), show notes, transcript, publish date (still ahead), sponsors (listed, and
   their dates cover the release day), every link's Episode set, and no leftovers.
5. All pass: scheduled for 1:05 AM Eastern on the release date. Any fail: it stays (or
   goes back to) a draft, and the list says what's missing; but an episode Tim scheduled
   in the admin stays scheduled, with the failures in a banner (Tim, Dec 20). `--draft` keeps it a draft
   this run, whatever else. `--at <time>` schedules it for another time, kept for later
   runs until `--at default`. A live episode is never unpublished. One that went live
   more than 10 minutes before its release time (published in the admin) gets a banner
   and exit code 1 on every run: unpublish it in the admin and rerun with `--reschedule`
   (the script clears the early publish date before scheduling), or, if it was meant,
   rerun with `--at` set to the time it went live (kept for later runs; the sponsor check
   then judges that day).

**Never click "Publish now" or "Publish changes" in the admin on an episode before its
release time** (scheduled, or a draft). Either publishes it at once and drops the
schedule; a dialog that says it "publishes immediately" or will be "visible on the site
immediately" is the sign to cancel (staging, Dec 20). The next run then shows a banner: unpublish it in the
admin and rerun with `--reschedule`.

**Editing a scheduled episode in the admin is safe if you only save** (autosave counts):
the scheduled publish takes the latest saved edits (staging, Dec 21: 9315 went live at
1:05 AM with the title Tim had changed in the admin and only autosaved). Later runs keep
those edits. Changing it in the bundle and rerunning works too.

**Admin edits.** The script keeps a record of what it wrote, outside the bundle, in the
site's own D1 database: table `publish_records`, row `episode-314` (a bonus episode's is
`bonus-<slug>`, found by its bundle folder if the slug changes). Without it the script
won't touch the episode again; a D1 restore point takes it back along with the content. On a rerun, for each field and record:

| Since the last run | The script |
|---|---|
| Nothing changed | leaves it |
| Changed in the bundle only | writes it |
| Changed in the admin only | keeps the admin's |
| Changed in both | leaves the admin's and lists it; `--force <name>` overwrites |

`<name>` is a field (`slug`, `title`, `audio_url`, `show_notes`, `photo_credit`, `transcript`,
`featured_image`, `seo.description`, `episode_number`) or `hosts`, `guests`, `topics`, `links`,
`last_calls`, `sponsor_links`. Hosts, guests and topics added in the admin stay; one the
script added and the bundle dropped is taken off. A record removed in the admin isn't
made again unless `--force <links|last_calls|sponsor_links>`; it then comes back from
the trash. If Tim changes the status in the admin (unschedules it to hold it, or
schedules it for another time), the script leaves the status alone, run after run,
until `--reschedule` (or `--draft`). An episode Tim scheduled himself stays scheduled
even when a check fails (Tim, Dec 20): the run ends with the failures in a banner and
exit code 1.

**It never deletes.** A link, Last Call or sponsor link the bundle no longer has is
listed ("no leftovers" fails, so the episode stays a draft); remove it in the admin.
