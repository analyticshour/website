// Is this episode public yet? The one rule every public page goes by: home,
// /episodes/, episode pages, search and the sitemap (docs/decisions/0004-public-yet.md).
//
//   An episode is public when it is published, not in the trash, and its
//   publish date has passed. One without a publish date isn't public.
//
// Written three times, because each reader needs its own form; kept together
// here, and test/public-yet.test.ts holds them to the same answers.
// No imports: the tests load this file without Astro.

/** For raw SQL: a condition on an ec_episodes row, under the alias the query gives it. */
export const publicYetSql = (alias: string) =>
	`${alias}.status = 'published' AND ${alias}.deleted_at IS NULL AND julianday(${alias}.published_at) <= julianday('now')`;

/** For getEmDashCollection: spread into its options. EmDash leaves out the trash itself, and stores dates as UTC "…T06:05:00.000Z". */
export const publicYetFilter = (now = new Date()) => ({
	status: "published" as const,
	where: { published_at: { lte: now.toISOString() } },
});

/** For one entry already loaded. EmDash doesn't load entries in the trash. */
export const isPublicYet = (ep: { status?: string | null; publishedAt?: Date | null }, now = new Date()) =>
	ep.status === "published" && !!ep.publishedAt && ep.publishedAt.getTime() <= now.getTime();
