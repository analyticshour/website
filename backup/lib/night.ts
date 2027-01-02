// When the nightly backup is due, what its files are called, and which ones go.

export const KEEP_DAYS = 30;
/** Minutes after midnight, Eastern: 4:30 AM, well clear of an episode's 1:05 AM. */
const DUE_MINUTE = 4 * 60 + 30;

const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/** The Eastern date (YYYY-MM-DD) and minute of the day. */
export function eastern(now: Date): { date: string; minute: number } {
	const p = Object.fromEntries(parts.formatToParts(now).map((x) => [x.type, x.value]));
	return { date: `${p.year}-${p.month}-${p.day}`, minute: Number(p.hour) * 60 + Number(p.minute) };
}

export const fileName = (database: string, date: string) => `${database}-${date}.sqlite.gz`;
/** The date in a backup's name; null for any other file. */
export function dateOf(database: string, name: string): string | null {
	return name.startsWith(`${database}-`) ? (/^(\d{4}-\d{2}-\d{2})\.sqlite\.gz$/.exec(name.slice(database.length + 1))?.[1] ?? null) : null;
}

/** Started every hour: due from 4:30 AM until today's copy exists, so a missed or failed run is tried again. */
export function isDue(database: string, names: string[], now: Date): boolean {
	const { date, minute } = eastern(now);
	return minute >= DUE_MINUTE && !names.includes(fileName(database, date));
}

/** The copies more than KEEP_DAYS old. Anything else in the folder is left alone. */
export function expired(database: string, names: string[], now: Date): string[] {
	const oldest = new Date(Date.parse(`${eastern(now).date}T00:00:00Z`) - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
	return names.filter((n) => (dateOf(database, n) ?? oldest) < oldest);
}
