# Decisions

A one-page summary of every agreed decision (the numbered files in this folder hold the full reasoning for some). The agreed rules for the analyticshour.io replatform, summarised from the hub doc's decision log (the hub is the source of truth; this copy is for Claude Code sessions). Update this file in the same PR when a decision changes.

## Platform and process
- Platform: EmDash on Astro, on Cloudflare Workers with D1 (database) and R2 (media). Two-step import (raw WordPress export, then transform into the clean content model).
- Content through the admin; code and schema through PRs. Schema changes are scripts in schema/ with seed and types updated (docs/decisions/0001-schema-changes-through-prs.md). Tables the Worker owns (not EmDash collections) are created by a rerunnable script in schema/ that takes the database name; they are not in the seed (0001, Dec 14 addendum). Imports are rerunnable. Rerunning import/transform.ts resets imported episodes (fields, topics, links) to WordPress, so no episode edits on production before cutover (Dec 14); pages, hosts and sponsors that exist are left alone.
- Hard cutover: one switch, no parallel publishing on WordPress, right after an episode publishes (after #313 on Dec 22). Production import order: schema scripts in date order (including those for tables the Worker owns, such as schema/2026-12-14-create-topic-submissions.sh and schema/2026-12-17-create-sticker-requests.sh, run with the database name; on production through `npm run deploy:production -- --schema-only`, where the scripts already in seed.json are recorded, not run: 0002), then import/transform.ts (with a fresh export of the Last Calls review Sheet), import/pages.ts, import/hosts.ts, import/sponsors.ts. The cutover import runs on top of the rehearsal's data on production; no wipe (Dec 14).
- Pages are edited only on production once it exists; the production import brings WordPress text, not staging edits.
- Staging is behind Cloudflare Access; scripts use the Access service token. Secrets live in the macOS keychain (docs/credentials.md) and Worker secrets.
- Production (Dec 14, docs/decisions/0002-production-promote.md): its own Worker aph-site-production, D1 aph-production, R2 aph-media-production and KV. Code reaches it only through `npm run deploy:production` (pending schema scripts in date order, then wrangler deploy); no Workers Builds. Content is entered in the production admin, never deployed. Every schema script carries a `# deploy-production:` line. Every secret is a Worker secret, never a dashboard variable.
- Michael accepts no invite on production until after cutover: Tim invites him on analyticshour.io and sends the link (no email provider at launch; SMTP is a post-launch issue, #70) (Dec 14).
- Until cutover, production's workers.dev address is behind Cloudflare Access (no noindex tag anywhere) and FORM_WEBHOOK_TEST stays "true"; the launch checklist is in docs/production.md. Daily EmDash backups on, cron on, as on staging.

## Episodes and URLs
- Episodes are their own collection. URLs stay /YYYY/MM/DD/slug/; old episodes route from legacy_path; every old URL must keep working. Old WordPress image pages redirect (301) to their episode, or to /episodes/ if they have none; /feed/ to Libsyn; author pages to /hosts/; date archives to /episodes/; uploaded files to the same file in the media library. Uploaded files that weren't imported may be 404s (Dec 16).
- Titles are stored without "#NNN:"; the design adds it from episode_number. SEO descriptions over 200 characters are left empty.
- An episode is public when it is published and its publish date has passed: one rule for the home page, /episodes/, episode pages, search and the sitemap (Dec 16, docs/decisions/0004-public-yet.md).
- Episodes publish at 1:05 AM Eastern; imported episodes get 1:05 AM Eastern on their original date.
- Transcripts on episode pages. Comments dropped. The podcast feed stays with Libsyn; /feed/podcast/ gets a 301.

## Content model
- Links: one standard links heading; links are their own collection with a closed list of kinds.
- Last Calls (launch version): an episode with at least one Last Call link shows a Last Calls box grouped by person; its other links show as "Mentioned in the show". Source: the review Sheet ("Last Call?" Y = Last Call, N or blank = ordinary link; kind_override and reassign_to; no-link rows never imported). Asides, and things someone else brings up during a Last Call, count as Last Calls (Dec 15). A Last Call belongs to the person the Sheet ends up naming (`reassign_to`, otherwise `person`), one per person per episode; `last_call_id` never decides whose it is. Someone with none in that episode gets one, also from a row with no `last_call_id` (Dec 15).
- Topics: 12 topics as a taxonomy on episodes, replacing WordPress tags and categories. Old /tag/ pages redirect (301) to their topic on /episodes/ (a tag with two topics: the first; with none: all episodes); /category/, /episode_type/ and /has_guest/ pages to /episodes/ (Dec 16).
- Guests: a taxonomy; no per-guest pages; /episodes/ filters by one or more guests (after launch, #50); the 196 old /guests/<name>/ URLs redirect (301) to a search for the guest's name (Dec 16).
- Hosts: a hosts collection, /hosts/ page alphabetical by last name, LinkedIn links.
- WordPress pages brought over: About, FAQ, Subscribe, Propose a Topic, Privacy, Dear APH-y, Survey, APH+. /themes/ redirects (301) to /episodes/ (Dec 16).

## Site features
- Search (Dec 15, docs/decisions/0003-site-search.md): at launch, EmDash's own search index read by the site's own query, over episode titles, topics, show notes and transcripts, and the pages. Transcripts are searchable at launch. One search box, in the header on every page; results at /search/. A rebroadcast is shown under its original when both match; alone, its title says "(Rebroadcast)". The APH Librarian (questions in plain language) comes later (#15).
- Analytics: Cloudflare Web Analytics, without cookies and without a consent banner, added by Cloudflare's automatic setup (never set `WEB_ANALYTICS_TOKEN` as well: visits would count twice); YouTube players from youtube-nocookie.com (Dec 16).
- Sponsors at launch (Dec 16, replacing "sponsor text shown as styled blocks"): a `sponsors` collection (name, one logo, default link, dates, placement, format) and `sponsor_links`, which only overrides a sponsor's link in one episode. An episode shows every sponsor whose dates cover its publish date; the home page shows those of the latest published episode, so they change when an episode comes out. Logo or name with a link, no blurbs; showing one too many is fine. The order follows the episode number, or the day on the home page: never random. A new logo also changes past episodes, on purpose. A logo too light for the light box gets a navy one, set on the sponsor (`dark_box`; ObservePoint). `import/sponsors.ts` creates them, logos included, and only adds what is missing; corrections are made in the admin. The import leaves the old sponsor text out of the episodes (#41): the Ask-Y and Stape "brought to you by" paragraphs and the bare ObservePoint and Conductrics links of #171 to #201. Recast's "Measurement Bite" paragraphs stay, because they say what the segment covered; #192 is fixed by hand after cutover. The sponsor planner comes after launch.
- Privacy policy must be updated before launch to cover analytics, embeds, the topic form and stored data.

## Propose a Topic (agreed Dec 12)
- The site form saves each submission in D1, then posts it to the Topic Manager's endpoint (aph-guests-app, POST /api/webhooks/form), signed with FORM_WEBHOOK_SECRET: HMAC-SHA256 of "<timestamp>.<raw body>", headers X-Form-Timestamp and X-Form-Signature: sha256=<hex>; requests older than 5 minutes are refused.
- Body fields: name, email, topic, description, possibleGuests (optional), submissionId, submittedAt; test: true is checked and signed but stores and sends nothing. Responses: 201 stored, 200 duplicate or test, 400 bad body, 401 bad signature.
- A repeated submissionId is safe (no second item). Unsent submissions are retried, so a Topic Manager outage delays a submission instead of losing it.
- Cloudflare Turnstile on the form. Staging always sends test: true.
- The Topic Manager stores the item and emails a copy to contact@; the site sends no email.
- Submissions are kept in the site's D1 indefinitely; nothing deletes them (decided Dec 14).

## Request a Sticker (#75; Dec 15 to 17)
- The site's own form replaces the Google Form, before launch (Dec 17). It asks only what mailing needs: name, email and postal address (Dec 17). Built like Propose a Topic: Cloudflare Turnstile, each request saved in D1 (sticker_requests, a table the Worker owns), no request contents in logs.
- The form states its own retention; the privacy policy defers to what a form says (Dec 16). Requests are kept until the sender asks for deletion, never sold or shared; deleting one request is possible (Dec 17). EmDash's backups don't copy the table; D1 Time Travel keeps 30 days of history.
- Tim hears through Slack: "New sticker request" with a link to the list, nothing from the request; the webhook address is a Worker secret. "A list in the admin for reading requests and marking them sent" (Dec 15); this build makes it a site page that only admins can open (proposed, below).
- Proposed in the PR that built it (Dec 17), agreed when it merges: the form at /request-a-sticker/ with its text in code (so the retention can't be edited off it); the address as one box, as it goes on the envelope, and the Google Form's other questions (reviews, sticker counts, continent, notes) dropped; its own Turnstile action; the list as a site page at /sticker-requests/, for admins only; links to the old Google Form (the FAQ's) sent to the new form.

## DNS and mail
- analyticshour.io DNS is on Cloudflare (since Dec 14); all records DNS only until launch. At launch, www.analyticshour.io redirects (301) to analyticshour.io through a zone Redirect Rule (decided Dec 14; docs/production.md). Mail stays at DreamHost for now. The registration is at Squarespace (a co-host).
