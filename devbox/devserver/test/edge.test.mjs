// node --test devbox/devserver/test/edge.test.mjs
// The edge against a fake dev server and a routes.json of its own, on a free port.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";

const EDGE = join(dirname(fileURLToPath(import.meta.url)), "..", "edge.mjs");
const state = mkdtempSync(join(tmpdir(), "devbox-edge-test-"));
let app, appPort, edge, edgePort;

const freePort = () =>
	new Promise((resolve) => {
		const s = net.createServer().listen(0, "127.0.0.1", () => {
			const { port } = s.address();
			s.close(() => resolve(port));
		});
	});

function request(path, { host, method = "GET", headers = {}, body } = {}) {
	return new Promise((resolve, reject) => {
		const req = http.request({ host: "127.0.0.1", port: edgePort, path, method, headers: { host, ...headers } }, (res) => {
			let data = "";
			res.on("data", (c) => (data += c));
			res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
		});
		req.on("error", reject);
		req.end(body);
	});
}

function upgrade(host) {
	return new Promise((resolve) => {
		const s = net.connect(edgePort, "127.0.0.1", () =>
			s.write(`GET /hmr HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n`),
		);
		let data = "";
		s.on("data", (c) => {
			data += c;
			if (data.includes("hello over the socket")) {
				s.destroy();
				resolve(data);
			}
		});
		s.on("close", () => resolve(data));
	});
}

before(async () => {
	appPort = await freePort();
	edgePort = await freePort();
	app = http.createServer((req, res) => {
		if (req.url === "/die") {
			// Headers and part of the body, then the dev server goes away.
			res.writeHead(200, { "content-length": "100" });
			res.write("partial");
			setTimeout(() => res.socket.destroy(), 100);
			return;
		}
		res.setHeader("set-cookie", ["a=1", "b=2"]);
		res.end(JSON.stringify({ host: req.headers.host, url: req.url, xfp: req.headers["x-forwarded-proto"], method: req.method }));
	});
	app.on("upgrade", (req, socket) => {
		socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
		socket.write(`hello over the socket from ${req.headers.host}`);
	});
	await new Promise((r) => app.listen(appPort, "127.0.0.1", r));
	writeFileSync(
		join(state, "routes.json"),
		JSON.stringify([
			{ hostname: "wt.ground.config.localhost", port: appPort, pid: process.pid },
			{ hostname: "gone.ground.config.localhost", port: appPort, pid: 2 ** 22 + 12345 },
			{ hostname: "evil.example.com", port: appPort, pid: process.pid },
		]),
	);
	edge = spawn(process.execPath, [EDGE], { env: { ...process.env, PORTLESS_STATE_DIR: state, DEVBOX_EDGE_PORT: String(edgePort) }, stdio: ["ignore", "pipe", "inherit"] });
	await new Promise((resolve) => edge.stdout.on("data", (d) => String(d).includes("devbox edge on") && resolve()));
});

after(() => {
	edge?.kill("SIGKILL");
	app?.close();
	rmSync(state, { recursive: true, force: true });
});

test("proxies a live route by Host, keeping the Host, the path and repeated headers", async () => {
	const res = await request("/chargers?x=1", { host: "wt.ground.config.localhost", headers: { "x-forwarded-proto": "https" } });
	assert.equal(res.status, 200);
	assert.deepEqual(JSON.parse(res.body), { host: "wt.ground.config.localhost", url: "/chargers?x=1", xfp: "https", method: "GET" });
	assert.deepEqual(res.headers["set-cookie"], ["a=1", "b=2"]);
});

test("a request that didn't come through the Mac's portless is plain http", async () => {
	const res = await request("/", { host: "wt.ground.config.localhost" });
	assert.equal(JSON.parse(res.body).xfp, "http");
});

test("serves only live *.localhost routes", async () => {
	assert.equal((await request("/", { host: "gone.ground.config.localhost" })).status, 404);
	assert.equal((await request("/", { host: "nope.config.localhost" })).status, 404);
	assert.equal((await request("/", { host: "evil.example.com" })).status, 421);
});

test("proxies WebSocket upgrades", async () => {
	assert.match(await upgrade("wt.ground.config.localhost"), /101 Switching Protocols[\s\S]*hello over the socket from wt\.ground\.config\.localhost/);
	assert.match(await upgrade("nope.config.localhost"), /404 Not Found/);
});

test("answers the chain check itself, with CORS only for its own pages", async () => {
	const own = await request("/__devbox/ping?n=abc", { host: "wt.ground.config.localhost", headers: { origin: `http://localhost:${edgePort}` } });
	assert.equal(own.headers["access-control-allow-origin"], `http://localhost:${edgePort}`);
	assert.deepEqual(JSON.parse(own.body), { ok: true, host: "wt.ground.config.localhost", n: "abc" });
	const other = await request("/__devbox/ping?n=abc", { host: "wt.ground.config.localhost", headers: { origin: "https://example.com" } });
	assert.equal(other.headers["access-control-allow-origin"], undefined);
});

test("lists routes and opens only live ones", async () => {
	const routes = JSON.parse((await request("/routes.json", { host: "localhost" })).body);
	assert.deepEqual(routes.map((r) => r.hostname), ["wt.ground.config.localhost"]);
	assert.equal((await request(`/open?to=${encodeURIComponent("https://wt.ground.config.localhost/chargers")}`, { host: "localhost" })).status, 200);
	for (const to of ["https://example.com/", "http://wt.ground.config.localhost/", "https://wt.ground.config.localhost:8443/", "https://gone.ground.config.localhost/"]) {
		assert.equal((await request(`/open?to=${encodeURIComponent(to)}`, { host: "localhost" })).status, 404, to);
	}
});

test("takes reports only from its own pages", async () => {
	const body = JSON.stringify({ id: "t1", ok: true, host: "wt.ground.config.localhost" });
	const json = { "content-type": "application/json" };
	assert.equal((await request("/report", { host: "localhost", method: "POST", headers: { ...json, origin: "https://example.com" }, body })).status, 403);
	assert.equal((await request("/report", { host: "localhost", method: "POST", headers: { ...json, origin: `http://localhost:${edgePort}` }, body })).status, 204);
	const reports = JSON.parse((await request("/reports?id=t1", { host: "localhost" })).body);
	assert.equal(reports.length, 1);
	assert.equal(reports[0].ok, true);
});

test("a dev server dying mid-response ends the browser's request", async () => {
	const outcome = await new Promise((resolve) => {
		const req = http.get({ host: "127.0.0.1", port: edgePort, path: "/die", headers: { host: "wt.ground.config.localhost" } }, (res) => {
			res.on("data", () => {});
			res.on("end", () => resolve("ended"));
			res.on("error", () => resolve("closed"));
			res.on("aborted", () => resolve("closed"));
		});
		req.on("error", () => resolve("closed"));
		setTimeout(() => resolve("hung"), 2000);
	});
	assert.equal(outcome, "closed");
});

test("ids and values can't break out of the pages' scripts", async () => {
	const evil = "</script><script>alert(1)</script>";
	for (const path of [`/diag?id=${encodeURIComponent(evil)}`, `/open?to=${encodeURIComponent("https://wt.ground.config.localhost/")}&id=${encodeURIComponent(evil)}`]) {
		const res = await request(path, { host: "localhost" });
		assert.equal(res.status, 200, path);
		assert.doesNotMatch(res.body, /alert\(1\)/, path);
		assert.equal(res.body.match(/<script>/g).length, 1, path);
	}
});
