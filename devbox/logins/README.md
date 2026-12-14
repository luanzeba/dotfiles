# devbox-logins

The devbox's two logins that expire, approved by Luan from a Rex tab. `devbox/install` links
`devbox-logins` into `~/.local/bin` and enables the `devbox-logins` job (`jobs/jobs.json`).

| Login | Lasts | Checked with |
|---|---|---|
| AWS IAM Identity Center, sso-session `betatech` (profiles `beta-prod`, `beta-dev`, `dev-gse`) | about 8 hours | `aws sts get-caller-identity --profile beta-prod` |
| Tailscale SSH "check" mode for the charger cubes; one approval covers every cube | about 12 hours | `ssh -o BatchMode=yes root@<cube> true`, stopped at "requires an additional check" |

When one has expired, `devbox-logins` opens a tab called `logins: approve AWS + Tailscale` in
Luan's Rex session. The tab runs `aws sso login --sso-session betatech --use-device-code
--no-browser` and an ssh to a cube that waits on the Tailscale check, both at once. It shows
the AWS code, a link to the AWS sign-in page, and the Tailscale link on its own line. Luan
opens them on his Mac and approves them. When both are done, the tab prints "Done" and closes
itself. An AWS code that expires before Luan gets to it is replaced with a new one, and a
Tailscale link is replaced after 15 minutes.

## Agents: when a login has expired

```sh
devbox-logins --wait     # opens the tab (or finds the open one), waits until Luan has approved it
devbox-logins            # the same without waiting; then poll `devbox-logins --check`
devbox-logins --check    # report only: exit 0 when both logins are valid
```

`--wait` returns once the logins asked for are valid, or when the tab closes, and gives up after
an hour, so give the bash tool a long enough timeout, and tell Luan in your reply that the tab
is waiting for him. Pass `--aws-only` or `--tailscale-only` when the work needs only one login.

## Behaviour

- **One tab.** If the tab is already open, in any session, it opens no other. A lock keeps two
  callers from both opening one. If the open tab lacks a login that has expired since (it was
  opened for AWS only, say), one tab for both replaces it. A tab whose program has ended is
  closed and replaced.
- **Luan's session.** The tab opens in the session the Rex app on the Mac is attached to,
  which is remembered in `~/.local/state/devbox-logins/session` for mornings when the Mac is
  asleep. If no app is attached and nothing is remembered, the only session on the server is
  used. `--session` (or `DEVBOX_LOGINS_SESSION`) takes a session or a block ID instead. The
  caller's own session doesn't count, so an agent in another session still reaches Luan's.
- **Quiet.** The tab opens in the background, with a bell and a Program Status (OSC 7501)
  "blocked, auth" record, so Rex marks the tab and the session as waiting on Luan. `--focus`
  makes it the active tab; the morning job uses it.
- **Morning job.** `devbox-logins --focus` runs on weekdays at 07:00, in the box's time zone
  (America/New_York). If the box was off at 07:00, it runs at boot, once the Rex server has a
  session (the job's `requires`). See `dot jobs devbox-logins`.
- **Cubes.** `beta-gse-ub06276`, then `ua72625`, `ub06280` and `ua72622`: always-on cubes in
  `~/.ssh/known_hosts`. The first cube that answers decides, and the ssh runs `true` there and
  nothing else. `DEVBOX_LOGINS_CUBES` overrides the list.
- **Testing.** `devbox-logins --force --dry-run` opens the tab with fake links and logs
  nothing in. Any key in the tab pretends both were approved; otherwise it closes after 60
  seconds. A dry run never replaces an open tab, and a real call replaces a dry one. `--force`
  alone skips the checks, and AWS signs in again even if it's still valid.

## Rules

- **It never approves anything.** The device code and the links are for Luan, on his Mac. Don't
  open them in `wb`, which has Luan's Microsoft session.
- **AWS uses the device code only.** Plain `aws sso login` sends the browser to the devbox's
  localhost, which the Mac can't reach.
- **No secrets leave the tab.** The code and links appear only in the tab. On the way they sit in
  private files in `$XDG_RUNTIME_DIR`: the tab's directory, removed when it closes, and the
  check's ssh output, removed as soon as it's read. Everything else prints only valid, expired,
  or an error with its links removed. The AWS tokens stay in `~/.aws/sso/cache`.
