# Episode import report (aph-site-production.analytics-power-hour.workers.dev)

Generated 2026-12-15 by `import/transform.ts` from the staged raw import `raw.db` (WordPress import of Dec 15).
Target: `https://aph-site-production.analytics-power-hour.workers.dev`. Rules: see `import/README.md`.

## Counts

| | Episodes |
|---|---:|
| Source posts (not deleted) | 327 |
| Imported | 323 |
| … published | 322 |
| … drafts | 0 |
| … scheduled | 1 |
| Skipped | 4 |
| Numbered episodes | 304 |
| Bonus (no episode_number) | 10 |
| Rebroadcasts (no episode_number) | 9 |
| With transcript (legacy_machine) | 304 |
| Without transcript (none) | 19 |
| With a featured image in the source | 292 |
| Without a featured image | 31 |
| featured_image set | 292 |
| Inline show-notes images placed | 18 (in 7 episodes) |
| Images not found (left out) | 1 |
| Yoast description in the source | 146 |
| … imported as-is as the SEO description (≤200 characters) | 5 |
| … left out, SEO description empty (over 200) | 141 |
| No Yoast description, SEO description empty | 177 |
| With photo credit | 307 |
| … "Tim Wilson" (published before 2020-10-06) | 157 |
| With audio URL | 323 |
| With show notes | 323 |
| Links-list items | 3592 (in 274 episodes) |
| … as `links` records | 3654 |
| … items with no URL (kept, url empty) | 19 |
| … items with several links (one record per link) | 49 |
| … records with a kind | 1213 |

Last run against `https://aph-site-production.analytics-power-hour.workers.dev`: episodes 323 created; topics 323 updated; last calls 405 created; links 3654 created.

## Skipped

Rule: drafts with under 1000 characters of body text are skipped, and so are the posts in `drop_episodes` (`import/data/topics.json`).

| Slug | Title | Status | Reason |
|---|---|---|---|
| `video-bonus-conversion-rates-meet-distributions-with-tim-wilson` | Video Bonus: Conversion Rates Meet Distributions with Tim Wilson | published | in drop_episodes (data/topics.json): Not imported; 301 to the YouTube video (URL from Tim) |
| `post-2642` | Untitled | draft | draft with 0 characters of body text (under 1000) |
| `post-4265` | Untitled | draft | draft with 0 characters of body text (under 1000) |
| `api-test-post-delete-me` | API Test Post — delete me | draft | draft with 0 characters of body text (under 1000) |

## legacy_path check

Checked against the 323 entries EmDash holds after this run, not against the mapping.

| Check | Count |
|---|---:|
| Paths in `legacy-paths.json` (sitemap) | 322 |
| … held by exactly one episode | 321 |
| … held by no episode | 1 |
| … held by more than one episode | 0 |
| … held by an episode whose slug differs from the sitemap's | 0 |
| Episodes with a legacy_path not in the sitemap | 0 |
| Episodes without a legacy_path | 2 |

Sitemap paths with no episode:
- `/2018/07/11/video-bonus-conversion-rates-meet-distributions-with-tim-wilson/` (`video-bonus-conversion-rates-meet-distributions-with-tim-wilson`, skipped)

Episodes without a legacy_path (not in the sitemap):
- `313-2026-year-in-review` (scheduled)
- `312-sparse-data-doesnt-mean-sparse-value` (published)

## Parser issues by episode

Everything the parser could not map cleanly. Content listed as "left out" is not in EmDash; the source keeps it.

| Episode | Issues |
|---|---|
| `056-live-superweek` | 4 show-notes block(s) after the links list appended to show_notes |
| `058-analytics-agile-organization-simo-ahava` | 1 show-notes block(s) after the links list appended to show_notes |
| `082-live-superweek-2018` | 11 show-notes block(s) after the links list appended to show_notes |
| `102-data-and-disasters-of-the-natural-kind` | 9 show-notes block(s) after the links list appended to show_notes |
| `106-sql-and-the-digital-analyst-with-pawel-kapuscinski` | 1 show-notes block(s) after the links list appended to show_notes |
| `107-bringing-data-science-to-the-enterprise-with-dr-katie-sasso` | 1 show-notes block(s) after the links list appended to show_notes |
| `114-itp-2-0-2-1-whatever-it-takes` | 24 show-notes block(s) after the links list appended to show_notes |
| `137-data-science-words-an-nlp-meet-cute-for-analysts-with-joe-sutherland` | 1 show-notes block(s) after the links list appended to show_notes |
| `159-is-digital-advertising-a-bubble-ready-to-burst-with-tim-hwang` | photo credit at the end of the transcript moved to photo_credit |
| `160-data-reliability-and-observability-with-barr-moses` | photo credit at the end of the transcript moved to photo_credit |
| `161-preparing-for-being-an-ooo-analyst` | 1 raw HTML block(s) in the source (page-builder markup the WordPress importer didn't convert): converted with its htmlToPortableText before parsing |
| `rebroadcast-110-creating-balanced-teams-and-avoiding-groupthink-with-aubrey-blanche-alison-vorsatz` | 3 raw HTML block(s) in the source (page-builder markup the WordPress importer didn't convert): converted with its htmlToPortableText before parsing |
| `214-impostor-syndrome-wait-are-we-even-qualified-to-discuss-that-with-julie-hoyer-and-val-kroll` | 1 show-notes block(s) after the links list appended to show_notes |
| `235-2023-year-in-review-with-josh-crowhurst` | 2 show-notes block(s) after the links list appended to show_notes |
| `248-the-fundamentally-fascinating-world-of-apis-with-marco-palladino` | 8 show-notes block(s) after the links list appended to show_notes; inline image left out: external image (a.slack-edge.com), not in the raw import |
| `257-analyst-use-cases-for-generative-ai` | 1 show-notes block(s) after the links list appended to show_notes |
| `279-the-processes-of-analytics-we-have-thoughts` | 2 show-notes block(s) after the links list appended to show_notes |
| `288-our-llm-suggested-we-chat-about-mcp-kinda-meta-no` | 1 show-notes block(s) after the links list appended to show_notes |
| `292-ai-without-adult-supervision-with-aubrey-blanche` | 2 show-notes block(s) after the links list appended to show_notes |
| `304-i-can-haz-ai` | 1 show-notes block(s) after the links list appended to show_notes |
| `312-sparse-data-doesnt-mean-sparse-value` | published but not in the sitemap: no legacy_path |

## SEO descriptions left out

Yoast's description is usually the episode blurb, not a meta description. Values over 200 characters were not imported (nothing is truncated); these episodes have an empty SEO description and need one written.

| Episode | Length | First 80 characters |
|---|---:|---|
| `172-data-translator-how-about-a-data-detective-with-tim-harford` | 683 | Data is everywhere and it's simply not going away. Plenty of people do seem to i… |
| `173-changing-directions-when-unintentional-data-skeptics-are-at-the-helm-with-ben-lindbergh` | 604 | Have you ever thought, "you know, it would be interesting to take my analytical … |
| `174-who-sits-where-and-why-and-how-with-the-data` | 465 | Have you ever worked in a large organization where the data team(s) are perfectl… |
| `175-searching-to-be-a-better-analyst-with-wil-reynolds` | 589 | As analysts, it can be easy to get so focused on the data that we lose sight of … |
| `176-analytics-on-the-high-seas-data-at-the-helm-of-an-aircraft-carrier-with-capt-paul-lanzilotta` | 720 | Stop for a minute and think about the highest stakes campaign or test you've eve… |
| `177-design-thinking-empathy-and-the-analyst-with-hilary-parker` | 567 | What is a system without empathy? What is a show summary without an attempt to o… |
| `178-the-modern-dashboard-dilemma` | 433 | One of our KPIs for the show is to keep the Topic Repeat Rate (TRR) below 1.2%. … |
| `179-teaching-data-nerds-how-to-work-with-people-with-james-hayes` | 401 | What does neuroscience have to do with the work of the analyst? It turns out tha… |
| `180-media-mix-modeling-does-it-deserve-at-least-a-third-of-our-love` | 717 | Hey there, mister. That's a mighty nice multi-touch attribution model you're usi… |
| `181-qualitative-quantitative-a-meet-cute-for-the-ages-with-jenni-bruckman` | 394 | It's a podcast episode. That's WHAT it is. But… WHY should you listen to it? Exa… |
| `182-making-better-decisions-and-being-useful-with-cassie-kozyrkov` | 544 | Some would say that, given the breadth and depth of data that is available to bu… |
| `183-2021-year-in-review` | 448 | We did it! Another year in the books, and 2021 was a bit of a ride. As we do eve… |
| `184-psychological-safety-and-analytics-with-j-d-long` | 470 | Mistakes happen. In healthy work environments, not only is that fact acknowledge… |
| `185-these-are-some-more-of-our-favorite-tips` | 470 | Hey, buddy, we've got a good tip for you: buy low, sell high! If you want a more… |
| `186-where-to-work-so-many-types-of-companies-to-choose-from` | 453 | With so many types of companies to work for, and analysts being in high demand, … |
| `187-k-p-i-three-letters-at-the-root-of-analytical-angst` | 372 | How do we measure the performance of this podcast? With well-formulated KPIs, of… |
| `bonus-women-in-analytics-and-the-dataconnect-conference-rehgan-avon` | 625 | Remember how we used to have bonus episodes? With International Women's Day comi… |
| `188-machiavelli-for-international-womens-day-w-stacey-vanek-smith` | 475 | What does Machiavelli have to do with International Women's Day? It turns out, i… |
| `189-the-many-hats-of-the-chief-data-officer-with-mai-alowaish` | 520 | Can a digital analyst make it to the C-suite? And, if she does, will she wonder,… |
| `190-i-see-your-data-layer-and-raise-you-a-metrics-layer-with-benn-stancil` | 576 | "Modern art" was a terrible label because, ya' know, time would pass and here we… |
| `191-people-analytics-data-in-the-service-of-workforce-effectiveness-with-andrew-marritt` | 580 | "The people" are often the most valuable asset for a company, so getting the one… |
| `192-one-dimension-of-data-strategy-approaching-data-work-strategically-with-emilie-schario` | 644 | If you're like most data workers, you probably spend a little bit of time reacti… |
| `193-the-modern-data-culture-stack-with-prukalpa-sankar` | 427 | It's easy to get sucked into the "technology" side of things when it comes to im… |
| `194-can-data-help-optimize-the-post-covid-office-with-david-stella` | 603 | The workplace is changing! Even before COVID, the look, feel, and layouts of off… |
| `195-web3-web4-whatever-it-nftakes-with-anthony-mandelli` | 703 | The Web3 world—blockchain, cryptocurrency, NFTs, and more—seems to be everywhere… |
| `196-offline-customer-data-in-a-connected-world-with-angela-bassa` | 698 | Every consumer is now aware, at some level, that they are constantly generating … |
| `197-did-the-dungeon-master-just-pass-the-turing-test-with-hilary-mason` | 527 | Sure. GPT-3 and large language models in general can take a prompt and spin out … |
| `198-live-from-marketing-analytics-summit` | 595 | We've always said that the genesis of this podcast was the lobby bar of analytic… |
| `199-media-measurement-revisited-matched-markets-media-mix-and-more-with-john-wallace` | 553 | Multi-touch attribution, media mix modeling, matched market testing. Are these t… |
| `200-hey-jim-you-dont-look-a-day-over-200-episodes-with-jim-cain` | 466 | We try not to navel gaze too much on this show, but our 200th episode felt like … |
| `201-getting-to-clarity-about-statistical-uncertainty-with-dr-rebecca-goldin` | 637 | Our podcast junkie co-host heard the following statement on another podcast a wh… |
| `202-owning-vs-helping-in-analytics` | 540 | Here at the Analytics Power Hour, we have a very clear delineation of who owns w… |
| `203-is-analytics-addicted-to-complexity-with-frederik-werner` | 512 | Do analysts make things more complicated than they need to be, or is the data re… |
| `204-data-as-a-product-with-eric-weber` | 643 | Have you ever built a data-related "thing" — a dashboard, a data catalog, an exp… |
| `205-nailing-the-data-science-analytics-job-interview-with-jay-feng` | 589 | So, you finally took that recruiter's call, and then you made it through the ini… |
| `206-ai-through-a-social-justice-lens-with-renee-cummings` | 587 | Ethics in AI is a broad, deep, and tough subject. It's also, arguably, one of th… |
| `207-data-visualization-in-a-low-attention-world-with-philip-bump` | 650 | As analysts, we conduct analysis on behalf of the business to (hopefully) provid… |
| `208-charting-your-path-into-data-leadership-with-katie-bauer` | 670 | You've got some solid experience under your belt, and you're starting to feel li… |
| `209-2022-year-in-review-with-josh-crowhurst` | 490 | It's that one-time-of-the-year when we do a little bit of navel-gazing, a little… |
| `210-kicking-off-the-year-with-culture-with-aaron-dignan` | 611 | Happy new year! We're not really resolution-making types, but the incrementing o… |
| `211-what-to-do-next` | 382 | We've been on a bit of a streak of culture and career discussions, which means w… |
| `212-innovation-through-analytics-within-the-enterprise-with-dr-tiffany-perkins-munn` | 422 | What's more sexy: analytics or innovation? What about combining them! That sound… |
| `213-data-contracts-what-they-are-their-role-and-their-evolution-with-shane-murray` | 625 | When it comes to data, there are data consumers (analysts, builders and users of… |
| `214-impostor-syndrome-wait-are-we-even-qualified-to-discuss-that-with-julie-hoyer-and-val-kroll` | 573 | Do you listen to this podcast because you're pretty sure that you're a professio… |
| `215-a-very-real-talk-about-simulation-with-frances-sneddon` | 719 | When it comes to simulation, we're all really asking the same question: are we l… |
| `216-operationalizing-a-culture-of-experimentation-with-lukas-vermeer` | 590 | How does one build a strong culture of experimentation at an organization (and w… |
| `217-rethinking-privacy-with-jodi-daniels` | 731 | Are you already inwardly groaning a little bit because our latest episode is all… |
| `218-delivering-value-by-listening-for-problems-with-matty-wishnow` | 528 | Do you ever feel like the experiments and analyses you're working on feel a litt… |
| `219-to-generalize-or-to-specialize-that-is-the-question` | 634 | There are only so many hours in a day and only so many days in a year. Logically… |
| `220-product-management-for-data-products-and-data-platforms-with-austin-byrne` | 609 | Data gets accessed and used in an organization through a variety of different to… |
| `220-causal-inference-revisited-dagnabbit` | 436 | What causes us to keep returning to the topic of causal inference on this show? … |
| `222-a-is-for-analytics-agency-acquisitions-with-bob-morris` | 747 | There comes a time in every analyst's career where they consider starting up the… |
| `223-explainability-in-ai-with-dr-janet-bastiman` | 534 | To trust something, you need to understand it. And, to understand something, som… |
| `224-the-chronic-undervaluing-of-analyst-communication-skills` | 436 | On the one hand, analysts generally know and accept that part of their responsib… |
| `225-from-stakeholder-buy-in-to-stakeholder-knowledge-of-what-that-means` | 690 | This topic was such a big deal that we managed to have no guests, and yet we had… |
| `226-training-analysts-to-be-curious-and-use-business-context-with-marybeth-maskovas` | 522 | We were curious about… curiosity. We know it's a critical trait for analysts, bu… |
| `227-demystifying-complex-data-science-concepts-for-non-technical-audiences-with-dr-nicholas-cifuentes-goodbody` | 627 | One of the biggest challenges for the analyst or data scientist is figuring out … |
| `228-what-ai-cant-do-with-dr-brandeis-marshall` | 635 | It's a lot of work to produce each episode of this show, so we were pretty sure … |
| `229-data-and-the-abcs-series-a-b-and-c-that-is-with-samantha-wong` | 792 | Most of the time, we think of analytics as taking historical data for a business… |
| `230-first-we-must-discover-then-we-can-explore-with-viyaleta-apgar` | 792 | Seemingly straightforward data sets are seldom as simple as they initially appea… |
| `231-estimating-the-effort-for-analytics-projects` | 882 | Have you ever noticed that recipes that include estimates of how long it will ta… |
| `232-the-reality-of-uncertainty-meets-the-imperative-of-actionability-with-michael-kaminsky` | 735 | It's been said that, in this world, nothing is certain except death and taxes, s… |
| `233-analytics-mentors-having-one-being-one` | 613 | To mentor, or not to mentor, that is the question: whether 'tis more productive … |
| `234-establishing-expectations-for-analysts` | 886 | It would be a fool's errand to try to list out every expectation for an analyst'… |
| `235-2023-year-in-review-with-josh-crowhurst` | 915 | For those who celebrate or acknowledge it, Christmas is now in the rearview mirr… |
| `236-the-ai-ecosystem-with-matthew-lynley` | 772 | Aptiv, Baidu, Cerebras, Dataiku… we could keep going… and going… and going. If y… |
| `237-crossing-the-chasm-from-the-data-to-meaningful-outcomes-with-kathleen-maley` | 790 | The backlog of data requests keeps growing. The dashboards are looking like they… |
| `238-the-many-problems-in-dealing-with-data-problems` | 961 | The data has problems. It ALWAYS has problems. Sometimes they're longstanding an… |
| `239-non-technical-backgrounds-in-the-modern-analytical-world-with-kirsten-lum` | 757 | Is it just us, or does it seem like we're going to need to start plotting the pa… |
| `240-asking-better-questions-with-taylor-buonocore-guthrie` | 879 | They say an analysis is only as good as the question that was asked, so for our … |
| `241-the-analysts-underutilized-tool-the-sketchbook-with-dan-white` | 694 | As a general rule, analysts are drawn to precision: let's understand the busines… |
| `marketing-analytics-summit-is-nigh` | 932 | Long-time listeners to this show know that its origin and inspiration was the lo… |
| `242-the-rise-and-fall-of-data-communities-with-pedram-navid` | 772 | Data communities have played a major role in the careers of many analysts, but t… |
| `243-being-data-driven-a-statistical-process-control-perspective-with-cedric-chin` | 715 | It happens occasionally. Someone in the business decides they need to just take … |
| `244-data-is-everywhere-why-do-we-limit-ourselves-by-default` | 745 | In order to produce a stellar analysis, have you ever requested a team to teardo… |
| `245-dear-aph-y-an-analytics-advice-call-in-show` | 512 | You know you’ve arrived as a broadcast presence when you open up the phone lines… |
| `246-ive-got-99-analytical-methodologies-and-need-to-pick-just-one` | 713 | From running a controlled experiment to running a linear regression. From eyebal… |
| `247-professional-development-analytically-speaking-with-helen-crossley` | 674 | Professional development is a big topic—way more than just thinking about what j… |
| `248-the-fundamentally-fascinating-world-of-apis-with-marco-palladino` | 788 | Application Programming Interfaces (APIs) are as pervasive as they are critical … |
| `249-three-humans-and-an-ai-at-marketing-analytics-summit` | 940 | How good are humans at distinguishing between human-generated thoughts and AI-ge… |
| `250-real-world-data-rwd-lessons-from-healthcare-land-with-dr-lewis-carpenter` | 1018 | A claim: in the world of business analytics, the default/primary source of data … |
| `251-the-continued-rise-of-the-analytics-engineer` | 771 | We’re seeing the title “Analytics Engineer” continue to rise, and it’s in large … |
| `252-the-ever-shifting-operating-environment-of-the-data-professional` | 808 | Broadly writ, we’re all in the business of data work in some form, right? It’s a… |
| `253-adopting-a-just-in-time-just-enough-data-mindset-with-matt-gershoff` | 689 | While we don’t often call it out explicitly, the driving force behind much of wh… |
| `254-is-your-use-of-benchmarks-above-average-with-eric-sandosham` | 696 | It’s human nature to want to compare yourself or your organization against your … |
| `255-dear-aph-y-career-inflection-points` | 670 | To data analyst, or to data science? To individually contribute, or to manage th… |
| `256-live-at-measurecamp-chicago` | 879 | For the first time since they’ve been a party of five, all of the Analytics Powe… |
| `257-analyst-use-cases-for-generative-ai` | 1006 | Judging by the number of inbound pitches we get from PR firms, AI is absolutely … |
| `258-goals-kpis-and-targets-oh-my-with-tim-wilson` | 794 | KPIs? Really? It's 2024. Can't we just ask Claude to generate those for us? We s… |
| `259-dateline-data` | 541 | There's data, data everywhere, including in the media! Data often gets collected… |
| `260-once-upon-a-data-story-with-duncan-clark` | 852 | Data storytelling is a perpetually hot topic in analytics and data science. It's… |
| `261-2024-year-in-review` | 751 | Ten years ago, on a cold dark night, a podcast was started, 'neath the pale moon… |
| `262-2025-will-be-the-year-of-with-barr-moses` | 784 | Every year kicks off with an air of expectation. How much of our Professional Li… |
| `bonus-2024-listener-survey-wrapped` | 424 | The start of a new year is a great time for reflection as well as planning for t… |
| `263-analytics-the-right-way` | 752 | Every so often, one of the co-hosts of this podcast co-authors a book. And by “e… |
| `264-when-the-analysts-toolbox-includes-assessing-the-zeitgeist-with-erika-olson` | 683 | We all know that data doesn't speak for itself, but what happens when multiple i… |
| `265-connected-wellness-in-the-age-of-ai-with-michael-tiffany` | 795 | Every listener of this show is keenly aware that they are enabling the collectio… |
| `266-ai-projects-from-obstacles-to-opportunities` | 909 | In celebration of International Women’s Day, this episode of Analytics Power Hou… |
| `regression-it-can-be-extraordinary-ols-ftw-iykyk-with-chelsea-parlett-pelleriti` | 790 | Why? Or… y? What is y? Why, it's mx + b! It's the formula for a line, which is j… |
| `268-you-get-an-insight-and-you-get-an-insight-with-chris-kocek` | 651 | Do you cringe at the mere mention of the word, "insights"? What about its fancie… |
| `269-the-ins-and-outs-of-outliers-with-brett-kennedy` | 766 | How is an outlier in the data like obscenity? A case could be made that they're … |
| `270-ai-and-the-analyst-weve-got-it-all-figured-out` | 840 | We finally did it: devoted an entire episode to AI. And, of course, by devoting … |
| `271-it-might-be-irrational-but-lets-talk-behavioral-science-with-lindsay-juarez` | 496 | Data that tracks what users and customers do is behavioral data. But behavioral … |
| `272-when-the-metric-is-calculated-and-complex-with-dan-mccarthy` | 1017 | No matter how simple a metric's name makes it sound, the details are often downr… |
| `273-data-products-are-assets-platforms-warehouses-infrastructure-oh-dear-with-eric-sandosham` | 738 | Is it just us, or are data products becoming all the rage? Is Google Trends a da… |
| `274-real-talk-about-synthetic-data-with-winston-li` | 548 | Synthetic data: it's a fascinating topic that sounds like science fiction but is… |
| `275-the-modern-data-job-search-with-albert-bellamy` | 567 | It’s a process few people genuinely enjoy, but it’s one which we all find oursel… |
| `276-bi-is-dead-long-live-bi-with-colin-zima` | 826 | Product managers for BI platforms have it easy. They "just" need to have the dev… |
| `277-anova-i-hardly-know-ya-with-chelsea-parlett-pelleriti` | 640 | Did you know that, upon closer inspection, many a statistical test will reveal t… |
| `278-is-ai-good-at-data-analysis-thats-the-wrong-question-with-juliana-jackson` | 621 | Imagine a world where business users simply fire up their analytics AI tool, ask… |
| `279-the-processes-of-analytics-we-have-thoughts` | 888 | What is "process" in analytics? On the one hand, it can be seen as a detailed se… |
| `280-dashboards-must-die-long-live-dashboards-with-andy-cotgreave` | 1006 | If you didn’t have a visceral reaction to the title for this episode, then you a… |
| `281-analytics-the-view-from-the-corner-office-with-anna-lee` | 730 | From spreadsheets to strategy: what does data look like from the CEO’s chair? Fo… |
| `282-using-and-creating-data-to-understand-pop-culture` | 1259 | Data does not just magically spring into existence. Someone, somewhere, has to d… |
| `283-good-things-can-come-in-small-datasets-with-joe-domaleski` | 1021 | Does size matter? When it comes to datasets, the conventional wisdom seems to be… |
| `284-i-used-to-think-but-not-any-more` | 591 | As the world turns, a couple of things happen: 1) we grow and learn, and 2) the … |
| `285-our-prior-is-that-many-analysts-are-confounded-by-bayesian-statistics` | 651 | Before you listen to this episode, can you quantify how useful you expect it to … |
| `286-metrics-layers-data-dictionaries-maybe-its-all-semantic-layers-with-cindi-howson` | 626 | Semantic layers are having something of a moment, but they’re not actually new a… |
| `287-2025-year-in-review` | 464 | It’s the most…won…derful…tiiiiime…of the year! And by that, we mean it’s the tim… |
| `288-our-llm-suggested-we-chat-about-mcp-kinda-meta-no` | 712 | If there’s one thing that we absolutely knew would be coming along with the incr… |
| `289-the-imperative-of-developing-business-acumen` | 607 | That darn data. It’s so complicated and fragmented and gap-filled and noisy that… |
| `290-always-be-learning` | 846 | From a professional development perspective, you should always be learning: list… |
| `291-the-data-work-that-lives-in-the-shadows` | 667 | We know what the work of the data practitioner is, right? It’s everything from m… |
| `292-ai-without-adult-supervision-with-aubrey-blanche` | 657 | As Kevin McCallister once taught us: just because the house is still standing do… |
| `293-tool-selection-and-the-unhelpfulness-of-feature-comparisons` | 905 | The one rule about the Analytics Power Hour is that we don’t talk about specific… |
| `294-adapting-an-analytics-team-to-an-ai-world` | 838 | AI is moving fast. But so is life. AI is widely recognized as a must-adopt techn… |
| `295-research-and-analytics-the-peanut-butter-and-chocolate-of-data` | 953 | Research and analytics: are they more like peanut butter and chocolate, or more … |
| `296-avoiding-major-oopsies-twymans-law-intuition-and-valuing-accuracy-over-precision` | 834 | What do diamond ring shopping, Uber pricing psychology, and active user metrics … |
| `297-durable-wisdom-in-an-age-of-ai-slop` | 829 | What do colors, soup kitchens, and mountain climbing have in common? They're all… |
| `298-listener-questions-answered-live-from-marketing-analytics-summit` | 1125 | Picture this: four analytics professionals, one live audience, a bunch of submit… |
| `299-ai-can-help-build-the-dashboard-it-cant-build-the-buy-in` | 238 | There are roughly a thousand ways to roll out a new analytics platform, a BI too… |
| `300-are-semantic-layers-really-necessary` | 231 | If you've ever poured months into building a semantic layer only to watch it bec… |
| `302-it-was-a-dark-and-stormy-insight` | 1124 | Here’s a question analysts almost never ask themselves before walking into a roo… |
| `303-funnels-assume-progress-barriers-recognize-reality` | 262 | Twenty years of digital marketing created something of a monster — not a bad one… |
| `304-i-can-haz-ai` | 233 | Everyone’s posting their AI projects online like proud pet owners sharing videos… |
| `305-personal-interest-analytics-chops-career` | 202 | Stephen Follows has spent 15 years turning film-industry curiosity into a career… |
| `307-ai-does-and-does-not-work-for-data-storytelling` | 409 | There's a version of this episode where AI replaces the data visualization exper… |
| `308-ai-changes-everything-analytical-fundamentals-still-apply` | 857 | How do you know whether AI is actually making your organization better? Counting… |
| `310-a-multi-stop-tour-of-ai-in-data-and-analytics` | 203 | It can be hard to hear an AI story these days without wondering how much of it i… |
| `311-starting-an-analytics-company-in-the-ai-era` | 248 | Benn Stancil co-founded Mode back when "moving fast" meant shipping a first vers… |
| `312-sparse-data-doesnt-mean-sparse-value` | 269 | If Lyft's pricing model guesses wrong about how many people will request rides i… |

## Topics

Mapped from the WordPress tags plus per-episode additions (`import/data/topics.json`). Categories are ignored.

| Topic | Episodes |
|---|---:|
| AI | 23 |
| Statistics & Data Science | 70 |
| Experimentation & Testing | 23 |
| Marketing Measurement | 23 |
| Tracking & Implementation | 27 |
| Data & Analytics Engineering | 35 |
| Privacy, Governance & Ethics | 42 |
| Storytelling & Visualization | 58 |
| Stakeholders & Business Value | 106 |
| Careers & Mentorship | 90 |
| Leading Analytics Teams | 64 |
| Industry Trends | 116 |

Episodes with no topics (0): none.

## Links

Each links-list item is a `links` record (rules in `import/lib/links.ts`). A leading "(Book)" or "[Book]" sets the kind and leaves the label; a prefix that names no kind stays in the label.

| Kind | Records | Prefixes as written |
|---|---:|---|
| Book | 288 | Book (235), eBook (6), Book Series (2), Novel (2), Book by Atul Gawande (1), Elea Feit’s Book (1), Book by Sherilyn (1), Book Trilogy (1), Ollllld Book (1), Chris’s book (1), Tim’s book (1), Paperback / audio book (1), Free Books: separate R & Python versions (1) |
| Movie | 28 | Movie (12), Documentary (4), Film (3), TV show (1), Hulu Documentary (1), Netflix Documentary (1), Netflix Show (1), Docu-series (1), Film Soundtrack (1), TV Show (1), Movies (1), Netflix Series (1) |
| Article | 340 | Article (188), Newsletter (18), Blog (13), Blog Post (2), Companion blog post (2), Simo Ahava post (2), Post (2), Substack (2), Moe's Blog Post (1), FlowingData Blog Post (1), The Ad Contrarian Post (1), 2006 Blog Post (1), Blog series (1), Blog post (1), Tealium post (1), Rod Jacka, Panalysis, post (1), Simon Rumble, Poplin Data, post (1), Articles (1), Instagram post (1), Site/Newsletter (1), Chris’s newsletter (1), X Article (1), Article from Range Widely (1), NYT Article (1) |
| Video | 90 | Video (51), YouTube (4), TED Talk (4), YouTube Channel (3), Ted Talk (2), TEDx Talk (1), Helbs' Superweek Presentation (1), Tim's Superweek Presentation (1), YouTube Video (1), TEDx Video (1), Slides (1), Presentation (1), Videos (1) |
| Podcast | 211 | Podcast (179), Podcast Episode (8), Podcast episode (3) |
| Paper/Research | 29 | Paper (15), White Paper (4), Report (1), Academic Paper (1), Research Paper (1), Academic paper (1), MIT Study (1) |
| Tool/Software | 42 | App (5), R Package (3), Shiny App (2), R package (1), Chrome Plugin (1), Platform (1) |
| Website | 8 |  |
| Course | 2 |  |
| Event | 42 | Conference (25), Event (14), Conferences (1) |
| Person | 86 |  |
| Organization | 42 |  |
| Other | 5 |  |
| (none) | 2441 | |

Prefixes left in the label (no kind): Bonus (4), Recipe (3), A New! (2), Canva Template (2), Gen AI At Its Best (2), Google, Adobe, IBM, WordPress, Past Episode, Press Release, DAA, Python, Course, Song, Defender of the Universe, Tweet, FB Group, Twitter Thread, Author, Bagel Map, Vendor, Poet, Framework, Corporate Jingle, Interview, Rock Opera, Tim's Current Fiction Read, Essay, Short Story, Short story, Instagram, Workforce development outreach tour, Soundcloud, Data Viz, Audio, Comic, Rock opera, Markdown file, Website.

Items with no URL (19):

- `025-ab-testing-with-kelly-wortham-from-ey` #2: kelly dot wortham at ey dot com (to get added to Kelly's twice-monthly testing teleconference)
- `052-the-year-in-review-2016` #1: More past episodes than are worth linking to
- `056-live-superweek` #12: Ivan Rečević (again)
- `056-live-superweek` #14: Doug Hall (again)
- `056-live-superweek` #15: Kayleigh Rogers (again)
- `058-analytics-agile-organization-simo-ahava` #3: The lean framework (for agile)
- `058-analytics-agile-organization-simo-ahava` #4: Backlogs
- `058-analytics-agile-organization-simo-ahava` #5: Use cases
- `059-display-ads-ad-fraud-john-nardone` #24: john dot nardone at flashtalking dot com
- `060-people-personality-side-analytics` #20: Emotional Flossing (there is no link, because Michael Helbling has not yet gone public with writing on the topic!)
- `063-trials-tribulations-tool-transitions-nancy-koons` #1: A slew of web analytics platforms -- some now long since defunct. Google away if you're looking for one of those.
- `074-google-cloud-platform-mark-edmondson` #50: googleAuthRVerse Slack Team (no link available -- track down Mark, Tim, or Moe in the Measure Slack to be added)
- `137-data-science-words-an-nlp-meet-cute-for-analysts-with-joe-sutherland` #3: Neuro-Linguistic Programming*
- `214-impostor-syndrome-wait-are-we-even-qualified-to-discuss-that-with-julie-hoyer-and-val-kroll` #5: Val's imposter syndrome diagram:
- `219-to-generalize-or-to-specialize-that-is-the-question` #4: Beware a Culture of Busyness by Adam Waytz
- `220-causal-inference-revisited-dagnabbit` #9: Brave New Work #159 - Help Me Help You: What If Your Coworkers Came with Instructions?
- `279-the-processes-of-analytics-we-have-thoughts` #3: The framework about which Moe was relentlessly grilled:
- `294-adapting-an-analytics-team-to-an-ai-world` #6: Olympics analysis w/ AI by SEER (not published at time of recording, so we intended to track it down before this went live; if you're reading this, Tim's system failed and that did not happen!)
- `294-adapting-an-analytics-team-to-an-ai-world` #9: The diagram that Moe referenced from the above book (also called out two episodes back!):

## Last Calls

From the reviewed Last Calls sheet, `last-calls-reviewed.csv` (not in the repo), applied over the links read from WordPress (rules in `import/lib/reviewed-links.ts`).

| | Count |
|---|---:|
| Sheet rows | 1617 |
| … Y: a link in a Last Call | 531 |
| … N: an ordinary link | 14 |
| … blank: an ordinary link | 958 |
| … Last Calls with no link (never imported) | 114 |
| Last Calls with at least one link | 405 |
| Episodes with a Last Call | 196 |
| … where every link is in a Last Call | 2 |
| Links moved to another person (reassign_to) | 8 |
| Kinds replaced (kind_override) | 4 |
| Dead Last Call links | 18 |
| … pointing at an archive copy | 15 |
| … shown as plain text | 3 |

Dead, with no archive copy:

- `148-forecasting-of-the-political-variety-with-g-elliott-morris` #9: The Stormlight Archive, Books 1-3 by Brandon Sanderson
- `178-the-modern-dashboard-dilemma` #8: The 100 Hour Journey to Getting a Data Science Job Offer by Steven Finkelstein
- `232-the-reality-of-uncertainty-meets-the-imperative-of-actionability-with-michael-kaminsky` #4: (Essay) How to Do Great Work by Paul Graham

## Media

Featured images and inline show-notes images come from the raw import's media files (staged by `stage.ts --media`). Only images an imported episode uses are uploaded. Files are matched on content hash, so a file already in the target is reused and a rerun uploads nothing.

| | Files |
|---|---:|
| Files in the raw import's media | 440 |
| Distinct files the episodes use | 301 |
| Already in the target before this run | 0 |
| Uploaded in this run | 301 |

Images not found, left out:

| Episode | Kind | Source reference | Reason |
|---|---|---|---|
| `248-the-fundamentally-fascinating-world-of-apis-with-marco-palladino` | inline | `https://a.slack-edge.com/production-standard-emoji-assets/14.0/apple-medium/1f9f6.png` | external image (a.slack-edge.com), not in the raw import |

Matched by filename (the WordPress importer left the original URL in the post):

- `257-analyst-use-cases-for-generative-ai` (inline): `http://analyticshour.io/wp-content/uploads/2024/10/whostheasshole.png`: original WordPress URL matched by filename whostheasshole.png
- `regression-it-can-be-extraordinary-ols-ftw-iykyk-with-chelsea-parlett-pelleriti` (inline): `http://analyticshour.io/wp-content/uploads/2025/03/marketing_spend_vs_reality-300x168.png`: WordPress resized copy marketing_spend_vs_reality-300x168.png: the full-size original marketing_spend_vs_reality.png is used

### Featured images

| Episode | Original filename |
|---|---|
| `032-questions-and-answers-with-tom-miller` | `huh.jpg` |
| `033-winning-with-analytics` | `greenmanwalk.jpg` |
| `034-live-from-emetrics-its-the-digital-analytics-power-hour` | `pokemon-2.jpg` |
| `035-is-data-science-the-future-of-web-analytics` | `keepoffrocks.jpg` |
| `036-attribution-revisited-with-jim-novo` | `lovemybookkeeper.jpg` |
| `037-growing-your-career-without-changing-companies` | `peoplesizeperspective.jpg` |
| `038-to-outsource-or-not-outsource-that-is-the-question` | `subwaywarning.jpg` |
| `039-in-defense-of-excel` | `schools.jpg` |
| `040-google-bigquery-with-michael-healy` | `lettersculpture.jpg` |
| `041-the-productization-of-customer-intelligence-with-blair-reeves` | `lottagulls.jpg` |
| `042-data-storytelling-with-brent-dykes` | `firetwirl.jpg` |
| `043-open-source-analytics-with-simon-rumble` | `franklininstitute-1.jpg` |
| `044-artificial-intelligence-with-dennis-mortensen` | `colored_glass_ceiling.jpg` |
| `045-identifying-and-prioritizing-hypotheses` | `bourbonshelves.jpg` |
| `046-measuring-podcasts-at-npr-with-steve-mulder` | `gull_ear.jpg` |
| `047-assessing-analytics-job-descriptions` | `nosingbourbon.jpg` |
| `048-social-media-analytics-with-hayes-davis` | `bourbonmosaic.jpg` |
| `049-the-future-of-tag-management` | `pigfigurines.jpg` |
| `050-internal-analytics-organizational-structures` | `eiffel_structure.jpg` |
| `051-the-1-person-digital-analytics-team-with-moe-kiss` | `laverenne-1.jpg` |
| `052-the-year-in-review-2016` | `sun.jpg` |
| `053-customer-data-platforms-with-todd-belcher-2` | `market_antibes.jpg` |
| `054-pop-analytics-with-kevin-hillstrom` | `redmanstop.jpg` |
| `055-systems-thinking-with-christopher-berry` | `30938331875_f3e2ce8a72_k-1.jpg` |
| `056-live-superweek` | `DSC_7813-audience1.jpg` |
| `057-open-data-brett-hurt-jon-loyens` | `30849873681_cef1e8c204_k.jpg` |
| `058-analytics-agile-organization-simo-ahava` | `28395616452_171ca4ddd3_k.jpg` |
| `059-display-ads-ad-fraud-john-nardone` | `drinkcoffee.jpg` |
| `060-people-personality-side-analytics` | `32953545462_571f9b68be_k.jpg` |
| `061-selling-value-analytics-sayf-sharif` | `16895015565_525225db34_k-1.jpg` |
| `062-role-analyst-end` | `DSC_0242.jpg` |
| `063-trials-tribulations-tool-transitions-nancy-koons` | `33743137266_d67cf41c38_k.jpg` |
| `064-analog-store-analytics-gary-angel` | `28395629892_184a6b820d_k.jpg` |
| `065-digital-analytics-psychological-perspective-dr-liraz-margalit` | `28500600725_c0e78e9bd2_k.jpg` |
| `066-democratization-data` | `34180439012_2d1ae45ae8_k.jpg` |
| `067-r-considering-python` | `3979865255_ab52ebcea6_b.jpg` |
| `068-engaging-local-analytics-community` | `15809588908_45f9459860_k-1.jpg` |
| `069-biases-analyst` | `32940921054_c9b37c4755_k.jpg` |
| `070-case-customer-lifetime-value-dr-peter-fader` | `36083276532_1ff710c287_h-1.jpg` |
| `071-reinforcement-learning-matt-gershoff` | `35445573153_bbfe30a55e_k.jpg` |
| `072-future-digital-analyst-redux` | `27884265924_732e4e13ff_k.jpg` |
| `073-analyst-goes-independent-adam-ribaudo` | `36083379382_d63b0cca85_k-e1505414104857.jpg` |
| `074-google-cloud-platform-mark-edmondson` | `36116242951_d28ad05d7e_k.jpg` |
| `075-pursuit-cross-device-visitor` | `28468719666_57c969fe1b_k.jpg` |
| `076-insights-please-actionable-ones-rod-jacka` | `lettersculpture.jpg` |
| `077-lions-gdpr-bears-oh` | `33497203824_53e0ac4180_k.jpg` |
| `078-2017-year-review` | `26269419361_24fb197173_k.jpg` |
| `079-stakeholder-just-doesnt-get` | `26728021919_4ebec9e13c_k.jpg` |
| `080-making-sh-happen-evan-lapointe` | `33627347982_870d7ecd96_o.jpg` |
| `081-career-growth-conundrum-lead-people-crunch-data` | `34180368252_b67eb23ba7_k.jpg` |
| `bonus-11-lee-isensee-measure-slack-team` | `slack.png` |
| `082-live-superweek-2018` | `dangeroustrio.jpg` |
| `083-kpis-absence-clear-conversion-amy-sample` | `36209283686_1e2c8efd61_k.jpg` |
| `bonus-11-aurelie-pols-privacy-gdpr` | `25323965887_679c553d4c_k.jpg` |
| `084-bayesian-statistics-digital-analyst-dr-elea-mcdonnell-feit` | `25323942797_ffdce02783_k.jpg` |
| `085-moving-beyond-microsoft-excel` | `38448467726_548b98a241_k.jpg` |
| `bonus-hot-takes-from-adobe-summit-2018-with-michael-and-tim` | `DSC_5951-2.jpg` |
| `bonus-11-krista-seiden-growth-marketing` | `DSC_4534-1.jpg` |
| `086-avoiding-analytics-rabbit-holes` | `35417456924_4e04062740_k.jpg` |
| `087-offline-data-in-an-online-world` | `DSC_4303.jpg` |
| `bonus-11-with-chad-sanderson-the-pitfalls-of-a-b-testing` | `38471911332_e7107842f9_k.jpg` |
| `088-user-research-meets-analytics-with-els-aerts` | `37788475314_4fe40f9fd4_k.jpg` |
| `089-bringing-statistics-to-digital-analytics-data-with-matt-policastro` | `33743137266_d67cf41c38_k.jpg` |
| `090-a-new-paradigm-for-privacy-with-sergio-maldonado` | `40283438430_b1bc8004de_k.jpg` |
| `bonus-11-with-michele-kiss-finding-time-to-learn-stuff-like-bigquery` | `Michele-and-Moe-1.jpg` |
| `091-data-literacy-with-a-live-audience-at-marketing-evolution-experience` | `MEE2018.png` |
| `092-a-special-report-data-journalism-meets-business-analytics-with-walt-hickey` | `33399264770_11a1fe8337_k.jpg` |
| `093-the-proclivities-and-primary-perspectives-of-the-analyst` | `32264827274_96b2499634_k.jpg` |
| `094-scaling-a-culture-of-experimentation-with-andrea-burbank` | `40283435820_ed3bb88f5c_k.jpg` |
| `095-the-rise-of-bi-with-taylor-udell` | `4643368431_7f324da178_b.jpg` |
| `bonus-11-with-jodi-daniels-gdpr-and-ccpa-privacy-updates` | `jodidaniels.jpeg` |
| `096-analyzing-online-learning-options-for-the-analyst` | `40283436970_77d01b2efd_k.jpg` |
| `097-finding-and-assessing-analytics-talent-with-simon-rumble` | `33954703020_16c5f37d16_k.jpg` |
| `098-successfully-managing-the-analyst` | `33528334613_5e77f126b1_k.jpg` |
| `099-how-technical-should-the-business-analyst-be-with-simo-ahava` | `42672034860_37c91f953c_k-1.jpg` |
| `100-listener-questions-answered` | `42045852702_989e8a2d43_k.jpg` |
| `101-data-warehouses-vs-data-lakes-with-rohan-dhupelia` | `37617134295_a6465559ce_k.jpg` |
| `102-data-and-disasters-of-the-natural-kind` | `5650432501_98ff66b7be_b.jpg` |
| `103-customer-data-platforms-revisited-with-todd-belcher-from-cdp-resource` | `market_antibes.jpg` |
| `104-getting-the-data-collection-right-with-adam-greco` | `44480998401_1d830a95d9_k.jpg` |
| `105-the-2018-year-in-review-show` | `3688349477_739a557b8e_o-1.jpg` |
| `106-sql-and-the-digital-analyst-with-pawel-kapuscinski` | `2018-12-23-16-58_seed_9344.png` |
| `107-bringing-data-science-to-the-enterprise-with-dr-katie-sasso` | `38471742762_0f2e890176_o.jpg` |
| `108-smart-speaker-measurement-with-steve-mulder-from-npr` | `DSC_8994.jpg` |
| `109-rad-podcast-analytics-with-stacey-goers` | `IMG_2440.jpg` |
| `110-creating-balanced-teams` | `32940763794_d6dbb83490_k.jpg` |
| `111-automation-in-analytics` | `46918864822_6fbb6954ae_k.jpg` |
| `112-demystifying-data-science-with-ian-thomas` | `33224953988_b0c3aae59d_k.jpg` |
| `113-getting-the-most-out-of-conferences` | `39483887494_775f265f73_k.jpg` |
| `114-itp-2-0-2-1-whatever-it-takes` | `46056980215_5ea2a396cd_k.jpg` |
| `115-build-vs-buy-and-the-tradeoffs-therein-with-june-dershewitz` | `43571574695_6dd77f58b1_o.jpg` |
| `116-analytics-education-at-scale-with-justin-cutroni-from-google` | `41371428974_90a864f282_k.jpg` |
| `117-whats-in-a-job-title-maybe-the-data-shows` | `47129740771_1c5d7e6670_o-e1560864128462.jpg` |
| `118-ethics-in-ai-with-finn-lattimore` | `DSC_1590-e1560864367461.jpg` |
| `119-marketing-analytics-summit` | `slack-imgs.com_.jpg` |
| `120-causal-inference` | `Casual-Interference-Gnome-e1561880324633.jpg` |
| `121-onboarding-the-analyst` | `32249316477_20f903c2c1_k.jpg` |
| `122-dealing-with-disparate-stakeholders-with-astrid-illum` | `33783771905_ac5be584ce_k.jpg` |
| `123-ad-fraud-with-dr-augustine-fou` | `rock-n-roll-monkey-R4WCbazrD1g-unsplash-e1567839517677.jpg` |
| `124-working-with-image-data-with-ali-vanderveld` | `peter-secan-kKXBw9Exn30-unsplash-e1569158941393.jpg` |
| `125-modern-browsers-and-the-destruction-of-the-analysts-dreams-with-cory-underwood` | `christina-branco-7P-wc2Z2Ujs-unsplash-1-e1570363306856.jpg` |
| `126-challenging-controversial-data-with-emily-oster` | `RCC_-_DTS_HOME_52.jpg` |
| `127-the-death-of-multi-touch-attribution-with-priscilla-cheung` | `katrin-leinfellner-v9deD75EaRw-unsplash-e1572875510123.jpg` |
| `neuroscience-the-customer-experience-and-the-data-therein-with-diana-lucaci` | `robina-weermeijer-so1L3jsdD3Y-unsplash.jpg` |
| `data-accuracy-and-completeness-with-yali-sassoon` | `kim-giseok-tU0jPrumTPQ-unsplash.jpg` |
| `data-stories-with-nancy-duarte` | `alex-litvin-MAYsdoYpGuk-unsplash.jpg` |
| `131-2019-year-in-review` | `chirag-saini-FgNyemdKRA8-unsplash.jpg` |
| `132-reporting-vs-analysis` | `stephen-dawson-qwtCeJ5cLYs-unsplash.jpg` |
| `133-server-side-vs-client-side-tracking-with-mike-robins` | `par-parsson-yuMpfx-C0A8-unsplash.jpg` |
| `134-these-are-a-few-of-our-favorite-analytics-tips` | `Sound-of-Music.jpg` |
| `135-daph-at-superweek` | `Screenshot-2020-02-21-at-12.44.48-PM.png` |
| `136-an-analyst-and-a-cro-walk-into-a-podcast` | `angelo-ebenal-UtepgJyYqWM-unsplash.jpg` |
| `137-data-science-words-an-nlp-meet-cute-for-analysts-with-joe-sutherland` | `andres-urena-39MVKfRm3TA-unsplash.jpg` |
| `138-pants-optional-spreadsheeting-when-the-analyst-works-remotely` | `dillon-shook-3iPKIXVXv_U-unsplash.jpg` |
| `episode-139-running-an-effective-workshop-with-jody-weir` | `amanda-jones-feLC4ZCxGqk-unsplash.jpg` |
| `episode-140-the-analyst-as-cartographer-customer-journey-mapping-with-monica-weiler` | `raphael-biscaldi-rE3kbKmLmhE-unsplash.jpg` |
| `episode-141-the-state-of-martech-analytically-speaking-with-david-raab` | `nasa-hI5dX2ObAs-unsplash.jpg` |
| `episode-142-analytics-tribe-of-mentors-with-jen-yacenda` | `niko-lewman-S8vkQ4xK66Y-unsplash.jpg` |
| `episode-143-these-are-a-few-more-of-our-favorite-analytics-tips` | `edin-ibrahimi-yqKvgLAS5gM-unsplash.jpg` |
| `episode-144-landing-the-dream-data-job-with-ollie-darmon` | `andrew-neel-cckf4TsHAuw-unsplash.jpg` |
| `covid-19-analysts-policy-and-black-swans-with-gary-angel` | `jason-leung-SzQzjwEYpZI-unsplash.jpg` |
| `146-the-manager-analyst-relationship` | `Ebmv2iWWkAAPC5O.png` |
| `147-the-podcast-book-club` | `patrick-tomasso-Oaqk7qqNh_c-unsplash.jpg` |
| `148-forecasting-of-the-political-variety-with-g-elliott-morris` | `element5-digital-T9CXBZLUvic-unsplash.jpg` |
| `149-making-statistics-accessible-with-chelsea-parlett-pelleriti` | `roman-mager-5mZ_M06Fc9g-unsplash.jpg` |
| `150-the-curiosity-of-the-analyst-with-debbie-berebichez` | `manja-vitolic-gKXKBY-C-Dk-unsplash.jpg` |
| `151-the-rise-of-the-analytics-engineer-with-claire-carroll` | `chuttersnap-zknoX_s49GQ-unsplash.jpg` |
| `152-fostering-a-positive-data-culture` | `girl-with-red-hat-dst8x5ScJPE-unsplash.jpg` |
| `153-remote-from-the-start-consulting-without-headquarters-with-laura-stude` | `Resized-mikey-harris-kw0z6RyvC0s-unsplash.jpg` |
| `154-podcast-movie-club-the-social-dilemma` | `daria-nepriakhina-gGoi4QTXXBA-unsplash.jpg` |
| `155-attribution-without-cookies-with-joe-sutherland` | `florian-schmetz-fbCtFV3FkfE-unsplash.jpg` |
| `156-giving-back-to-the-community-and-solving-talent-challenges-with-rob-jackson` | `mr-bochelly-IBKyH0V3rew-unsplash.jpg` |
| `157-2020-year-in-review-episode` | `byron-johnson-ec2SZSGPwJA-unsplash.jpg` |
| `158-the-evolution-of-testing-optimization-looking-back-and-looking-forward-with-ton-wesseling` | `tito-pixel-KBPzLjwdFbI-unsplash.jpg` |
| `159-is-digital-advertising-a-bubble-ready-to-burst-with-tim-hwang` | `andriyko-podilnyk-tmOpbECoARc-unsplash.jpg` |
| `160-data-reliability-and-observability-with-barr-moses` | `alex-franzelin-7HVGbM4JilI-unsplash.jpg` |
| `161-preparing-for-being-an-ooo-analyst` | `matthew-lee-apDMV6oQQhg-unsplash.jpg` |
| `rebroadcast-110-creating-balanced-teams-and-avoiding-groupthink-with-aubrey-blanche-alison-vorsatz` | `32940763794_d6dbb83490_k-1140x761-1.jpg` |
| `51-rebroadcast-the-1-person-digital-analytics-team` | `laverenne-1.jpg` |
| `88-rebroadcast-user-research-meets-analytics` | `37788475314_4fe40f9fd4_k.jpg` |
| `70-rebroadcast-the-case-for-customer-lifetime-value-with-dr-peter-fader` | `36083276532_1ff710c287_h-1.jpg` |
| `126-rebroadcast-when-the-data-contradicts-conventional-wisdom-with-emily-oster` | `RCC_-_DTS_HOME_52.jpg` |
| `117-rebroadcast-whats-in-a-job-title-maybe-the-data-shows-with-maryam-jahanshahi` | `117.jpg` |
| `84-rebroadcast-bayesian-statistics-and-the-digital-analyst-with-dr-elea-feit` | `25323942797_ffdce02783_k.jpg` |
| `65-rebroadcast-digital-analytics-from-a-psychological-perspective-with-liraz-margalit` | `28500600725_c0e78e9bd2_k.jpg` |
| `130-rebroadcast-data-stories-with-nancy-duarte` | `alex-litvin-MAYsdoYpGuk-unsplash.jpg` |
| `171-were-back-plus-cassies-ideas` | `luca-upper-Z-4kOr93RCI-unsplash.jpg` |
| `172-data-translator-how-about-a-data-detective-with-tim-harford` | `blake-wisz-k6vEu5I-dE-unsplash.jpg` |
| `173-changing-directions-when-unintentional-data-skeptics-are-at-the-helm-with-ben-lindbergh` | `neonbrand-2PMH43yG9eU-unsplash.jpg` |
| `174-who-sits-where-and-why-and-how-with-the-data` | `travelnow-or-crylater-rSawZb7QJoE-unsplash.jpg` |
| `175-searching-to-be-a-better-analyst-with-wil-reynolds` | `chris-murray-PLgY0KpeL-g-unsplash.jpg` |
| `176-analytics-on-the-high-seas-data-at-the-helm-of-an-aircraft-carrier-with-capt-paul-lanzilotta` | `1919px-USS_Gerald_R._Ford_CVN-78_underway_on_8_April_2017.jpeg` |
| `177-design-thinking-empathy-and-the-analyst-with-hilary-parker` | `pine-watt-3_Xwxya43hE-unsplash.jpg` |
| `178-the-modern-dashboard-dilemma` | `mandy-troyer-SI2lutl6doQ-unsplash.jpg` |
| `179-teaching-data-nerds-how-to-work-with-people-with-james-hayes` | `christina-wocintechchat-com-VpcgTEKerEQ-unsplash.jpg` |
| `180-media-mix-modeling-does-it-deserve-at-least-a-third-of-our-love` | `mike-petrucci-f6Xv0xs9JWg-unsplash.jpg` |
| `181-qualitative-quantitative-a-meet-cute-for-the-ages-with-jenni-bruckman` | `paul-skorupskas-7KLa-xLbSXA-unsplash.jpg` |
| `182-making-better-decisions-and-being-useful-with-cassie-kozyrkov` | `caleb-jones-J3JMyXWQHXU-unsplash-1.jpg` |
| `183-2021-year-in-review` | `jakob-cotton-UQJf6y91zZs-unsplash.jpg` |
| `184-psychological-safety-and-analytics-with-j-d-long` | `timothy-dykes-LhqLdDPcSV8-unsplash.jpg` |
| `185-these-are-some-more-of-our-favorite-tips` | `chase-mcbride-3EgcrRgBPuQ-unsplash.jpg` |
| `186-where-to-work-so-many-types-of-companies-to-choose-from` | `alexander-schimmeck-Aohf8gqa7Zc-unsplash.png` |
| `187-k-p-i-three-letters-at-the-root-of-analytical-angst` | `alexander-schimmeck-Aohf8gqa7Zc-unsplash-1.png` |
| `bonus-women-in-analytics-and-the-dataconnect-conference-rehgan-avon` | `61c0ce682935147302cb1c70_DataConnect-Website-Image.png` |
| `188-machiavelli-for-international-womens-day-w-stacey-vanek-smith` | `nicola-pavan-TWqEt_jwW2s-unsplash.jpg` |
| `189-the-many-hats-of-the-chief-data-officer-with-mai-alowaish` | `clem-onojeghuo-vU2MmvDCmUo-unsplash.jpg` |
| `190-i-see-your-data-layer-and-raise-you-a-metrics-layer-with-benn-stancil` | `amanda-jones-fDtePwt9DdA-unsplash.jpg` |
| `191-people-analytics-data-in-the-service-of-workforce-effectiveness-with-andrew-marritt` | `annie-spratt-dWYU3i-mqEo-unsplash.jpg` |
| `192-one-dimension-of-data-strategy-approaching-data-work-strategically-with-emilie-schario` | `zdenek-machacek-HYTwWSE5ztw-unsplash.jpg` |
| `193-the-modern-data-culture-stack-with-prukalpa-sankar` | `vladimir-mokry-G-4wX5tZNuE-unsplash.jpg` |
| `194-can-data-help-optimize-the-post-covid-office-with-david-stella` | `mitchell-kmetz-ztVcGTSD8xw-unsplash.jpg` |
| `195-web3-web4-whatever-it-nftakes-with-anthony-mandelli` | `sean-foster-8sqOhZ_4LrY-unsplash.jpg` |
| `196-offline-customer-data-in-a-connected-world-with-angela-bassa` | `yoonjae-baik-p7MsAMLSbbU-unsplash.jpg` |
| `197-did-the-dungeon-master-just-pass-the-turing-test-with-hilary-mason` | `timothy-dykes-jfovL-sc0tQ-unsplash.jpg` |
| `198-live-from-marketing-analytics-summit` | `grant-cai-9xjdQ8-zLKI-unsplash.jpg` |
| `199-media-measurement-revisited-matched-markets-media-mix-and-more-with-john-wallace` | `dimas-aditya-8dvTZPVEJWk-unsplash.jpg` |
| `200-hey-jim-you-dont-look-a-day-over-200-episodes-with-jim-cain` | `201.jpg` |
| `201-getting-to-clarity-about-statistical-uncertainty-with-dr-rebecca-goldin` | `zsun-fu-b4D7FKAghoE-unsplash.jpg` |
| `202-owning-vs-helping-in-analytics` | `zac-durant-_6HzPU9Hyfg-unsplash.jpg` |
| `203-is-analytics-addicted-to-complexity-with-frederik-werner` | `203_1.jpeg` |
| `204-data-as-a-product-with-eric-weber` | `kelli-mcclintock-GopRYASfsOc-unsplash.jpg` |
| `205-nailing-the-data-science-analytics-job-interview-with-jay-feng` | `205.jpg` |
| `206-ai-through-a-social-justice-lens-with-renee-cummings` | `philippe-oursel-pWhx6q22d_I-unsplash.jpg` |
| `207-data-visualization-in-a-low-attention-world-with-philip-bump` | `208.jpg` |
| `208-charting-your-path-into-data-leadership-with-katie-bauer` | `208_v2-1024x768-1.jpeg` |
| `209-2022-year-in-review-with-josh-crowhurst` | `paul-atreides-celebrating-new-years-eve-hypersonic-8k-stunning-quality-octane-render-trending-o-null-1024x1024-1.jpg` |
| `210-kicking-off-the-year-with-culture-with-aaron-dignan` | `210-e1673195346414.jpg` |
| `211-what-to-do-next` | `211.jpg` |
| `212-innovation-through-analytics-within-the-enterprise-with-dr-tiffany-perkins-munn` | `212.jpg` |
| `213-data-contracts-what-they-are-their-role-and-their-evolution-with-shane-murray` | `213.jpg` |
| `214-impostor-syndrome-wait-are-we-even-qualified-to-discuss-that-with-julie-hoyer-and-val-kroll` | `215.jpg` |
| `215-a-very-real-talk-about-simulation-with-frances-sneddon` | `215-1.jpg` |
| `216-operationalizing-a-culture-of-experimentation-with-lukas-vermeer` | `Image-from-iOS-scaled.jpg` |
| `217-rethinking-privacy-with-jodi-daniels` | `217.jpg` |
| `218-delivering-value-by-listening-for-problems-with-matty-wishnow` | `218.jpg` |
| `219-to-generalize-or-to-specialize-that-is-the-question` | `219.jpg` |
| `220-product-management-for-data-products-and-data-platforms-with-austin-byrne` | `220.jpg` |
| `220-causal-inference-revisited-dagnabbit` | `221.jpg` |
| `222-a-is-for-analytics-agency-acquisitions-with-bob-morris` | `222.jpg` |
| `223-explainability-in-ai-with-dr-janet-bastiman` | `223.png` |
| `224-the-chronic-undervaluing-of-analyst-communication-skills` | `224.jpg` |
| `225-from-stakeholder-buy-in-to-stakeholder-knowledge-of-what-that-means` | `225.jpg` |
| `226-training-analysts-to-be-curious-and-use-business-context-with-marybeth-maskovas` | `226.jpg` |
| `227-demystifying-complex-data-science-concepts-for-non-technical-audiences-with-dr-nicholas-cifuentes-goodbody` | `227.jpg` |
| `228-what-ai-cant-do-with-dr-brandeis-marshall` | `228.jpg` |
| `229-data-and-the-abcs-series-a-b-and-c-that-is-with-samantha-wong` | `229.jpg` |
| `230-first-we-must-discover-then-we-can-explore-with-viyaleta-apgar` | `230.jpg` |
| `231-estimating-the-effort-for-analytics-projects` | `231.jpg` |
| `232-the-reality-of-uncertainty-meets-the-imperative-of-actionability-with-michael-kaminsky` | `232.jpg` |
| `233-analytics-mentors-having-one-being-one` | `nadir-syzygy-den6gTowZKs-unsplash.jpg` |
| `234-establishing-expectations-for-analysts` | `234.jpg` |
| `235-2023-year-in-review-with-josh-crowhurst` | `235.jpg` |
| `236-the-ai-ecosystem-with-matthew-lynley` | `236.jpg` |
| `237-crossing-the-chasm-from-the-data-to-meaningful-outcomes-with-kathleen-maley` | `237.jpg` |
| `238-the-many-problems-in-dealing-with-data-problems` | `238.jpg` |
| `239-non-technical-backgrounds-in-the-modern-analytical-world-with-kirsten-lum` | `239.jpg` |
| `240-asking-better-questions-with-taylor-buonocore-guthrie` | `240.jpg` |
| `241-the-analysts-underutilized-tool-the-sketchbook-with-dan-white` | `242.jpg` |
| `marketing-analytics-summit-is-nigh` | `mas24_1200x628_hms_power_hour-3.jpg` |
| `242-the-rise-and-fall-of-data-communities-with-pedram-navid` | `242.jpg` |
| `243-being-data-driven-a-statistical-process-control-perspective-with-cedric-chin` | `243.jpg` |
| `244-data-is-everywhere-why-do-we-limit-ourselves-by-default` | `elena-mozhvilo-lVGr-HFxAfE-unsplash-scaled.jpg` |
| `245-dear-aph-y-an-analytics-advice-call-in-show` | `pavan-trikutam-71CjSSB83Wo-unsplash-1.jpg` |
| `246-ive-got-99-analytical-methodologies-and-need-to-pick-just-one` | `gunnar-bengtsson-5t7vrCXrFMI-unsplash.jpg` |
| `247-professional-development-analytically-speaking-with-helen-crossley` | `247-e1717746441931.jpg` |
| `248-the-fundamentally-fascinating-world-of-apis-with-marco-palladino` | `248-1024x768-1.jpg` |
| `249-three-humans-and-an-ai-at-marketing-analytics-summit` | `249-e1720165268886.jpg` |
| `250-real-world-data-rwd-lessons-from-healthcare-land-with-dr-lewis-carpenter` | `250-scaled-e1721344413362.jpg` |
| `251-the-continued-rise-of-the-analytics-engineer` | `251.jpg` |
| `252-the-ever-shifting-operating-environment-of-the-data-professional` | `252.jpg` |
| `253-adopting-a-just-in-time-just-enough-data-mindset-with-matt-gershoff` | `253.jpg` |
| `254-is-your-use-of-benchmarks-above-average-with-eric-sandosham` | `254-e1726151692976.jpg` |
| `255-dear-aph-y-career-inflection-points` | `255.jpg` |
| `256-live-at-measurecamp-chicago` | `1000007537-1.png` |
| `257-analyst-use-cases-for-generative-ai` | `257.jpg` |
| `258-goals-kpis-and-targets-oh-my-with-tim-wilson` | `258.jpg` |
| `259-dateline-data` | `259.jpg` |
| `260-once-upon-a-data-story-with-duncan-clark` | `260.jpg` |
| `261-2024-year-in-review` | `261.jpg` |
| `262-2025-will-be-the-year-of-with-barr-moses` | `262.jpg` |
| `bonus-2024-listener-survey-wrapped` | `bonus_listener_survey.jpg` |
| `263-analytics-the-right-way` | `analytics-podcast.png` |
| `264-when-the-analysts-toolbox-includes-assessing-the-zeitgeist-with-erika-olson` | `264.jpg` |
| `265-connected-wellness-in-the-age-of-ai-with-michael-tiffany` | `265.jpg` |
| `266-ai-projects-from-obstacles-to-opportunities` | `266.jpg` |
| `regression-it-can-be-extraordinary-ols-ftw-iykyk-with-chelsea-parlett-pelleriti` | `267.jpg` |
| `268-you-get-an-insight-and-you-get-an-insight-with-chris-kocek` | `gio-bartlett-syexL_Ke5V8-unsplash.jpg` |
| `269-the-ins-and-outs-of-outliers-with-brett-kennedy` | `269.jpg` |
| `270-ai-and-the-analyst-weve-got-it-all-figured-out` | `270.png` |
| `271-it-might-be-irrational-but-lets-talk-behavioral-science-with-lindsay-juarez` | `271.jpg` |
| `272-when-the-metric-is-calculated-and-complex-with-dan-mccarthy` | `272.jpg` |
| `273-data-products-are-assets-platforms-warehouses-infrastructure-oh-dear-with-eric-sandosham` | `273.jpg` |
| `274-real-talk-about-synthetic-data-with-winston-li` | `274.jpg` |
| `275-the-modern-data-job-search-with-albert-bellamy` | `275.jpg` |
| `276-bi-is-dead-long-live-bi-with-colin-zima` | `276.jpg` |
| `277-anova-i-hardly-know-ya-with-chelsea-parlett-pelleriti` | `277.jpg` |
| `278-is-ai-good-at-data-analysis-thats-the-wrong-question-with-juliana-jackson` | `278.jpg` |
| `279-the-processes-of-analytics-we-have-thoughts` | `279.jpg` |
| `280-dashboards-must-die-long-live-dashboards-with-andy-cotgreave` | `280.jpg` |
| `281-analytics-the-view-from-the-corner-office-with-anna-lee` | `281.jpg` |
| `282-using-and-creating-data-to-understand-pop-culture` | `282.jpg` |
| `283-good-things-can-come-in-small-datasets-with-joe-domaleski` | `283.jpg` |
| `284-i-used-to-think-but-not-any-more` | `284-scaled.jpg` |
| `285-our-prior-is-that-many-analysts-are-confounded-by-bayesian-statistics` | `285.jpg` |
| `286-metrics-layers-data-dictionaries-maybe-its-all-semantic-layers-with-cindi-howson` | `286.jpg` |
| `287-2025-year-in-review` | `287.jpg` |
| `288-our-llm-suggested-we-chat-about-mcp-kinda-meta-no` | `288.jpg` |
| `289-the-imperative-of-developing-business-acumen` | `289-scaled.jpg` |
| `290-always-be-learning` | `290.jpg` |
| `291-the-data-work-that-lives-in-the-shadows` | `291.jpg` |
| `292-ai-without-adult-supervision-with-aubrey-blanche` | `292.jpg` |
| `293-tool-selection-and-the-unhelpfulness-of-feature-comparisons` | `293.jpg` |
| `294-adapting-an-analytics-team-to-an-ai-world` | `294.jpg` |
| `295-research-and-analytics-the-peanut-butter-and-chocolate-of-data` | `295.jpg` |
| `296-avoiding-major-oopsies-twymans-law-intuition-and-valuing-accuracy-over-precision` | `296.jpg` |
| `297-durable-wisdom-in-an-age-of-ai-slop` | `297.jpg` |
| `298-listener-questions-answered-live-from-marketing-analytics-summit` | `298.jpg` |
| `299-ai-can-help-build-the-dashboard-it-cant-build-the-buy-in` | `299.jpg` |
| `300-are-semantic-layers-really-necessary` | `ep300-jens-lelie-forest-paths.jpg` |
| `301-it-turns-out-analysts-are-natural-ai-crafters` | `ep301-featured-scaled.jpg` |
| `302-it-was-a-dark-and-stormy-insight` | `ep302-featured.jpg` |
| `303-funnels-assume-progress-barriers-recognize-reality` | `ep303-featured.jpg` |
| `304-i-can-haz-ai` | `304.png` |
| `305-personal-interest-analytics-chops-career` | `ep305-featured.jpg` |
| `306-decision-support-has-been-the-point-all-along` | `ep306-featured.jpg` |
| `307-ai-does-and-does-not-work-for-data-storytelling` | `ep307-featured.jpg` |
| `308-ai-changes-everything-analytical-fundamentals-still-apply` | `ep308-featured.jpg` |
| `309-interviewing-in-a-dynamically-evolving-job-market` | `ep309-featured.jpg` |
| `310-a-multi-stop-tour-of-ai-in-data-and-analytics` | `ep310-featured.jpg` |
| `311-starting-an-analytics-company-in-the-ai-era` | `ep311-featured.jpg` |
| `312-sparse-data-doesnt-mean-sparse-value` | `ep312-featured.jpg` |
| `313-2026-year-in-review` | `ep313-featured.jpg` |

Without a featured image in the source (the site shows its navy tile): `001-becoming-a-better-digital-analyst`, `002-what-is-a-dashboard`, `003-taming-the-digital-analytics-technology-stack`, `004-as-an-analyst-when-is-it-time-to-move-on`, `005-big-data-what-an-executive-needs-to-know`, `006-what-is-the-space-for-tools-that-arent-google-analytics-or-adobe-analytics`, `007-how-can-analysts-effectively-build-out-their-technical-chops`, `008-building-an-analytics-team`, `009-working-with-business-stakeholders`, `010-reviewing-the-latest-cmosurvey-org-survey-results`, `011-these-are-a-few-of-our-favorite-insights`, `012-the-governance-of-the-data`, `013-musings-on-the-measurement-of-display-media`, `014-mobile-measurement-with-lee-isensee`, `015-digital-analyst-skills-vs-talents`, `016-digital-analytics-without-a-clear-online-conversion`, `017-data-visualization-and-communication-with-lea-pica`, `018-analytics-advice-for-the-recent-grad`, `019-r-u-curious-about-r`, `020-can-data-curtail-culture-and-creativity-a-corporate-conundrum`, `021-analytics-in-sports-with-ben-gaines`, `022-wearables-measurement-and-monetization-oh-my-with-david-mcbride`, `023-a-european-view-of-analytics-with-matthias-bettag`, `024-women-in-digital-analytics-with-krista-seiden`, `025-ab-testing-with-kelly-wortham-from-ey`, `026-the-power-hour-year-in-review`, `027-digital-transformation-with-gary-angel`, `028-attribution`, `029-reflections-on-the-history-of-digital-analytics-with-jim-sterne`, `030-2016-predictions-for-digital-analytics`, `031-personalization-the-other-faustian-bargain`.
