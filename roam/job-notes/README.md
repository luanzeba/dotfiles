# Job notes

Scheduled jobs tell the main agent things by leaving a note in its folder, `.pending/notes/<time>-<id>.json` (`at`,
`from`, `message`), as the pi CLI's agent-state extension reads them. Most are routine, so in Pi Roam they go to a
triage session instead of the main chat: every 5 seconds, once no note has come in for 10, the notes go to it in one
message (20 at most; a backlog goes out in parts), and then they're removed. That session decides what the main
agent hears. It takes every note in the folder: there's no CLI main agent beside it to share them with.

- The triage session is the one whose id is in `.pending/triage-session`. Without that file, notes wait.
- A note stays until a send that includes it succeeds; a retry of the same notes has the same request id, so it's
  placed once.
- The folder is `PI_AGENT_STATE_DIR` in the server's environment, or `~/agent-state`, as for the Tasks plugin.

Install (on the devbox, where the jobs run; `roam/install` is for `mo`): `pi-roam plugin install
~/dotfiles/roam/job-notes --yes`. Tests: `npm test`.
