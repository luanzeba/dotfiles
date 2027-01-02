// The notes that scheduled jobs leave in the main agent's folder, handed to one session in one message. Writers put
// each note in a file of its own, written under a temporary name and then renamed (agent-state's addNote, the
// first-wave watcher), so every *.json here is complete.

import { createHash } from "node:crypto";
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** How long the folder has to be quiet first, so notes that land together go out as one message. */
export const QUIET_MS = 10_000;

/** The most notes in one message, so a backlog goes out in parts. */
export const BATCH = 20;

export type Note = { readonly path: string; readonly text: string; readonly mtimeMs: number };

/**
 * One pass: the oldest notes in `dir` go to the session whose id `targetFile` holds, then they're removed. Nothing
 * happens without that file, and a note stays until a send that includes it succeeds. Answers how many went.
 */
export async function pass(
	dir: string,
	targetFile: string,
	send: (session: string, text: string, requestId: string) => Promise<void>,
): Promise<number> {
	const session = await readTarget(targetFile);
	if (session === undefined) return 0;
	const waiting = await readNotes(dir);
	if (waiting.length === 0 || Date.now() - Math.max(...waiting.map((note) => note.mtimeMs)) < QUIET_MS) return 0;
	const notes = waiting.slice(0, BATCH);
	const { text, requestId } = message(notes);
	await send(session, text, requestId);
	await Promise.all(notes.map((note) => rm(note.path, { force: true })));
	return notes.length;
}

/** The notes in `dir`, oldest first (their names start with their time); none without the folder. */
export async function readNotes(dir: string): Promise<Note[]> {
	let names: string[];
	try {
		names = await readdir(dir);
	} catch (error) {
		if (isMissing(error)) return [];
		throw error;
	}
	const notes: Note[] = [];
	for (const name of names.filter((each) => each.endsWith(".json")).sort()) {
		const path = join(dir, name);
		const { mtimeMs } = await stat(path);
		notes.push({ path, text: describe(await readFile(path, "utf8")) || `(${name} is empty)`, mtimeMs });
	}
	return notes;
}

/** A note as the session reads it: who left it and when, then its message. A file in another shape, as it is. */
export function describe(raw: string): string {
	try {
		const note: unknown = JSON.parse(raw);
		if (typeof note === "object" && note !== null && "message" in note && typeof note.message === "string") {
			const from = "from" in note && typeof note.from === "string" ? note.from : "an unnamed job";
			const at = "at" in note && typeof note.at === "string" ? ` at ${note.at}` : "";
			return `From ${from}${at}:\n${note.message}`;
		}
	} catch {
		// Not JSON: sent as it is below.
	}
	return raw.trim();
}

/** The message for `notes`, and its request id: the same notes give the same id, so a retry is placed once. */
function message(notes: readonly Note[]): { text: string; requestId: string } {
	const text = notes.map((note) => note.text).join("\n\n---\n\n");
	const hash = createHash("sha256")
		.update(notes.map((note) => note.path).join("\n"))
		.digest("hex");
	return { text, requestId: `job-notes:${hash.slice(0, 32)}` };
}

async function readTarget(file: string): Promise<string | undefined> {
	try {
		const session = (await readFile(file, "utf8")).trim();
		return session === "" ? undefined : session;
	} catch (error) {
		if (isMissing(error)) return undefined;
		throw error;
	}
}

function isMissing(error: unknown): boolean {
	return (error as NodeJS.ErrnoException | undefined)?.code === "ENOENT";
}
