import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BATCH, describe, pass, QUIET_MS, readNotes } from "../notes.ts";

async function folder() {
	const root = await mkdtemp(join(tmpdir(), "job-notes-"));
	const dir = join(root, "notes");
	await mkdir(dir);
	return { dir, target: join(root, "triage-session") };
}

const old = Date.now() - QUIET_MS - 1_000;

async function note(dir: string, name: string, body: object | string, mtimeMs = old) {
	const path = join(dir, name);
	await writeFile(path, typeof body === "string" ? body : JSON.stringify(body));
	await utimes(path, mtimeMs / 1000, mtimeMs / 1000);
}

test("sends the notes in one message to the named session, then removes them", async () => {
	const { dir, target } = await folder();
	await writeFile(target, "01a2-session\n");
	await note(dir, "2027-01-02T05-12-29-987Z-5bd74c.json", { at: "2027-01-02T05:12:29Z", from: "first-wave-watcher", message: "TTA: 7 new problems." });
	await note(dir, "2027-01-02T05-12-30-001Z-aaaaaa.json", { at: "2027-01-02T05:12:30Z", from: "first-wave-watcher", message: "BCB cleared." });
	await note(dir, ".2027-01-02T05-12-31-000Z-tmp.json.tmp", "half written");
	const sent: [string, string, string][] = [];
	assert.equal(await pass(dir, target, async (...args) => void sent.push(args)), 2);
	assert.equal(sent.length, 1);
	const [session, text, requestId] = sent[0] ?? [];
	assert.equal(session, "01a2-session");
	assert.match(text ?? "", /^From first-wave-watcher at 2027-01-02T05:12:29Z:\nTTA: 7 new problems\.\n\n---\n\nFrom first-wave-watcher/);
	assert.match(requestId ?? "", /^job-notes:[0-9a-f]{32}$/);
	assert.deepEqual(await readdir(dir), [".2027-01-02T05-12-31-000Z-tmp.json.tmp"]);
});

test("keeps the notes when the send fails, and sends them again with the same request id", async () => {
	const { dir, target } = await folder();
	await writeFile(target, "s");
	await note(dir, "a.json", { from: "job", message: "m" });
	const ids: string[] = [];
	await assert.rejects(pass(dir, target, async (_s, _t, id) => {
		ids.push(id);
		throw new Error("session not live");
	}));
	assert.deepEqual(await readdir(dir), ["a.json"]);
	assert.equal(await pass(dir, target, async (_s, _t, id) => void ids.push(id)), 1);
	assert.equal(ids[0], ids[1]);
	assert.deepEqual(await readdir(dir), []);
});

test("waits without a session to send to, and while a note is newer than the quiet period", async () => {
	const { dir, target } = await folder();
	await note(dir, "a.json", { from: "job", message: "m" });
	const never = async () => assert.fail("sent");
	assert.equal(await pass(dir, target, never), 0);
	await writeFile(target, "  \n");
	assert.equal(await pass(dir, target, never), 0);
	await writeFile(target, "s");
	await note(dir, "b.json", { from: "job", message: "new" }, Date.now());
	assert.equal(await pass(dir, target, never), 0);
	assert.deepEqual((await readdir(dir)).sort(), ["a.json", "b.json"]);
});

test("a backlog goes out oldest first, a batch at a time", async () => {
	const { dir, target } = await folder();
	await writeFile(target, "s");
	for (let i = 0; i < BATCH + 5; i++) await note(dir, `${String(i).padStart(3, "0")}.json`, { from: "job", message: `m${i}` });
	const texts: string[] = [];
	const send = async (_s: string, text: string) => void texts.push(text);
	assert.equal(await pass(dir, target, send), BATCH);
	assert.equal(await pass(dir, target, send), 5);
	assert.match(texts[0] ?? "", /^From job:\nm0\n/);
	assert.match(texts[1] ?? "", /^From job:\nm20\n/);
	assert.deepEqual(await readdir(dir), []);
});

test("an empty note still says something", async () => {
	const { dir } = await folder();
	await note(dir, "a.json", "");
	assert.deepEqual((await readNotes(dir)).map((n) => n.text), ["(a.json is empty)"]);
});

test("no notes folder is no notes", async () => {
	assert.deepEqual(await readNotes(join(tmpdir(), "job-notes-missing", "notes")), []);
});

test("a note in another shape goes as it is", () => {
	assert.equal(describe("not json\n"), "not json");
	assert.equal(describe('{"text":"x"}'), '{"text":"x"}');
	assert.equal(describe('{"message":"hi"}'), "From an unnamed job:\nhi");
});
