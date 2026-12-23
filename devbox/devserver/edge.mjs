#!/usr/bin/env node
// The devbox's dev server edge: one fixed port that serves every portless route on the box by
// its Host header, so the Mac needs one Rex forward and one portless alias for all of them
// (README.md). Plain HTTP on loopback only; the Mac's portless does the TLS.
//
//   Host <route>.localhost         -> proxied to the route's port (HTTP and WebSocket)
//   Host localhost / 127.0.0.1     -> this edge's own pages: /, /open, /diag, /routes.json, /report
//   any *.localhost, /__devbox/ping -> answered here, for the Mac-side checks in /open and /diag
//
// No dependencies: Node's own http and net. Routes come from portless's routes.json, read again
// whenever it changes, so new worktrees and restarted dev servers need nothing here.

import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";

const PORT = Number(process.env.DEVBOX_EDGE_PORT || 7355);
const STATE_DIR = process.env.PORTLESS_STATE_DIR || path.join(os.homedir(), ".portless");
const ROUTES_FILE = path.join(STATE_DIR, "routes.json");
const CONTROL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Pages the Mac opens come through the Rex forward as http://localhost:PORT.
const PAGE_ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]);
const HOSTNAME_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.localhost$/;
const PING_PATH = "/__devbox/ping";
// Not passed on. `expect`: Node has already answered a 100-continue.
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-connection", "upgrade", "te", "trailer", "expect"]);
const MAX_REPORTS = 50;
// DEVBOX_EDGE_LOG=all logs every proxied request, not only page loads.
const LOG_ALL = process.env.DEVBOX_EDGE_LOG === "all";

const reports = [];

// ---------------------------------------------------------------------------------------------
// Routes

let cached = { mtimeMs: -1, routes: [] };

function pidAlive(pid) {
	if (pid === 0) return true; // a static alias (`portless alias`)
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		return err.code === "EPERM";
	}
}

/** The checkout a dev server runs from: the nearest directory above its cwd with a .git. */
function worktreeOf(pid) {
	let dir = null;
	try {
		dir = fs.readlinkSync(`/proc/${pid}/cwd`);
	} catch {}
	for (; dir && dir !== "/"; dir = path.dirname(dir)) {
		if (fs.existsSync(path.join(dir, ".git"))) return dir;
	}
	return null;
}

function liveRoutes() {
	let mtimeMs = -1;
	try {
		mtimeMs = fs.statSync(ROUTES_FILE).mtimeMs;
	} catch {
		return [];
	}
	if (mtimeMs !== cached.mtimeMs) {
		try {
			const raw = JSON.parse(fs.readFileSync(ROUTES_FILE, "utf8"));
			cached = { mtimeMs, routes: Array.isArray(raw) ? raw : [] };
		} catch {
			// portless rewrites the file in place; keep the last good copy until it parses.
		}
	}
	return cached.routes.filter(
		(r) =>
			r &&
			typeof r.hostname === "string" &&
			HOSTNAME_RE.test(r.hostname.toLowerCase()) &&
			Number.isInteger(r.port) &&
			r.port > 0 &&
			r.port < 65536 &&
			Number.isInteger(r.pid) &&
			r.pid >= 0 &&
			r.retired !== true &&
			pidAlive(r.pid),
	);
}

function findRoute(host) {
	return liveRoutes().find((r) => r.hostname.toLowerCase() === host);
}

function describeRoutes() {
	return liveRoutes()
		.map((r) => ({
			hostname: r.hostname,
			url: `https://${r.hostname}/`,
			port: r.port,
			worktree: worktreeOf(r.pid),
		}))
		.sort((a, b) => (a.worktree || "").localeCompare(b.worktree || "") || a.hostname.localeCompare(b.hostname));
}

// ---------------------------------------------------------------------------------------------
// Proxying

/** The request's host name, lowercased, without its port. */
function requestHost(req) {
	return (req.headers.host || "").toLowerCase().replace(/:\d+$/, "");
}

function forwardedHeaders(req) {
	const headers = {};
	for (const [key, value] of Object.entries(req.headers)) {
		if (!HOP_BY_HOP.has(key)) headers[key] = value;
	}
	const peer = req.socket.remoteAddress || "127.0.0.1";
	headers["x-forwarded-for"] = req.headers["x-forwarded-for"] ? `${req.headers["x-forwarded-for"]}, ${peer}` : peer;
	// Set by the Mac's portless, which took the browser's https on 443; a request that didn't
	// come through it (curl on the box) is plain http.
	headers["x-forwarded-proto"] ??= "http";
	headers["x-forwarded-host"] ??= req.headers.host;
	return headers;
}

function proxyRequest(req, res, route) {
	const upstream = http.request({
		host: "127.0.0.1",
		port: route.port,
		method: req.method,
		path: req.url,
		headers: forwardedHeaders(req),
		// A new loopback connection per request: no reused socket that the dev server has
		// just closed (Node closes idle ones after 5 s), so no spurious 502s.
		agent: false,
	});
	upstream.on("response", (up) => {
		const raw = [];
		for (let i = 0; i < up.rawHeaders.length; i += 2) {
			if (!HOP_BY_HOP.has(up.rawHeaders[i].toLowerCase())) raw.push(up.rawHeaders[i], up.rawHeaders[i + 1]);
		}
		res.writeHead(up.statusCode, up.statusMessage, raw);
		// Page loads only, without the query (sign-in callbacks carry a code there).
		if (LOG_ALL || req.headers["sec-fetch-mode"] === "navigate") {
			console.log(`${req.headers["sec-fetch-mode"] === "navigate" ? "nav" : "req"} ${req.method} ${route.hostname}${req.url.split("?")[0]} ${up.statusCode}`);
		}
		// Not up.pipe(res): a dev server that dies mid-response never ends `up`, and the
		// browser's request would hang. pipeline destroys res instead.
		pipeline(up, res, () => {});
	});
	upstream.on("error", (err) => {
		if (res.headersSent) {
			res.destroy();
			return;
		}
		sendPage(res, 502, "Dev server not answering", `
			<p><code>${esc(route.hostname)}</code> is registered on the devbox for port ${route.port},
			but nothing answered there (${esc(err.code || err.message)}). Its dev server may be starting or
			restarting; reload in a moment.</p>`);
	});
	res.on("close", () => {
		if (!res.writableFinished) upstream.destroy();
	});
	req.pipe(upstream);
}

function proxyUpgrade(req, socket, head, route) {
	const upstream = net.connect({ port: route.port, host: "127.0.0.1", noDelay: true }, () => {
		const lines = [`${req.method} ${req.url} HTTP/1.1`];
		const headers = forwardedHeaders(req);
		// The upgrade itself must reach the dev server.
		headers.connection = "Upgrade";
		headers.upgrade = req.headers.upgrade;
		for (const [key, value] of Object.entries(headers)) {
			for (const v of Array.isArray(value) ? value : [value]) lines.push(`${key}: ${v}`);
		}
		upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
		if (head?.length) upstream.write(head);
		upstream.pipe(socket);
		socket.pipe(upstream);
	});
	upstream.on("error", () => socket.destroy());
	socket.on("error", () => upstream.destroy());
	upstream.on("close", () => socket.destroy());
	socket.on("close", () => upstream.destroy());
}

// ---------------------------------------------------------------------------------------------
// The Mac-side check: a page on http://localhost:PORT fetches /__devbox/ping on a route's https
// name. It only succeeds through the whole chain: Mac DNS -> the Mac's portless (TLS with a
// trusted certificate) -> its alias -> the Rex forward -> this edge.

function answerPing(req, res, host, url) {
	const headers = { "content-type": "application/json", "cache-control": "no-store", vary: "Origin" };
	const origin = req.headers.origin;
	if (origin && PAGE_ORIGINS.has(origin)) headers["access-control-allow-origin"] = origin;
	res.writeHead(200, headers);
	res.end(JSON.stringify({ ok: true, host, n: url.searchParams.get("n") }));
}

// ---------------------------------------------------------------------------------------------
// The edge's own pages

function esc(s) {
	return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/** A value as JSON that is safe inside an inline <script>: no `</script>` can end it. */
function js(value) {
	return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/** The id a page reports under, as `devserver` makes them; anything else becomes none. */
function reportId(url) {
	const id = url.searchParams.get("id") || "";
	return /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : "";
}

const CSS = `
body { font: 15px/1.5 -apple-system, system-ui, sans-serif; margin: 2rem auto; max-width: 52rem; padding: 0 1rem; color: #222; }
h1 { font-size: 1.4rem; } h2 { font-size: 1.1rem; margin-top: 1.6rem; }
code, pre { font: 13px ui-monospace, Menlo, monospace; background: #f3f3f3; border-radius: 4px; padding: 0.1rem 0.3rem; }
pre { padding: 0.7rem; overflow-x: auto; }
table { border-collapse: collapse; } td { padding: 0.15rem 1rem 0.15rem 0; }
.ok { color: #18794e; } .bad { color: #c62828; } .muted { color: #777; }
@media (prefers-color-scheme: dark) { body { background: #111; color: #ddd; } code, pre { background: #222; } }
`;

function sendPage(res, status, title, body, extraHead = "") {
	res.writeHead(status, {
		"content-type": "text/html; charset=utf-8",
		"cache-control": "no-store",
		"x-frame-options": "DENY",
		"referrer-policy": "no-referrer",
	});
	res.end(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="viewport" content="width=device-width"><style>${CSS}</style>${extraHead}</head>
<body><h1>${esc(title)}</h1>${body}
<p class="muted">devbox edge on 127.0.0.1:${PORT} · <a href="http://localhost:${PORT}/">all dev servers</a></p></body></html>`);
}

// One-time Mac setup, shown by the pages and by `devserver mac-setup`. No inline comments: an
// interactive zsh runs `#` as an argument.
const MAC_SETUP = `cd ~/beta/config-service
pnpm exec portless service install --wildcard
pnpm exec portless alias config ${PORT}
pnpm exec portless service status`;

const MAC_SETUP_NOTES = `Run it in a config-service checkout; it asks for sudo once. The second line (re)installs
the Mac's portless as its root LaunchDaemon (sh.portless.proxy, HTTPS on 443, started at boot)
in wildcard mode, so every *.config.localhost name it doesn't serve itself falls back to the
alias config.localhost -> 127.0.0.1:${PORT}, which Rex.app forwards to the devbox. The daemon
takes PORTLESS_WILDCARD from its plist, not from your shell, so \`proxy stop\` and \`proxy start\`
don't change it: launchd restarts it as it was. The last line should say Wildcard: yes.
Then run \`devserver doctor --mac\` on the devbox: it finds names an older alias on the Mac still
answers (they win over the wildcard) and prints a \`pnpm exec portless alias --remove\` line
for each. \`pnpm exec portless list\` marks aliases with (alias).`;

const SETUP_HTML = `<pre>${esc(MAC_SETUP)}</pre><p class="muted">${esc(MAC_SETUP_NOTES)}</p>`;

function routesTable(routes) {
	if (routes.length === 0) return `<p>No dev servers are running on the devbox.</p>`;
	const groups = new Map();
	for (const r of routes) {
		const key = r.worktree || "(alias or unknown checkout)";
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(r);
	}
	return [...groups]
		.map(([wt, rs]) => `<h2><code>${esc(wt.replace(os.homedir(), "~"))}</code></h2><table>${rs
			.map((r) => `<tr><td><a href="${esc(r.url)}">${esc(r.hostname)}</a></td><td class="muted">:${r.port}</td></tr>`)
			.join("")}</table>`)
		.join("");
}

function indexPage(res) {
	sendPage(res, 200, "Devbox dev servers", `${routesTable(describeRoutes())}
<h2>Mac setup</h2>
<p><a href="/diag">Check this Mac</a>, or do the one-time setup:</p>${SETUP_HTML}`);
}

/** The browser side of the checks, for /open and /diag. */
const PAGE_JS = `
const PORT = ${js(String(PORT))};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Answers only through the whole chain: Mac DNS, the Mac's portless (TLS it trusts), its
// alias, the Rex forward and this edge.
async function pingHost(host) {
  const n = Math.random().toString(36).slice(2);
  try {
    const r = await fetch("https://" + host + "${PING_PATH}?n=" + n, { cache: "no-store" });
    return (await r.json()).n === n;
  } catch { return false; }
}
// Whether something on the Mac answers https://host with a certificate the browser trusts,
// whatever it answers; the response is opaque.
async function tlsAnswers(host) {
  try { await fetch("https://" + host + "/__devbox/tls", { mode: "no-cors", cache: "no-store" }); return true; }
  catch { return false; }
}
// "ok": reaches this edge. "other": the Mac's portless answers the name itself (an older alias,
// a dev server on the Mac, or no wildcard mode). "none": no trusted https for it (no portless on
// 443, or a certificate it hasn't signed yet).
async function probe(host) {
  return (await pingHost(host)) ? "ok" : (await tlsAnswers(host)) ? "other" : "none";
}
// probe, given time for a certificate: portless 0.19 signs one new name every 15 s once four
// are spent.
async function settle(host) {
  let status;
  for (let tries = 0; tries < 3; tries++) {
    if (tries) await sleep(16000);
    if ((status = await probe(host)) !== "none") break;
  }
  return status;
}
async function report(body) {
  try { await fetch("/report", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); } catch {}
}
function wrongPort(el) {
  if (location.port === PORT) return false;
  el.className = "bad";
  el.textContent = "Rex forwarded this page on port " + location.port + ", not " + PORT + ", so the Mac's portless alias can't reach the devbox.";
  return true;
}
`;

// Ground's first page load opens the Ground host and the APIs it calls. A fresh portless 0.19
// on the Mac signs at most 4 new certificates at once and then one every 15 s, so /open makes
// them before it goes to the app, the target first.
const API_FIRST = ["charge", "entity", "support-api", "parts-api", "maintenance-api"];

function openPage(res, url) {
	const to = url.searchParams.get("to") || "";
	const id = reportId(url);
	let target;
	try {
		target = new URL(to);
	} catch {}
	const routes = describeRoutes();
	const route = target && target.protocol === "https:" && !target.port && routes.find((r) => r.hostname === target.hostname);
	if (!route) {
		sendPage(res, 404, "No such dev server", `<p><code>${esc(to)}</code> isn't a dev server running on the devbox.</p>${routesTable(routes)}`);
		return;
	}
	const appOf = (h) => h.replace(/\.config\.localhost$/, "").split(".").pop();
	const siblings = routes
		.filter((r) => r.worktree && r.worktree === route.worktree && r.hostname !== route.hostname && API_FIRST.includes(appOf(r.hostname)))
		.sort((a, b) => API_FIRST.indexOf(appOf(a.hostname)) - API_FIRST.indexOf(appOf(b.hostname)))
		.map((r) => r.hostname);
	sendPage(res, 200, `Opening ${route.hostname}`, `
<p>Going to <a href="${esc(target.href)}">${esc(target.href)}</a>.</p>
<p id="check" class="muted">Checking that this Mac reaches it…</p>
<div id="setup" hidden><p>Do this once on the Mac, then this page carries on by itself:</p>${SETUP_HTML}</div>
<script>${PAGE_JS}
(async () => {
  const el = document.getElementById("check"), setup = document.getElementById("setup");
  const target = ${js(target.href)}, host = ${js(route.hostname)}, siblings = ${js(siblings)}, id = ${js(id)};
  if (wrongPort(el)) return report({ page: "open", id, host, ok: false, reason: "port", port: location.port });
  let reported = "", status;
  const started = Date.now(), giveUp = started + 30 * 60 * 1000;
  const say = {
    other: "The Mac's portless answers " + host + " itself (an older alias, a dev server running on the Mac, or no wildcard mode). Run devserver doctor --mac on the devbox to see which.",
    cert: "Waiting for the Mac's portless to sign a certificate for " + host + "…",
    stuck: "The Mac has no certificate for " + host + " after a minute and a half. Run devserver doctor --mac on the devbox.",
    chain: "This Mac can't reach " + host + " yet.",
  };
  while ((status = await probe(host)) !== "ok") {
    if (Date.now() > giveUp) { el.textContent = "Still can't reach " + host + ". Reload this page to check again."; return; }
    // Without the alias, the Mac isn't set up, whatever answers the name. With it, either the
    // Mac's portless answers the name itself ("other"), or the name only waits for its
    // certificate.
    let reason = "chain";
    if (await pingHost("config.localhost")) reason = status === "other" ? "other" : Date.now() - started < 90000 ? "cert" : "stuck";
    setup.hidden = reason !== "chain";
    el.className = reason === "cert" ? "muted" : "bad";
    el.textContent = say[reason];
    if (reported !== reason) { reported = reason; report({ page: "open", id, host, ok: false, reason }); }
    await sleep(4000);
  }
  setup.hidden = true;
  const shadowed = [];
  for (const [i, h] of siblings.entries()) {
    el.className = "muted"; el.textContent = "Preparing " + h + " (" + (i + 2) + "/" + (siblings.length + 1) + ")…";
    if ((await settle(h)) === "other") shadowed.push(h);
  }
  el.className = "ok"; el.textContent = "Opening…";
  // The app still opens; calls to a shadowed API go to whatever the Mac serves there.
  await report({ page: "open", id, host, ok: true, shadowed });
  location.replace(target);
})();
</script>`);
}

// What the Mac's half does, from the Mac's browser: the alias (config.localhost is a route of its
// own), wildcard mode (a name nobody registered), and each name in `names` (default Ground's):
// an older alias for one of them on the Mac wins over the wildcard. A failed ping whose TLS still
// worked means the Mac's portless answered with a route that doesn't lead here ("other"); failed
// TLS means no certificate (yet: portless 0.19 signs one new name every 15 s once four are
// spent) or no portless on 443 ("none").
function diagPage(res, url) {
	const id = reportId(url);
	const names = (url.searchParams.get("names") || "")
		.split(",")
		.map((n) => n.trim().toLowerCase())
		.filter((n) => HOSTNAME_RE.test(n));
	if (names.length === 0) {
		names.push(describeRoutes().find((r) => /(^|\.)ground\.config\.localhost$/.test(r.hostname))?.hostname || "ground.config.localhost");
	}
	const probes = [
		["alias", "config.localhost"],
		["wildcard", `devbox-probe-${Math.random().toString(36).slice(2, 8)}.config.localhost`],
		...names.map((n) => ["name", n]),
	];
	sendPage(res, 200, "Devbox dev servers: Mac check", `
<p id="check" class="muted">Checking this Mac's portless…</p><table id="results"></table>
<script>${PAGE_JS}
(async () => {
  const el = document.getElementById("check"), table = document.getElementById("results");
  const probes = ${js(probes)}, id = ${js(id)}, results = [];
  const label = { ok: "reaches the devbox", other: "answered by something else", none: "no trusted https" };
  if (wrongPort(el)) return report({ page: "diag", id, reason: "port", port: location.port });
  for (const [kind, host] of probes) {
    // Names only tell something once the alias and wildcard mode work.
    if (kind === "name" && results.some((r) => r.kind !== "name" && r.status !== "ok")) break;
    el.textContent = "Checking " + host + "…";
    const status = await settle(host);
    results.push({ kind, host, status });
    const row = table.insertRow();
    row.insertCell().textContent = kind;
    row.insertCell().textContent = host;
    const cell = row.insertCell();
    cell.textContent = label[status];
    cell.className = status === "ok" ? "ok" : "bad";
  }
  el.textContent = "Done; you can close this tab.";
  await report({ page: "diag", id, results });
})();
</script>`);
}

function readBody(req, limit) {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks = [];
		req.on("data", (c) => {
			size += c.length;
			if (size > limit) {
				reject(new Error("too large"));
				req.destroy();
			} else chunks.push(c);
		});
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

async function controlPlane(req, res, url) {
	if (req.method === "GET" && url.pathname === "/") return indexPage(res);
	if (req.method === "GET" && url.pathname === "/open") return openPage(res, url);
	if (req.method === "GET" && url.pathname === "/diag") return diagPage(res, url);
	if (req.method === "GET" && url.pathname === "/routes.json") {
		res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
		return res.end(JSON.stringify(describeRoutes(), null, 2));
	}
	if (req.method === "GET" && url.pathname === "/reports") {
		const id = url.searchParams.get("id");
		res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
		return res.end(JSON.stringify(id ? reports.filter((r) => r.id === id) : reports));
	}
	if (req.method === "POST" && url.pathname === "/report") {
		// Only the edge's own pages, as the Mac's browser sends them.
		if (!PAGE_ORIGINS.has(req.headers.origin || "")) {
			res.writeHead(403).end();
			return;
		}
		try {
			// A /diag report has a line per name: a few KB for dozens of worktrees.
			const body = JSON.parse(await readBody(req, 65536));
			const entry = { at: new Date().toISOString(), ...body, peer: req.socket.remoteAddress, ua: req.headers["user-agent"] };
			reports.push(entry);
			if (reports.length > MAX_REPORTS) reports.shift();
			console.log(`report ${JSON.stringify(entry)}`);
			res.writeHead(204).end();
		} catch {
			res.writeHead(400).end();
		}
		return;
	}
	if (req.method === "GET" && url.pathname === "/mac-setup.txt") {
		res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
		return res.end(`${MAC_SETUP}\n\n${MAC_SETUP_NOTES}\n`);
	}
	if (url.pathname === "/health") return res.writeHead(200, { "content-type": "text/plain" }).end("ok\n");
	sendPage(res, 404, "Not found", `<p>Nothing at <code>${esc(url.pathname)}</code>.</p>`);
}

// ---------------------------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
	const host = requestHost(req);
	let url;
	try {
		url = new URL(req.url, "http://edge");
	} catch {
		res.writeHead(400).end();
		return;
	}
	if (CONTROL_HOSTS.has(host)) return controlPlane(req, res, url);
	if (!HOSTNAME_RE.test(host)) {
		// Only *.localhost names: nothing else should ever arrive here.
		res.writeHead(421, { "content-type": "text/plain" }).end(`misdirected request for ${host}\n`);
		return;
	}
	if (url.pathname === PING_PATH) {
		console.log(`ping ${host} from ${req.headers.origin || "-"}`);
		return answerPing(req, res, host, url);
	}
	const route = findRoute(host);
	if (!route) {
		sendPage(res, 404, "No dev server here", `<p>Nothing on the devbox serves <code>${esc(host)}</code> right now.</p>${routesTable(describeRoutes())}`);
		return;
	}
	if (route.upstream?.tls) {
		sendPage(res, 502, "Unsupported route", `<p><code>${esc(host)}</code> is a portless alias with an https upstream, which this edge doesn't proxy.</p>`);
		return;
	}
	proxyRequest(req, res, route);
});

server.on("upgrade", (req, socket, head) => {
	const route = findRoute(requestHost(req));
	if (!route || route.upstream?.tls) {
		socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
		return;
	}
	proxyUpgrade(req, socket, head, route);
});

// Longer than the Mac's portless keeps an idle upstream connection, so it never reuses one this
// edge has just closed (Node's default is 5 s).
server.keepAliveTimeout = 65_000;

server.listen(PORT, "127.0.0.1", () => {
	console.log(`devbox edge on http://127.0.0.1:${PORT}, routes from ${ROUTES_FILE}`);
});
