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
// Installed, macOS starts it every hour with --if-due: it runs from 4:30 AM Eastern until
// the day's copy exists. If it fails, Tim gets one Slack message a day.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const stateFile = join(homedir(), "Library/Application Support/aph-backup/alerted.txt");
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
		return execFileSync("security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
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
	const command = [process.execPath, fileURLToPath(import.meta.url), "--to", folder, "--if-due"];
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
	launchctl("bootstrap", `gui/${process.getuid!()}`, plist);
	console.log(`The nightly backup is on. It starts now if today's copy isn't there yet: if macOS asks whether "node" may use files in Google Drive, allow it.\nIts log: ${log}`);
	process.exit();
}

async function slack(text: string): Promise<void> {
	const hook = keychain("aph-sticker-slack-webhook");
	if (!hook) return say("no Slack message: the keychain has no aph-sticker-slack-webhook");
	const res = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) }).catch((e: Error) => e);
	if (res instanceof Error || !res.ok) return say(`the Slack message failed: ${res instanceof Error ? res.name : `HTTP ${res.status}`}`);
	// Only a message that arrived counts: with the network down, the next hour tries again.
	mkdirSync(dirname(stateFile), { recursive: true });
	writeFileSync(stateFile, eastern(new Date()).date);
}

async function backUpFiles(token: string): Promise<void> {
	const { accountId } = d1Ids(siteDir, site.d1);
	const { total, copied } = await copyFiles({ accountId, name: site.bucket, token }, join(folder, "media"));
	say(`media: ${total} files, ${copied} new or changed`);
}

async function backUpDatabase(token: string): Promise<void> {
	const start = Date.now();
	const { accountId, databaseId } = d1Ids(siteDir, site.d1);
	const work = mkdtempSync(join(tmpdir(), "aph-backup-")); // only this user can read it
	try {
		const file = join(work, "copy.sqlite");
		const rows = await copyDatabase(d1Run(accountId, databaseId, site.d1, token), file);
		const plain = readFileSync(file);
		const packed = gzipSync(plain);
		const dir = join(folder, "database");
		mkdirSync(dir, { recursive: true });
		const to = join(dir, fileName(site.d1, eastern(new Date()).date));
		writeFileSync(`${to}.partial`, packed, { mode: 0o600 });
		const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
		if (sha(gunzipSync(readFileSync(`${to}.partial`))) !== sha(plain)) throw new Error("the copy in the backup folder reads back differently");
		renameSync(`${to}.partial`, to);
		const { publicEpisodes } = checkCopy(file);
		const total = [...rows.values()].reduce((a, b) => a + b, 0);
		say(`database: ${rows.size} tables, ${total} rows, ${publicEpisodes} published episodes; ${mb(plain.length)}, ${mb(packed.length)} compressed, in ${((Date.now() - start) / 1000).toFixed(0)} s: ${to}`);
		for (const old of expired(site.d1, readdirSync(dir), new Date())) {
			rmSync(join(dir, old));
			say(`removed ${old}`);
		}
	} finally {
		rmSync(work, { recursive: true, force: true });
	}
}

const failures: string[] = [];
try {
	if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`there is no folder ${folder} (is Google Drive running?)`);
	const dir = join(folder, "database");
	if (args["if-due"] && !isDue(site.d1, existsSync(dir) ? readdirSync(dir) : [], new Date())) process.exit();
	const token = keychain("aph-backup-token");
	if (!token) throw new Error("the keychain has no aph-backup-token, or is locked (docs/credentials.md)");
	// The database last: its file is what says the day is done. Each is tried even if the other fails.
	for (const [what, step] of [["media files", backUpFiles], ["database", backUpDatabase]] as const) await step(token).catch((e: Error) => failures.push(`${what}: ${e.message}`));
} catch (e: any) {
	failures.push(e.message);
}
if (failures.length) {
	for (const f of failures) say(`FAILED ${f}`);
	const today = eastern(new Date()).date;
	const alerted = existsSync(stateFile) ? readFileSync(stateFile, "utf8").trim() : "";
	if (args["if-due"] && alerted !== today) await slack(`The website backup failed. ${failures.join(". ")}. The log on the Mini: ~/Library/Logs/aph-backup.log`);
	process.exitCode = 1;
}
