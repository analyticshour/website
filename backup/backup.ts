// Copies the site's database and media files to a folder outside Cloudflare (#136;
// docs/decisions/0008-backups.md). How to set it up and restore: docs/production.md, "Backups".
//
//   node backup/backup.ts --to "<folder>"                 a backup now
//   node backup/backup.ts --to "<folder>" --install       a backup every night on this Mac
//   node backup/backup.ts --uninstall
//
// In the folder (it must exist): database/aph-production-YYYY-MM-DD.sqlite.gz, one a day,
// kept 30 days; media/, a copy of every file, from which nothing is ever deleted.
//
// It only reads from Cloudflare. Its token can't write, and comes from the macOS keychain
// (docs/credentials.md) straight into memory, never printed. The copies hold personal data
// (names, email and postal addresses): the folder must be private.
//
// Installed, macOS starts it every hour with --if-due: from 4:30 AM Eastern it makes what
// that day still lacks (database, media). If it fails, Tim gets one Slack message a day.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync, gzipSync } from "node:zlib";
import { d1Ids, d1Run } from "../publish/lib/store.ts";
import { checkCopy, copyDatabase } from "./lib/copy.ts";
import { copyFiles } from "./lib/files.ts";
import { eastern, expired, fileName, isDue } from "./lib/night.ts";

const SITES = {
	production: { d1: "aph-production", bucket: "aph-media-production" },
	staging: { d1: "aph-site-staging", bucket: "aph-site-staging-media" },
} as const;
const LABEL = "io.analyticshour.backup";
const plist = join(homedir(), "Library/LaunchAgents", `${LABEL}.plist`);
const log = join(homedir(), "Library/Logs/aph-backup.log");
// The Eastern dates of the last good database copy, media copy and Slack message. Losing it costs one extra backup.
type State = { to?: string; database?: string; media?: string; alerted?: string };
const stateFile = join(homedir(), "Library/Application Support/aph-backup/state.json");
const siteDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "site");

const die = (msg: string): never => {
	console.error(`error: ${msg}`);
	process.exit(2);
};
const say = (msg: string) => console.log(`${new Date().toISOString()} ${msg}`);
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

const { values: args } = parseArgs({
	options: { to: { type: "string" }, site: { type: "string", default: "production" }, install: { type: "boolean" }, uninstall: { type: "boolean" }, "if-due": { type: "boolean" } },
});

function keychain(service: string): string {
	try {
		return execFileSync("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 30_000 }).trim();
	} catch {
		return "";
	}
}
const launchctl = (...a: string[]) => execFileSync("launchctl", a, { stdio: ["ignore", "ignore", "pipe"] });
const stop = () => {
	try {
		launchctl("bootout", `gui/${process.getuid!()}/${LABEL}`);
	} catch {} // wasn't running
};

if (args.uninstall) {
	stop();
	rmSync(plist, { force: true });
	console.log("The nightly backup is off. The copies made so far are still there.");
	process.exit();
}
if (!Object.hasOwn(SITES, args.site)) die("--site must be production or staging");
const site = SITES[args.site as keyof typeof SITES];
if (!args.to) die('--to "<folder>" is missing');
const folder = resolve(args.to!);

if (args.install) {
	if (args.site !== "production") die("only production's backup is scheduled");
	if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) die(`there is no folder ${folder}. Make it first, in Drive, and keep it private`);
	const xml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
	// Homebrew's own path for node names its version, and goes with the next upgrade.
	const node = ["/opt/homebrew/bin/node", "/usr/local/bin/node"].find((p) => statSync(p, { throwIfNoEntry: false }) && realpathSync(p) === realpathSync(process.execPath)) ?? process.execPath;
	const command = [node, fileURLToPath(import.meta.url), "--to", folder, "--if-due"];
	mkdirSync(dirname(plist), { recursive: true });
	writeFileSync(
		plist,
		`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${LABEL}</string>
<key>ProgramArguments</key><array>${command.map((c) => `<string>${xml(c)}</string>`).join("")}</array>
<key>StartCalendarInterval</key><dict><key>Minute</key><integer>30</integer></dict>
<key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>${xml(log)}</string>
<key>StandardErrorPath</key><string>${xml(log)}</string>
</dict></plist>
`,
	);
	stop();
	// Forget today's, so that the first run under macOS is a full one, while someone is there to
	// allow it into Google Drive: that permission is separate from Terminal's.
	rmSync(stateFile, { force: true });
	// The old job may take a moment to go, and until then macOS refuses the new one.
	for (let attempt = 1; ; attempt++) {
		try {
			launchctl("bootstrap", `gui/${process.getuid!()}`, plist);
			break;
		} catch (e: any) {
			if (attempt === 10) die(`macOS didn't start the nightly backup, so it is OFF: ${String(e.stderr ?? e.message).trim()}. Run this again`);
			await new Promise((r) => setTimeout(r, 1000));
		}
	}
	console.log(`The nightly backup is on. Past 4:30 AM Eastern, a full run starts now: if macOS asks whether "node" may use files in Google Drive, allow it. In a few minutes the log has a "database:" and a "media:" line:\n${log}`);
	process.exit();
}

const now = new Date();
const today = eastern(now).date;
let state: State = {};
try {
	const saved = JSON.parse(readFileSync(stateFile, "utf8")) as State;
	if (saved.to === folder) state = saved;
} catch {} // the first run
function done(what: "database" | "media" | "alerted"): void {
	if (args.site !== "production") return;
	state = { ...state, to: folder, [what]: today };
	mkdirSync(dirname(stateFile), { recursive: true });
	writeFileSync(stateFile, JSON.stringify(state));
}

async function slack(text: string): Promise<void> {
	const hook = keychain("aph-sticker-slack-webhook");
	if (!hook) return say("no Slack message: the keychain has no aph-sticker-slack-webhook");
	const res = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) }).catch((e: Error) => e);
	if (res instanceof Error || !res.ok) return say(`the Slack message failed: ${res instanceof Error ? res.name : `HTTP ${res.status}`}`);
	done("alerted"); // only one that arrived counts: with the network down, the next hour tries again
}

async function backUpMedia(token: string): Promise<void> {
	const { accountId } = d1Ids(siteDir, site.d1);
	const { total, copied, failed } = await copyFiles({ accountId, name: site.bucket, token }, join(folder, "media"), today);
	say(`media: ${total} files, ${copied} new or changed, ${failed.length} failed`);
	for (const f of failed) say(`  ${f}`);
	if (failed.length) throw new Error(`${failed.length} of ${total} files couldn't be copied, first ${failed[0]}`);
}

async function backUpDatabase(token: string): Promise<void> {
	const { accountId, databaseId } = d1Ids(siteDir, site.d1);
	const dir = join(folder, "database");
	mkdirSync(dir, { recursive: true });
	// Left by a run that was cut off. They hold personal data, so they don't stay.
	for (const name of readdirSync(dir)) if (name.startsWith(`${site.d1}-`) && name.endsWith(".partial")) rmSync(join(dir, name));
	for (const name of readdirSync(tmpdir())) {
		const at = name.startsWith("aph-backup-") && statSync(join(tmpdir(), name), { throwIfNoEntry: false });
		if (at && Date.now() - at.mtimeMs > 6 * 3_600_000) rmSync(join(tmpdir(), name), { recursive: true, force: true });
	}
	const work = mkdtempSync(join(tmpdir(), "aph-backup-")); // only this user can read it
	try {
		const file = join(work, "copy.sqlite");
		const rows = await copyDatabase(d1Run(accountId, databaseId, site.d1, token), file); // checks it too
		const plain = readFileSync(file);
		const packed = gzipSync(plain);
		const to = join(dir, fileName(site.d1, today));
		writeFileSync(`${to}.partial`, packed, { mode: 0o600 });
		const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
		if (sha(gunzipSync(readFileSync(`${to}.partial`))) !== sha(plain)) throw new Error("the copy in the backup folder reads back differently");
		renameSync(`${to}.partial`, to);
		const total = [...rows.values()].reduce((a, b) => a + b, 0);
		say(`database: ${rows.size} tables, ${total} rows, ${checkCopy(file).publicEpisodes} published episodes; ${mb(plain.length)}, ${mb(packed.length)} compressed, in ${((Date.now() - now.getTime()) / 1000).toFixed(0)} s: ${to}`);
		for (const old of expired(site.d1, readdirSync(dir), now)) {
			rmSync(join(dir, old));
			say(`removed ${old}`);
		}
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

const steps = ([["database", backUpDatabase], ["media", backUpMedia]] as const).filter(([what]) => !args["if-due"] || isDue(state[what], now));
if (!steps.length) process.exit();

async function fail(failures: string[]): Promise<void> {
	for (const f of failures) say(`FAILED ${f}`);
	if (args["if-due"] && state.alerted !== today) await slack(`The website backup failed. ${failures.join(". ")}. It tries again every hour. The log on the Mini: ~/Library/Logs/aph-backup.log`);
	process.exitCode = 1;
}
// While one run hangs, macOS starts no other.
setTimeout(() => void fail(["it was still running after two hours, so it was stopped"]).finally(() => process.exit(1)), 2 * 3_600_000).unref();

const failures: string[] = [];
const there = () => statSync(folder, { throwIfNoEntry: false })?.isDirectory();
// After a restart, Google Drive takes a while to appear.
for (let i = 0; i < 20 && args["if-due"] && !there(); i++) await new Promise((r) => setTimeout(r, 15_000));
const token = keychain("aph-backup-token");
if (!there()) failures.push(`there is no folder ${folder} (is Google Drive running?)`);
else if (!token) failures.push("the keychain has no aph-backup-token, or is locked (docs/credentials.md)");
else
	for (const [what, step] of steps)
		await step(token).then(
			() => done(what),
			(e: Error) => failures.push(`${what}: ${e.message}`), // and still try the other
		);
if (failures.length) await fail(failures);
