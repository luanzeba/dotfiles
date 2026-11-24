import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { test } from "node:test";
import {
	addNote,
	agentBrief,
	age,
	claimMain,
	commitMessage,
	doneNote,
	entryDetail,
	frontMatter,
	group,
	holdNotes,
	isMainSession,
	itemAgent,
	keepSelection,
	latestWins,
	LOCK_FILE,
	loadItems,
	mainHolder,
	memoryIndex,
	noteDetail,
	noteGist,
	notesHeld,
	notesText,
	noteTabId,
	noteTurnDue,
	parseWorkFile,
	readNotes,
	releaseMain,
	removeNotes,
	sessionTabIds,
	snapshot,
	spawnedNote,
	stateDir,
	statusList,
	statusView,
	toggleDone,
	workDetail,
} from "./state.ts";

function repo(files: Record<string, string>): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-state-"));
	for (const [file, text] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
		fs.writeFileSync(path.join(dir, file), text);
	}
	return dir;
}

const item = (fields: Record<string, string>, body = "Why.\n") =>
	`---\n${Object.entries(fields)
		.map(([key, value]) => `${key}: ${value}`)
		.join("\n")}\nlinks:\n  - https://example.com/mr/1\n---\n\n${body}`;

test("front matter: top-level fields only, comments and quotes stripped, no closing fence means none", () => {
	assert.deepEqual(frontMatter(item({ title: '"Fix: login"', status: "active   # comment", needs: "Review it" })), {
		title: "Fix: login",
		status: "active",
		needs: "Review it",
		links: "",
	});
	// As in YAML: a quoted value keeps its # and unescapes, an unquoted one ends at ` #`.
	assert.deepEqual(frontMatter('---\ntitle: "Fix #4512 \\"login\\""  # x\nneeds: \'Check Luan\'\'s draft\' # y\nwhat: Reply on issue #45\n---\n'), {
		title: 'Fix #4512 "login"',
		needs: "Check Luan's draft",
		what: "Reply on issue",
	});
	assert.deepEqual(frontMatter("---\ntitle: x\n"), {});
	assert.deepEqual(frontMatter("title: x\n"), {});
});

test("work files: lists under a key or in brackets, and the body after the front matter", () => {
	const file = parseWorkFile('---\ntitle: X\nlinks:\n  - https://example.com/mr/1   # the MR\n  - "https://example.com/#a"\nsessions: [01a1 (fix), 02b2]\nartifacts: []\nnotes:\n  nested: skipped\n---\n\n\nWhy.\n\n## Log\n');
	assert.deepEqual(file.lists, { links: ["https://example.com/mr/1", "https://example.com/#a"], sessions: ["01a1 (fix)", "02b2"], artifacts: [], notes: [] });
	assert.equal(file.body, "Why.\n\n## Log\n");
	assert.deepEqual(parseWorkFile("No front matter.\n"), { fields: {}, lists: {}, body: "No front matter.\n" });
	assert.equal(parseWorkFile("---\ntitle: x\n").body, "---\ntitle: x\n");
});

test("items load from work/*.md, defaulting the title to the slug and the status to active", () => {
	const dir = repo({
		"work/b-feature.md": item({ title: "B feature", status: "landed", updated: "2026-11-10" }),
		"work/a.md": "no front matter",
		"work/notes.txt": "ignored",
	});
	assert.deepEqual(loadItems(dir), [
		{ slug: "a", title: "a", status: "active" },
		{ slug: "b-feature", title: "B feature", status: "landed", updated: "2026-11-10" },
	]);
	assert.deepEqual(loadItems(path.join(dir, "missing")), []);
});

test("groups: needs first (landed ones too), open with active before waiting, landed, and closed newest first", () => {
	const groups = group([
		{ slug: "w", title: "Waiting", status: "waiting", updated: "2026-11-12" },
		{ slug: "a", title: "Active", status: "active", updated: "2026-11-01" },
		{ slug: "n", title: "Needs", status: "active", needs: "Approve" },
		{ slug: "l", title: "Landed review", status: "landed", needs: "Look at the demo" },
		{ slug: "l2", title: "Landed", status: "landed" },
		{ slug: "c", title: "Cleaned", status: "cleaned" },
		{ slug: "d", title: "Dropped", status: "dropped", updated: "2026-11-13" },
	]);
	assert.deepEqual(groups.needs.map((i) => i.slug).sort(), ["l", "n"]);
	assert.deepEqual(groups.open.map((i) => i.slug), ["a", "w"]);
	assert.deepEqual(groups.landed.map((i) => i.slug), ["l2"]);
	assert.deepEqual(groups.closed.map((i) => i.slug), ["d", "c"]);
});

test("age reads dates as local days", () => {
	const now = new Date("2026-11-13T15:00:00");
	assert.equal(age("2026-11-13", now), "today");
	assert.equal(age("2026-11-12", now), "yesterday");
	assert.equal(age("2026-11-03", now), "10d ago");
	assert.equal(age("2026-09-01", now), "2026-09-01");
	assert.equal(age("soon", now), "soon");
	assert.equal(age(undefined, now), undefined);
});

test("status view: sections, the needs line, notes, recently done, and an empty state", () => {
	const now = new Date("2026-11-13T15:00:00");
	const items = [
		{ slug: "n", title: "Ground caps", status: "active", updated: "2026-11-13", needs: "Review the MR" },
		{ slug: "w", title: "Trino access", status: "waiting", updated: "2026-11-11" },
		{ slug: "r", title: "Read-only check", status: "cleaned", updated: "2026-11-12" },
		{ slug: "d", title: "Dropped a week ago", status: "dropped", updated: "2026-11-06" },
		{ slug: "o", title: "Cleaned 8 days ago", status: "cleaned", updated: "2026-11-05" },
		{ slug: "c", title: "Old", status: "cleaned" },
	];
	const note = { at: now.toISOString(), from: 'subagent tab "fix login"', message: 'Subagent tab "fix login" (subagent_tab id x) finished a turn.\n\nDone: fixed it.' };
	const notes = [{ file: "/state/.pending/notes/1.json", note }];
	assert.deepEqual(statusView(items, { now, notes }), [
		"Needs you (1)",
		"  • Ground caps  (updated today)",
		"      → Review the MR",
		"In progress (1)",
		"  • Trino access  (updated 2d ago · waiting)",
		"Notes the main agent hasn't read (1)",
		'  • subagent tab "fix login": Done: fixed it.',
		"Recently done (2)",
		"  • Read-only check  (updated yesterday · cleaned)",
		"  • Dropped a week ago  (updated 7d ago · dropped)",
		"2 more done earlier, not shown",
	]);
	assert.deepEqual(statusView([{ slug: "c", title: "Old", status: "cleaned" }]), ["1 done (cleaned or dropped) not shown"]);
	assert.deepEqual(statusView([]), ["Nothing tracked yet."]);
	const list = statusList(items, { now, notes });
	assert.deepEqual(
		list.sections.flatMap((section) => section.entries.map((entry) => entry.key)),
		["n", "w", "/state/.pending/notes/1.json", "r", "d"],
		"work opens by slug and a note by its file, in the order shown",
	);
	assert.deepEqual(list.sections[0].entries[0], { key: "n", text: "Ground caps  (updated today)", needs: "Review the MR", item: items[0] });
	assert.equal(list.sections[2].entries[0].note, note);
});

test("the selection stays on its key across refreshes, else on the row that took its place", () => {
	assert.equal(keepSelection(["a", "b", "c"], "c", 0), 2);
	assert.equal(keepSelection(["a", "c"], "b", 1), 1, "b went away: c took its place");
	assert.equal(keepSelection(["a"], "b", 3), 0);
	assert.equal(keepSelection(["a", "b"], undefined, 0), 0);
	assert.equal(keepSelection([], "a", 0), 0);
});

test("a work file opens with its front matter as a header and its body", () => {
	const dir = repo({
		"work/x.md": '---\ntitle: "X: the thing"\nstatus: Waiting\nupdated: 2026-11-12\nneeds: Review it\nlinks:\n  - https://example.com/mr/1\nsessions: []\n---\n\nWhy.\n',
		"work/bare.md": "Just notes.\n",
	});
	const now = new Date("2026-11-13T15:00:00");
	assert.deepEqual(workDetail(dir, "x", now), {
		title: "X: the thing",
		header: [
			{ label: "status", values: ["waiting"] },
			{ label: "updated", values: ["2026-11-12 (yesterday)"] },
			{ label: "needs", values: ["Review it"] },
			{ label: "links", values: ["https://example.com/mr/1"] },
			{ label: "file", values: ["work/x.md"] },
		],
		body: "Why.",
	});
	assert.deepEqual(workDetail(dir, "bare", now), { title: "bare", header: [{ label: "status", values: ["active"] }, { label: "file", values: ["work/bare.md"] }], body: "Just notes." });
	assert.match(workDetail(dir, "gone", now).body, /^Can't read it: /);
	assert.equal(entryDetail(dir, { key: "x", text: "" }, now).title, "X: the thing");
});

test("a note opens in full from memory, so it reads the same after the main agent removed its file", () => {
	const dir = repo({});
	addNote(dir, { at: "2026-11-13T10:05:00.000Z", from: "@@01a1 (fix login)", message: "Line one.\n\n## Details\n\nAll of it.\n", replyTo: "s1" });
	const [{ file, note }] = readNotes(dir);
	const detail = noteDetail(note);
	assert.equal(detail.title, "Note from @@01a1 (fix login)");
	assert.deepEqual(detail.header.map(({ label }) => label), ["from", "sent", "reply to"]);
	assert.match(detail.header[1].values[0], /^2026-11-1[23] \d\d:\d5$/, "local time, to the minute");
	assert.equal(detail.header[2].values[0], "session s1");
	assert.equal(detail.body, "Line one.\n\n## Details\n\nAll of it.");
	removeNotes([file]);
	assert.deepEqual(entryDetail(dir, { key: file, text: "", note }), detail);
	assert.equal(noteDetail({ at: "soon", from: "x", message: "m" }).header[1].values[0], "soon");
});

test("note gists skip a subagent report's header", () => {
	const gist = (message: string) => noteGist({ at: "", from: "x", message });
	assert.equal(gist('Subagent tab "x" (subagent_tab id 1a2b3c) finished a turn.\n\nThe build is green.'), "The build is green.");
	assert.equal(gist('Subagent tab "x" (subagent_tab id 1) finished a turn with an error: 429.'), 'Subagent tab "x" (subagent_tab id 1) finished a turn with an error: 429.');
	assert.equal(gist("Just one line"), "Just one line");
	assert.equal(gist("x".repeat(200)).length, 100);
});

test("notes are one file each in a self-ignoring folder, read oldest first and removed by file", () => {
	const dir = repo({});
	assert.deepEqual(readNotes(dir), []);
	addNote(dir, { at: "2026-11-13T10:00:00.000Z", from: "a", message: "one" });
	addNote(dir, { at: "2026-11-13T09:00:00.000Z", from: "b", message: "two", replyTo: "s1" });
	fs.writeFileSync(path.join(dir, ".pending", "notes", "broken.json"), "not json");
	fs.writeFileSync(path.join(dir, ".pending", "notes", ".half.tmp"), "{");
	assert.equal(fs.readFileSync(path.join(dir, ".pending", ".gitignore"), "utf8"), "*\n");
	const notes = readNotes(dir);
	assert.deepEqual(notes.map(({ note }) => note.message), ["two", "one"]);
	removeNotes([notes[0].file]);
	assert.deepEqual(readNotes(dir).map(({ note }) => note.message), ["one"]);
	const text = notesText(notes.map(({ note }) => note));
	assert.match(text, /^2 notes from other sessions, which waited for this turn/);
	assert.match(text, /### From b \(2026-11-13 09:00 UTC\)\nAnswer with session_send to session "s1"\.\n\ntwo/);
});

test("notes start a turn once none came in for a while", () => {
	const now = Date.parse("2026-11-13T10:00:30.000Z");
	const note = (at: string) => ({ at, from: "a", message: "m" });
	assert.equal(noteTurnDue([], now), false);
	assert.equal(noteTurnDue([note("2026-11-13T10:00:00.000Z"), note("2026-11-13T10:00:15.000Z")], now), true);
	assert.equal(noteTurnDue([note("2026-11-13T10:00:00.000Z"), note("2026-11-13T10:00:25.000Z")], now), false, "the newest is 5s old: wait for more");
	assert.equal(noteTurnDue([note("not a time")], now), true);
});

test("a hold on notes is a file in .pending, so a restart keeps it", () => {
	const dir = repo({});
	assert.equal(notesHeld(dir), false);
	holdNotes(dir, true);
	assert.equal(notesHeld(dir), true);
	assert.equal(fs.readFileSync(path.join(dir, ".pending", ".gitignore"), "utf8"), "*\n");
	holdNotes(dir, false);
	holdNotes(dir, false);
	assert.equal(notesHeld(dir), false);
});

test("one main agent per clone: a running holder keeps the role, a gone one gives it up", () => {
	const dir = repo({});
	assert.equal(mainHolder(dir), undefined);
	assert.equal(claimMain(dir), undefined);
	assert.equal(mainHolder(dir), process.pid);
	assert.equal(claimMain(dir), undefined, "the holder can claim again, as after /new");
	assert.equal(claimMain(dir, 99_999_999), process.pid, "another pi is refused while the holder runs");
	releaseMain(dir, 99_999_999);
	assert.equal(mainHolder(dir), process.pid, "only the holder releases");
	releaseMain(dir);
	assert.equal(mainHolder(dir), undefined);
	fs.writeFileSync(path.join(dir, LOCK_FILE), JSON.stringify({ pid: 99_999_999 }));
	assert.equal(claimMain(dir), undefined, "a holder that's gone loses the role");
	fs.writeFileSync(path.join(dir, LOCK_FILE), JSON.stringify({ pid: 1 }));
	assert.equal(mainHolder(dir), undefined, "a pid another user's process took over isn't a holder");
});

test("the memory index loads capped, and the snapshot lists work by section", () => {
	const dir = repo({
		"memory/MEMORY.md": `${Array.from({ length: 250 }, (_, i) => `- note ${i}`).join("\n")}\n`,
		"work/x.md": item({ title: "X", status: "active", updated: "2026-11-13", needs: "Decide" }),
		"work/y.md": item({ title: "Y", status: "cleaned" }),
		"work/z.md": item({ title: "Z", status: "dropped", updated: "2026-11-13" }),
	});
	const memory = memoryIndex(dir) ?? "";
	assert.equal(memory.split("\n").length, 201);
	assert.match(memory, /isn't loaded; keep the index short/);
	const text = snapshot(dir, new Date("2026-11-13T15:00:00Z"));
	assert.match(text, /Needs Luan:\n- work\/x\.md: X \(active, updated 2026-11-13\): Decide/);
	assert.match(text, /2 more are cleaned or dropped\./);
	assert.match(text, /## Memory index \(memory\/MEMORY\.md\)\n- note 0/);
	assert.match(snapshot(repo({})), /No work files yet\.[\s\S]*## Memory index \(memory\/MEMORY\.md\)\nEmpty\./);
});

test("main session: the state repo itself, never a subagent", () => {
	const dir = repo({ "work/.keep": "" });
	assert.equal(isMainSession(dir, dir, {}), true);
	assert.equal(isMainSession(path.join(dir, "work"), dir, {}), false);
	assert.equal(isMainSession(dir, dir, { PI_SUBAGENT_DIR: "/x" }), false);
	assert.equal(isMainSession("/nope", dir, {}), false);
	const link = `${dir}-link`;
	fs.symlinkSync(dir, link);
	assert.equal(isMainSession(link, dir, {}), true);
});

test("state dir comes from PI_AGENT_STATE_DIR", () => {
	const saved = process.env.PI_AGENT_STATE_DIR;
	try {
		process.env.PI_AGENT_STATE_DIR = "/srv/state/";
		assert.equal(stateDir(), "/srv/state");
		delete process.env.PI_AGENT_STATE_DIR;
		assert.equal(stateDir(), path.join(os.homedir(), "beta", "luan-agent-state"));
	} finally {
		if (saved === undefined) delete process.env.PI_AGENT_STATE_DIR;
		else process.env.PI_AGENT_STATE_DIR = saved;
	}
});

test("commit messages name the changed paths", () => {
	const paths = ["work/a.md", "work/b.md", "memory/new.md"];
	assert.equal(commitMessage(paths), "Update work/a.md, work/b.md, memory/new.md");
	assert.equal(commitMessage([...paths, "x", "y"]), "Update work/a.md, work/b.md, memory/new.md and 2 more");
});

test("an item's agent: its subagent tabs from sessions, and where a new one starts", () => {
	assert.deepEqual(
		sessionTabIds([
			"subagent tab 5b2eb8 (adr-16-oam-review; read-only, kept idle)",
			"01a1d6fc-9761-7744-afe9-193cc7416c6f (subagent tab EC35B1, config-service-check; read-only report)",
			"Subagent_tab id 30dc67, then subagent tab 247a1b",
			"subagent tab 12345 (too short)",
			"01a1b2eb-0000 (what it did)",
		]),
		["5b2eb8", "ec35b1", "30dc67", "247a1b"],
	);
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "agent-state-home-"));
	fs.mkdirSync(path.join(home, "repo"));
	const dir = repo({
		"work/fix.md": "---\ntitle: Fix login\ncwd: ~/repo\nsessions:\n  - subagent tab aaaaaa (impl)\n  - subagent tab bbbbbb (review)\n---\n",
		"work/gone.md": "---\ntitle: Gone\ncwd: ~/nowhere\nsessions: [subagent tab cccccc (x)]\n---\n",
		"work/bare.md": "Just notes.\n",
	});
	assert.deepEqual(itemAgent(dir, "fix", home), { slug: "fix", title: "Fix login", file: path.join(dir, "work", "fix.md"), tabs: ["aaaaaa", "bbbbbb"], cwd: path.join(home, "repo") });
	assert.deepEqual([itemAgent(dir, "gone", home).cwd, itemAgent(dir, "gone", home).tabs], [home, ["cccccc"]], "a cwd that isn't a directory falls back to home");
	assert.deepEqual([itemAgent(dir, "bare", home).title, itemAgent(dir, "bare", home).tabs, itemAgent(dir, "bare", home).cwd], ["bare", [], home]);
	assert.throws(() => itemAgent(dir, "missing", home), /ENOENT/);
	assert.ok(workDetail(dir, "fix").header.some((row) => row.label === "cwd" && row.values[0] === "~/repo"), "the header shows the cwd");

	const item = itemAgent(dir, "fix", home);
	const brief = agentBrief(item);
	assert.ok(brief.includes('"Fix login"') && brief.includes(item.file), "it's told the item and its file");
	assert.ok(brief.includes(`Don't edit anything under ${path.join(dir, "work")}/`), "the main agent writes work files");
	const note = spawnedNote(item, { id: "dddddd", name: "fix" }, new Date("2026-11-13T12:00:00Z"));
	assert.equal(note.from, "/status");
	assert.equal(note.at, "2026-11-13T12:00:00.000Z");
	assert.match(note.message, /work\/fix\.md/);
	assert.match(note.message, /Add `subagent tab dddddd \(fix; opened from \/status for Luan to talk to\)` to the file's sessions/);
	assert.deepEqual(sessionTabIds([/`(subagent tab [^`]+)`/.exec(note.message)![1]!]), ["dddddd"], "what it asks for is what o reads back");
});

test("a note from a subagent tab names the tab o opens", () => {
	const at = "2026-11-13T12:00:00Z";
	assert.equal(noteTabId({ at, from: 'subagent tab "fix"', message: 'Subagent tab "fix" (subagent_tab id a6f408) finished a turn.\n\nDone.' }), "a6f408");
	assert.equal(noteTabId({ at, from: 'subagent tab "fix"', message: 'Subagent tab "fix" (subagent_tab id a6f408) finished a turn with an error: boom.' }), "a6f408");
	assert.equal(noteTabId({ at, from: "@@01a1b2eb", message: 'Forwarding:\nSubagent tab "fix" (subagent_tab id a6f408) finished a turn.' }), undefined, "only a report's first line");
	assert.equal(noteTabId({ at, from: "/status", message: "Luan pressed o on work/x.md" }), undefined);
});

test("steps run one at a time, and one a later step replaced before it started is skipped", async () => {
	const step = latestWins();
	const ran: string[] = [];
	const tick = () => new Promise((resolve) => setImmediate(resolve));
	let release!: () => void;
	const held = new Promise<void>((resolve) => (release = resolve));
	const first = step(async () => {
		ran.push("show a");
		await held;
		return "a";
	});
	await tick();
	assert.deepEqual(ran, ["show a"]);
	const second = step(async () => (ran.push("back to the list"), "list"));
	const third = step(async () => (ran.push("show b"), "b"));
	await tick();
	assert.deepEqual(ran, ["show a"], "the next wait for the one running");
	release();
	assert.deepEqual(await Promise.all([first, second, third]), ["a", undefined, "b"]);
	assert.deepEqual(ran, ["show a", "show b"], "the one replaced while it waited never ran");
	const failed = step(async () => {
		throw new Error("rex failed");
	});
	await assert.rejects(failed, /rex failed/);
	assert.equal(await step(async () => "after"), "after", "a failure doesn't stop the next");
});

test("ctrl+x: a work item marked done says so in the list while the note asking the main agent to wrap it up waits", () => {
	const now = new Date("2026-11-13T15:00:00");
	const fix = { slug: "fix", title: "Fix login", status: "landed", updated: "2026-11-13" };
	const gone = { slug: "gone", title: "Old check", status: "cleaned", updated: "2026-11-13" };
	const note = doneNote(fix, now);
	assert.deepEqual([note.from, note.done], ["/status", "fix"]);
	assert.ok(note.message.includes('work/fix.md ("Fix login") done') && note.message.includes("status: cleaned"));
	assert.ok(!notesText([note]).includes('"done"'), "the marker is for /status, not the main agent's prompt");

	const notes = [{ file: "/n/1.json", note }, { file: "/n/2.json", note: doneNote(gone, now) }];
	const list = statusList([fix, gone], { now, notes });
	const [landed, , closed] = list.sections.map((section) => section.entries[0]!);
	assert.equal(landed!.text, "Fix login  (updated today · marked done)");
	assert.equal(closed!.text, "Old check  (updated today · cleaned)", "a closed item is done already");
	assert.doesNotMatch(statusList([fix], { now }).sections[0]!.entries[0]!.text, /marked done/, "once the note is read, the tag goes");
});

test("ctrl+x marks done, takes it back while the note waits, and says too late once the main agent has it", () => {
	const dir = repo({ "work/fix.md": "---\ntitle: Fix login\nstatus: landed\n---\n", "work/old.md": "---\ntitle: Old\nstatus: cleaned\n---\n" });
	const done = () => readNotes(dir).filter(({ note }) => note.done === "fix");
	assert.match(toggleDone(dir, "fix"), /^Marked “Fix login” done/);
	assert.equal(done().length, 1);
	assert.equal(toggleDone(dir, "fix"), "“Fix login” isn't marked done any more.");
	assert.equal(done().length, 0);
	toggleDone(dir, "fix");
	const [taken] = done();
	removeNotes([taken!.file]);
	assert.throws(() => toggleDone(dir, "fix", [taken!.note]), /Too late: the main agent has it already. Tell it if it shouldn't wrap “Fix login” up/, "not a second note");
	assert.equal(done().length, 0);
	assert.throws(() => toggleDone(dir, "old"), /It's cleaned already/, "read from disk, not from an open report");
	addNote(dir, doneNote({ slug: "old", title: "Old", status: "active" }));
	assert.throws(() => toggleDone(dir, "old"), /It's cleaned already/, "cleaned while its note waited: nothing to take back");
	removeNotes(readNotes(dir).map(({ file }) => file));
	assert.throws(() => toggleDone(dir, "missing"), /work\/missing\.md is gone/);
	assert.deepEqual(readNotes(dir), []);
});
