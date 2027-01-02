// Every few seconds, the notes that jobs left in the main agent's folder go to the session that triages them, named
// in .pending/triage-session there (README.md).

import { homedir } from "node:os";
import { join } from "node:path";
import { contribute, defineFacet, type SessionId, sleep } from "@earendil-works/pi-roam/v1";
import { ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { pass } from "./notes.ts";
import { jobNotesPlugin } from "./plugin.ts";

/** The main agent's folder, as the Tasks plugin finds it. */
const PENDING = join(process.env.PI_AGENT_STATE_DIR ?? join(homedir(), "agent-state"), ".pending");

const EVERY_MS = 5_000;

export default defineFacet((host) => {
	contribute(host, jobNotesPlugin.id("hand-over"), (self) => {
		const runtime = self.registry(ServerRuntime);
		self.onLive(async (ctx) => {
			let failing: string | undefined;
			for (;;) {
				try {
					await pass(join(PENDING, "notes"), join(PENDING, "triage-session"), (session, text, requestId) =>
						runtime.value.host.root(async (root) => {
							const control = await root.get(SessionControl, { session: session as SessionId });
							const author = { kind: "plugin", plugin: jobNotesPlugin.name, name: "Job notes" } as const;
							await control.send({ text, author, requestId, whenBusy: "followUp" }, root);
						}, ctx),
					);
					failing = undefined;
				} catch (error) {
					// The notes stay for the next pass. Logged once until it changes, not every 5 seconds.
					const why = String(error);
					if (why !== failing) console.error("job-notes: notes not handed over, trying again:", error);
					failing = why;
				}
				await sleep(EVERY_MS, ctx);
			}
		});
	});
});
