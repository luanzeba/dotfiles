/**
 * /status in the TUI: the state repo's work on the whole screen, a list to move through, and each work
 * file or note read in place. state.ts builds what's shown; this draws it and takes the keys.
 */

import { getMarkdownTheme, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, Markdown, matchesKey, type TUI, type TuiMouseEvent, type TuiMouseEventResult, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { type Detail, type Item, keepSelection, noteTabId, type StatusEntry, type StatusList } from "./state.ts";

/** The main agent may update work files while /status is open, so the list is read again this often. */
const REFRESH_MS = 3_000;

export interface StatusSource {
	/** The first line: the state repo and how fresh it is. */
	title: string;
	load(): StatusList;
	open(entry: StatusEntry): Detail;
	/**
	 * An entry opened, or the list is back (undefined): its running agent beside /status, focus staying
	 * here. Resolves to anything worth saying, and rejects with what went wrong. Only in the main agent's
	 * session, as is `agent`.
	 */
	follow?(entry: StatusEntry | undefined): Promise<string | undefined>;
	/**
	 * `o` on an opened work item, or on a note from a subagent tab: its agent beside /status, started if
	 * none runs, and focused. Resolves to what to tell Luan, and rejects with why it couldn't.
	 */
	agent?(entry: StatusEntry): Promise<string | undefined>;
	/**
	 * ctrl+x on a work item: tell the main agent it's done, or take that back while it hasn't read it.
	 * Returns what to tell Luan. Only in the main agent's session.
	 */
	done?(item: Item): string;
}

interface Opened {
	entry: StatusEntry;
	detail: Detail;
	markdown: Markdown;
	/** The first line shown. */
	top: number;
}

/** Full screen as an overlay over the whole terminal, so closing it leaves the transcript as it was. */
export const FULL_SCREEN = { anchor: "top-left", width: "100%", maxHeight: "100%" } as const;

export class StatusScreen implements Component {
	private list: StatusList = { sections: [] };
	private entries: StatusEntry[] = [];
	private selected = 0;
	/** The first list line shown. */
	private top = 0;
	private opened?: Opened;
	/** Shown instead of the key hints until the next key: what `o` or ctrl+x did, or why it didn't. */
	private message?: { text: string; error?: boolean };
	private readonly timer: NodeJS.Timeout;

	constructor(
		private readonly tui: TUI,
		private readonly theme: Theme,
		private readonly keys: KeybindingsManager,
		private readonly source: StatusSource,
		private readonly done: () => void,
	) {
		this.reload();
		this.timer = setInterval(() => {
			if (this.opened) return;
			this.reload();
			this.tui.requestRender();
		}, REFRESH_MS);
		this.timer.unref();
	}

	/** Read the state repo again, keeping the selection on the same entry. */
	private reload(): void {
		const key = this.entries[this.selected]?.key;
		this.list = this.source.load();
		this.entries = this.list.sections.flatMap((section) => section.entries);
		this.selected = keepSelection(this.entries.map((entry) => entry.key), key, this.selected);
	}

	/** pi calls it when done() closes the overlay. */
	dispose(): void {
		clearInterval(this.timer);
	}

	/** Rows between the title and the key hints. */
	private viewHeight(): number {
		return Math.max(1, this.tui.terminal.rows - 3);
	}

	private move(delta: number): void {
		if (this.opened) this.opened.top = Math.max(0, this.opened.top + delta);
		else this.selected = Math.min(Math.max(this.selected + delta, 0), Math.max(this.entries.length - 1, 0));
	}

	handleInput(data: string): void {
		const keys = this.keys;
		const page = Math.max(1, this.viewHeight() - 1);
		// Any key clears a message, so redraw even for one that does nothing else.
		const cleared = this.message !== undefined;
		this.message = undefined;
		if (keys.matches(data, "tui.select.up") || matchesKey(data, "k")) this.move(-1);
		else if (keys.matches(data, "tui.select.down") || matchesKey(data, "j")) this.move(1);
		else if (matchesKey(data, "q")) return this.done();
		// A chord: unlike a letter, typing words meant for the agent beside can't produce it.
		else if (matchesKey(data, "ctrl+x")) this.markDone();
		else if (this.opened) {
			if (keys.matches(data, "tui.select.pageUp") || matchesKey(data, "b")) this.move(-page);
			else if (keys.matches(data, "tui.select.pageDown") || matchesKey(data, "space")) this.move(page);
			else if (matchesKey(data, "g") || matchesKey(data, "home")) this.opened.top = 0;
			// Clamped to the last page when drawn, where the length is known.
			else if (matchesKey(data, "shift+g") || matchesKey(data, "end")) this.opened.top = Number.MAX_SAFE_INTEGER;
			else if (matchesKey(data, "o")) this.openAgent(this.opened.entry);
			else if (keys.matches(data, "tui.select.cancel")) {
				this.opened = undefined;
				this.follow(undefined);
				this.reload();
			} else if (!cleared) return;
		} else if (keys.matches(data, "tui.select.confirm")) {
			const entry = this.entries[this.selected];
			if (!entry) return;
			const detail = this.source.open(entry);
			this.opened = { entry, detail, markdown: new Markdown(detail.body, 0, 0, getMarkdownTheme()), top: 0 };
			this.follow(entry);
		} else if (keys.matches(data, "tui.select.cancel")) return this.done();
		else if (!cleared) return;
		this.tui.requestRender();
	}

	private say(text: string, error = false): void {
		// One footer line: an error may come with several, such as a model's close matches.
		this.message = { text: text.replace(/\s*\n\s*/g, " "), error };
		this.tui.requestRender();
	}

	/** Say what a step for `entry`'s agent came to, while `entry` is still what's open (undefined: the list). */
	private sayFor(entry: StatusEntry | undefined, step: Promise<string | undefined>): void {
		step.then(
			(text) => {
				if (text && this.opened?.entry === entry) this.say(text);
			},
			(error: unknown) => {
				if (this.opened?.entry === entry) this.say(error instanceof Error ? error.message : String(error), true);
			},
		);
	}

	private follow(entry: StatusEntry | undefined): void {
		if (this.source.follow) this.sayFor(entry, this.source.follow(entry));
	}

	/** ctrl+x: the open or selected work item is done, or, pressed again before the main agent reads that, isn't. */
	private markDone(): void {
		const entry = this.opened?.entry ?? this.entries[this.selected];
		if (!entry) return;
		if (!this.source.done) return this.say("ctrl+x marks work done only in the main agent's session.", true);
		if (!entry.item) return this.say("ctrl+x marks a work item done, and this is a note.", true);
		try {
			this.say(this.source.done(entry.item));
		} catch (error) {
			this.say(error instanceof Error ? error.message : String(error), true);
		}
		this.reload();
	}

	private openAgent(entry: StatusEntry): void {
		if (!this.source.agent) return this.say("o opens an item's agent only in the main agent's session.", true);
		this.say(entry.note ? "Opening its tab…" : "Opening its agent…");
		this.sayFor(entry, this.source.agent(entry));
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		if (event.type !== "wheel" || !event.wheelDelta) return undefined;
		this.move(this.opened ? event.wheelDelta : Math.sign(event.wheelDelta));
		return { handled: true };
	}

	invalidate(): void {
		this.opened?.markdown.invalidate();
	}

	render(width: number): string[] {
		const th = this.theme;
		const height = this.viewHeight();
		let title: string;
		let body: string[];
		let hints: string;
		let where = "";
		if (this.opened) {
			const lines = this.detailLines(width);
			const opened = this.opened;
			opened.top = Math.min(opened.top, Math.max(0, lines.length - height));
			body = lines.slice(opened.top, opened.top + height);
			title = th.fg("accent", th.bold(opened.detail.title));
			// Leaving first: on a narrow screen the scroll keys give way.
			const { note } = opened.entry;
			const agent = !this.source.agent ? "" : !note ? " · o its agent" : noteTabId(note) ? " · o its tab" : "";
			const done = this.source.done && !note ? " · ctrl+x done" : "";
			hints = `esc back · q close${agent}${done} · ↑↓ j/k scroll · pgup/pgdn space/b page · g/G top/end`;
			if (lines.length > height) where = `${opened.top + 1}–${opened.top + body.length} of ${lines.length}`;
		} else {
			body = this.listLines(width, height);
			title = th.fg("accent", this.source.title);
			hints = `↑↓ j/k move · enter open${this.source.done ? " · ctrl+x done" : ""} · esc/q close`;
		}
		const fill = Array.from({ length: Math.max(0, height - body.length) }, () => "");
		// The position stays visible on a narrow screen; the hints, or what `o` did, give way.
		const room = where ? Math.max(0, width - visibleWidth(where) - 2) : width;
		const text = truncateToWidth(this.message?.text ?? hints, room, "…");
		const left = th.fg(this.message ? (this.message.error ? "error" : "accent") : "dim", text);
		const footer = where ? `${left}${" ".repeat(Math.max(2, width - visibleWidth(text) - visibleWidth(where)))}${th.fg("dim", where)}` : left;
		return [truncateToWidth(title, width, "…"), "", ...body, ...fill, truncateToWidth(footer, width, "")];
	}

	/** The visible part of the list, scrolled so the selected entry and its `needs` line show. */
	private listLines(width: number, height: number): string[] {
		const th = this.theme;
		const lines: string[] = [];
		let selectedFrom = 0;
		let selectedTo = 0;
		/** Its line, which a section's first entry brings into view. */
		const section = (heading: string) => {
			if (lines.length > 0) lines.push("");
			lines.push(truncateToWidth(th.bold(heading), width, "…"));
			return lines.length - 1;
		};
		let index = 0;
		for (const { title, entries } of this.list.sections) {
			const heading = section(title);
			for (const entry of entries) {
				const selected = index++ === this.selected;
				if (selected) selectedFrom = entry === entries[0] ? heading : lines.length;
				const row = truncateToWidth(`${selected ? "›" : " "} • ${entry.text}`, width, "…", selected);
				lines.push(selected ? th.bg("selectedBg", th.fg("accent", row)) : row);
				// In full: it's what Luan has to do. Continuation lines line up after the arrow.
				if (entry.needs) for (const [at, part] of wrapTextWithAnsi(entry.needs, Math.max(10, width - 6)).entries()) lines.push(th.fg("warning", `${at === 0 ? "    → " : "      "}${part}`));
				if (selected) selectedTo = lines.length - 1;
			}
		}
		if (this.list.more) lines.push("", th.fg("dim", truncateToWidth(this.list.more, width, "…")));
		if (lines.length === 0) lines.push("Nothing tracked yet.");
		// The last entry brings what follows it into view.
		if (this.selected === this.entries.length - 1) selectedTo = lines.length - 1;
		// Scroll only as far as needed to show the selection, as a pager would; its start if it's taller.
		if (selectedTo >= this.top + height) this.top = selectedTo - height + 1;
		if (selectedFrom < this.top) this.top = selectedFrom;
		this.top = Math.min(Math.max(this.top, 0), Math.max(0, lines.length - height));
		return lines.slice(this.top, this.top + height);
	}

	/** The header (front matter, wrapped), a rule, then the markdown body. */
	private detailLines(width: number): string[] {
		const th = this.theme;
		const { detail, markdown } = this.opened!;
		const labelWidth = Math.max(0, ...detail.header.map(({ label }) => visibleWidth(label))) + 2;
		const lines: string[] = [];
		for (const { label, values } of detail.header) {
			values.forEach((value, at) => {
				for (const [part, text] of wrapTextWithAnsi(value, Math.max(10, width - labelWidth)).entries()) {
					const left = th.fg("dim", (at === 0 && part === 0 ? label : "").padEnd(labelWidth));
					lines.push(truncateToWidth(`${left}${label === "needs" ? th.fg("warning", text) : text}`, width, "…"));
				}
			});
		}
		lines.push(th.fg("dim", "─".repeat(Math.max(1, width))), "", ...markdown.render(width));
		return lines;
	}
}
