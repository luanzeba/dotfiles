# devserver

The devbox's dev servers in the Mac's browser, at the same `https://<worktree>.<app>.config.localhost`
names they have on the box, so Kinde staging's callbacks still match. One Rex forward and one
portless alias on the Mac cover every worktree and every restart; nothing changes on the Mac per
dev server. `devbox/install` links `devserver` into `~/.local/bin` and enables `devbox-edge.service`.

```sh
devserver open                 # this checkout's Ground, in the Mac's browser
devserver open charge          # another app of this checkout
devserver open https://ocpp-logs.ground.config.localhost/chargers
devserver ls                   # every dev server on the box, by checkout
devserver doctor [--mac]       # which link is broken, if one is; --mac checks from the Mac
devserver mac-setup            # the one-time Mac setup
```

## How it works

```
Mac browser ── https://ocpp-logs.ground.config.localhost (Mac's portless on 443, the Mac's own CA)
            ── wildcard fallback to the alias config.localhost -> 127.0.0.1:7355
            ── Rex.app forward: the Mac's 127.0.0.1:7355 -> the box's 127.0.0.1:7355
            ── edge.mjs: routes by Host from ~/.portless/routes.json -> 127.0.0.1:<app port>
```

- **The edge** (`edge.mjs`, `devbox-edge.service`) listens on 127.0.0.1:7355 only, in plain HTTP;
  the Mac's portless does the TLS. It reads portless's `routes.json` again whenever it changes,
  so new worktrees and restarted dev servers on new ports need nothing. It proxies HTTP and
  WebSockets (Vite's HMR) to the app's port directly, not through the box's portless.
  It serves only live `*.localhost` routes; any other Host gets 421 or 404. Its own pages
  (`/`, `/open`, `/diag`, `/routes.json`) answer only Host `localhost`, `127.0.0.1` or `[::1]`.
- **The forward** is Rex.app's own: `devserver open` asks the Mac's Rex app to open
  `http://localhost:7355/open?to=…` (`client.url.open`). A localhost link from the box makes
  Rex.app forward that port from the Mac first, on the same port, and the forward then stays up
  (`rex forward ls`). Each `devserver open` brings it back if Rex.app dropped it.
- **The page** at `/open` checks the Mac's half from the Mac's browser: it fetches
  `https://<host>/__devbox/ping`, which only answers through the whole chain. It then has the
  Mac's portless sign certificates for the APIs the app calls (portless 0.19 signs at most four
  new names at once, then one every 15 seconds), and goes to the app. It reports to the edge, so
  `devserver open` can say whether the page loaded. Until the Mac is set up, it shows the setup;
  if only a new name's certificate is pending (the alias answers), it waits instead.
- **The Mac's portless** is its root LaunchDaemon (`portless service install --wildcard`: HTTPS on
  443, from boot) in wildcard mode, with one static alias, `config` -> 7355 (`devserver mac-setup`
  explains each step). Names the Mac serves itself win: while config-service's `pnpm dev` runs on
  the Mac, its apps (and the box's worktree names under them, such as `ocpp-logs.ground…` under
  `ground…`) go to the Mac's servers.
- **`devserver doctor --mac [NAME...]`** opens `/diag` on the Mac, which pings `config.localhost`
  (the alias), a random name (wildcard mode), and every app's plain name, the box's live routes
  and the NAMEs. It says which link is missing, and prints a `pnpm exec portless alias --remove`
  line for each name the Mac still answers itself (an older alias wins over the wildcard).

## Security

- Nothing listens beyond loopback: the edge on the box's 127.0.0.1, the forward on the Mac's.
  The forward rides Rex's connection, over the tailnet, which only Luan's devices reach.
- The box gets nothing new on the Mac. `devserver open` uses `client.url.open`, which Rex.app's
  Remote Control setting already allows; the edge only serves pages to the Mac's browser.
  Remote Control itself is broad: any process on the box can then perform any Rex.app action.
  With it off, the forward Rex.app already holds keeps working, and `devserver open` prints the
  link to click in a Rex terminal instead.
- The Mac keeps its own portless CA. The box's CA is never trusted on the Mac.
- `/report` takes only small JSON from the edge's own pages (their Origin). The edge logs the
  last 50 reports and keeps them for `GET /reports` (loopback, no CORS), which `devserver` reads.
  Values written into the pages' scripts are escaped so they can't end the script, and report
  ids are limited to letters, digits and dashes.

## Notes

- The port is 7355 (`DEVBOX_EDGE_PORT`), outside portless's 4000-4999 app range on both machines.
- `client.url.open` of a `https://*.localhost` URL directly is untested: Rex.app may treat it as a
  localhost link and try to forward 443. Always go through `devserver open`.
- `devserver open` picks the connected Mac app; set `DEVSERVER_REX_CLIENT` if there are several.
