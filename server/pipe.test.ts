import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { connectDaemon, daemonAnswers, daemonTransport, hello, isPipePath, newNonce, parseAddress, pidAlive, proof, proveToDaemon, readAddress, sameProof, type Address } from "../hooks/pipe-client.mjs";

// The Windows transport (docs/spec/local-api.md). The exchange itself runs on every system, over a
// plain TCP connection standing for the pipe; what needs a real pipe runs under Windows only.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hameau-pipe-"));
process.env.HAMEAU_HOME = path.join(tmp, "data");
const { listenPipe, requireProof } = await import("./pipe.ts");
const WINDOWS = process.platform === "win32";
const windowsOnly = { skip: WINDOWS ? false : "Windows only" };
const children: ChildProcess[] = [];
after(() => {
  for (const c of children) c.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const PIPE_A = `\\\\.\\pipe\\hameau-${"a".repeat(32)}`;
const PIPE_B = `\\\\.\\pipe\\hameau-${"b".repeat(32)}`;
const newKey = () => crypto.randomBytes(32).toString("base64url");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const portOf = (s: net.Server) => (s.address() as net.AddressInfo).port;

/** An HTTP server behind the proof, as the daemon's, on a TCP port. */
async function guarded(address: { pipe: string; key: string }, opts = {}) {
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push(`${req.method} ${req.url} ${body.length}`);
      res.end(`ok ${req.url}`);
    });
  });
  requireProof(server, () => address, opts);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, requests, port: portOf(server), close: () => (server.closeAllConnections(), server.close()) };
}

/** Sends raw bytes; resolves with everything received once the other end closes (or after `ms`). */
function raw(port: number, steps: (string | ((got: string) => string))[], ms = 1500): Promise<{ got: string; closed: boolean }> {
  return new Promise((resolve) => {
    const sock = net.connect(port, "127.0.0.1");
    let got = "";
    let next = 0;
    const step = () => {
      const s = steps[next++];
      if (s !== undefined) sock.write(typeof s === "string" ? s : s(got));
    };
    const timer = setTimeout(() => finish(false), ms);
    const finish = (closed: boolean) => {
      clearTimeout(timer);
      sock.destroy();
      resolve({ got, closed });
    };
    sock.on("connect", step);
    sock.on("data", (c) => {
      got += c.toString("latin1");
      step();
    });
    sock.on("error", () => {});
    sock.on("close", () => finish(true));
  });
}
const answer = (got: string) => /^HAMEAU\/1 (\S{43}) (\S{43})\n$/.exec(got)!;

/** Someone who holds the name without the key: keeps what it receives, answers with `reply`. */
async function impostor(reply?: (sock: net.Socket, line: string) => void) {
  let got = "";
  const server = net.createServer((sock) => {
    sock.on("error", () => {});
    sock.on("data", (c) => {
      got += c.toString("latin1");
      reply?.(sock, got);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, got: () => got, port: portOf(server) };
}
const prove = (port: number, address: { pipe: string; key: string }, timeoutMs = 300) =>
  new Promise<{ error: Error | null; sock?: net.Socket; ms: number }>((resolve) => {
    const t0 = performance.now();
    proveToDaemon(net.connect(port, "127.0.0.1"), address, timeoutMs, (error, sock) => resolve({ error, sock, ms: performance.now() - t0 }));
  });
const viaProof = (port: number, address: { pipe: string; key: string }, options: http.RequestOptions, body?: string) =>
  new Promise<string>((resolve, reject) => {
    const createConnection: http.RequestOptions["createConnection"] = (_o, done) => {
      proveToDaemon(net.connect(port, "127.0.0.1"), address, 1000, (error, sock) => {
        if (error) return done(error, undefined as never);
        done(null, sock!);
        process.nextTick(() => sock!.resume());
      });
      return undefined;
    };
    const req = http.request({ ...options, createConnection }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve(text));
    });
    req.on("error", reject);
    req.end(body);
  });

// ---------------------------------------------------------------------------
// The exchange
// ---------------------------------------------------------------------------

test("the spec's test vector", () => {
  const address = {
    pipe: "\\\\.\\pipe\\hameau-00112233445566778899aabbccddeeff",
    key: Buffer.from(Array.from({ length: 32 }, (_, i) => i)).toString("base64url"),
  };
  const cn = Buffer.alloc(32, 1).toString("base64url");
  const sn = Buffer.alloc(32, 2).toString("base64url");
  assert.equal(cn, "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE");
  assert.equal(sn, "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI");
  assert.equal(proof("server", address, cn, sn), "Esfk0MQabfDky7gHIBWQUYxYY5fUlb80FXpqxCxXxnc");
  assert.equal(proof("client", address, cn, sn), "DhY_hLxfDiUR1OC6JJONCHVmWp7rkjB-hzsFi1zdslY");
  assert.ok(sameProof("abc", "abc") && !sameProof("abc", "abd") && !sameProof("abc", "ab"));
});

test("address file: only this version and a pipe of this machine; unknown fields ignored", () => {
  const good = { v: 1, pipe: PIPE_A, key: newKey(), pid: 42 };
  assert.deepEqual(parseAddress(JSON.stringify({ ...good, more: true })), good);
  for (const [what, bad] of Object.entries({
    "another version": { ...good, v: 2 },
    "another machine": { ...good, pipe: `\\\\server\\pipe\\hameau-${"a".repeat(32)}` },
    "another name": { ...good, pipe: "\\\\.\\pipe\\docker_engine" },
    "a longer name": { ...good, pipe: `${PIPE_A}0` },
    "upper case": { ...good, pipe: PIPE_A.toUpperCase() },
    "a short key": { ...good, key: "abc" },
    "a padded key": { ...good, key: `${good.key}=` },
    "pid 0": { ...good, pid: 0 },
    "pid as text": { ...good, pid: "42" },
    "no pid": { v: 1, pipe: good.pipe, key: good.key },
    "a list": [good],
    nothing: null,
  })) assert.equal(parseAddress(JSON.stringify(bad)), null, what);
  assert.equal(parseAddress("{"), null);
  assert.equal(parseAddress("\ufeff" + JSON.stringify(good)), null, "no byte order mark");

  const file = path.join(tmp, "address");
  fs.writeFileSync(file, JSON.stringify(good));
  assert.deepEqual(readAddress(file), good);
  fs.writeFileSync(file, JSON.stringify(good) + " ".repeat(4096));
  assert.equal(readAddress(file), null, "over 4 KiB");
  assert.equal(readAddress(path.join(tmp, "missing")), null);
  assert.equal(readAddress(tmp), null, "a folder");
});

test("a pipe's own address is never taken for a file", () => {
  for (const p of ["\\\\.\\pipe\\x", "\\\\?\\pipe\\x", "//./pipe/x", "\\\\.\\PIPE\\x", "\\\\server\\pipe\\x", "\\\\?\\UNC\\server\\pipe\\x"]) {
    assert.ok(isPipePath(p), p);
    assert.equal(readAddress(p), null, p);
  }
  for (const p of ["C:\\Users\\lou\\.config\\hameau\\hameau.sock", "/home/lou/pipe/hameau.sock", "\\\\server\\share\\pipe\\x"]) assert.ok(!isPipePath(p), p);
});

test("a proved connection carries HTTP: small and large bodies, several requests on one connection", async () => {
  const address = { pipe: PIPE_A, key: newKey() };
  const d = await guarded(address);
  assert.equal(await viaProof(d.port, address, { path: "/a" }), "ok /a");
  assert.equal(await viaProof(d.port, address, { path: "/b", method: "POST" }, "x".repeat(3_000_000)), "ok /b");
  // By hand: the proof and two requests in one write, as the spec allows.
  const cn = newNonce();
  const r = await raw(d.port, [
    hello(cn),
    (got) => `${proof("client", address, cn, answer(got)[1]!)}\nGET /one HTTP/1.1\r\nhost: localhost\r\n\r\nGET /two HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n`,
  ]);
  assert.match(r.got, /ok \/one[\s\S]*ok \/two/);
  assert.deepEqual(d.requests, ["GET /a 0", "POST /b 3000000", "GET /one 0", "GET /two 0"]);
  d.close();
});

test("the lines arrive in pieces: still one proof, and the bytes after it are not lost", async () => {
  const address = { pipe: PIPE_A, key: newKey() };
  const d = await guarded(address);
  const sock = net.connect(d.port, "127.0.0.1").setNoDelay();
  let got = "";
  sock.on("data", (c) => (got += c));
  const closed = new Promise((r) => sock.on("close", r));
  const drip = async (text: string) => {
    for (const part of text.match(/[\s\S]{1,17}/g)!) {
      sock.write(part);
      await sleep(2);
    }
  };
  const cn = newNonce();
  await drip(hello(cn));
  while (!got.endsWith("\n")) await sleep(5);
  await drip(`${proof("client", address, cn, answer(got)[1]!)}\nGET /drip HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n`);
  await closed;
  assert.match(got, /ok \/drip/);
  d.close();
});

test("without the key: closed without a word, nothing read as HTTP", async () => {
  const address = { pipe: PIPE_A, key: newKey() };
  const d = await guarded(address, { timeoutMs: 400 });
  for (const [what, first] of Object.entries({
    "plain HTTP": "GET /api/state HTTP/1.1\r\nhost: localhost\r\n\r\n",
    "a carriage return": `HAMEAU/1 ${newNonce()}\r\n`,
    "another version": `HAMEAU/2 ${newNonce()}\n`,
    "a short nonce": "HAMEAU/1 abc\n",
    "an endless line": "x".repeat(200),
    "a long line": `${"x".repeat(129)}\n`,
  })) {
    const r = await raw(d.port, [first]);
    assert.deepEqual(r, { got: "", closed: true }, what);
  }
  const cn = newNonce();
  const other = { ...address, key: newKey() };
  for (const [what, line] of Object.entries({
    "a proof made with another key": (got: string) => proof("client", other, cn, answer(got)[1]!),
    "the daemon's own proof sent back": (got: string) => answer(got)[2]!,
    "a proof for another pipe": (got: string) => proof("client", { ...address, pipe: PIPE_B }, cn, answer(got)[1]!),
    "an empty line": () => "",
  })) {
    const r = await raw(d.port, [hello(cn), (got) => `${line(got)}\nGET /api/state HTTP/1.1\r\nhost: localhost\r\n\r\n`]);
    assert.ok(r.closed && answer(r.got), `${what}: closed after the daemon's line only`);
  }
  const t0 = Date.now();
  const silent = await raw(d.port, [hello(cn)]);
  assert.ok(silent.closed && Date.now() - t0 < 1400, "a client that stops half way is closed after the delay");
  assert.deepEqual(d.requests, []);
  d.close();
});

test("REPLAY: what a proved connection sent is worth nothing on another one", async () => {
  const address = { pipe: PIPE_A, key: newKey() };
  const d = await guarded(address);
  const cn = newNonce();
  let recorded = "";
  const request = "\nGET /secret HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n";
  const first = await raw(d.port, [hello(cn), (got) => (recorded = proof("client", address, cn, answer(got)[1]!)) + request]);
  assert.match(first.got, /ok \/secret/);
  const again = await raw(d.port, [hello(cn), () => recorded + request]);
  assert.ok(again.closed && answer(again.got), "only the daemon's line, then closed");
  assert.deepEqual(d.requests, ["GET /secret 0"]);

  // The other way round: an impostor plays the daemon's recorded line to a client.
  const played = await impostor((sock) => sock.write(/^HAMEAU.*\n/.exec(first.got)![0]));
  const r = await prove(played.port, address);
  assert.ok(r.error);
  assert.match(played.got(), /^HAMEAU\/1 \S{43}\n$/, "it received a nonce, nothing else");
  played.server.close();
  d.close();
});

test("RELAY: an impostor on the old name passes the lines on to the real daemon: refused by the client", async () => {
  const key = newKey();
  const d = await guarded({ pipe: PIPE_B, key });
  let up: net.Socket | null = null;
  const relay = await impostor((sock, got) => {
    if (up) return;
    up = net.connect(d.port, "127.0.0.1");
    up.on("error", () => {});
    up.write(got);
    up.on("data", (c) => sock.write(c));
  });
  // The client was told A, the daemon signs B.
  const r = await prove(relay.port, { pipe: PIPE_A, key });
  assert.ok(r.error);
  await sleep(50);
  assert.match(relay.got(), /^HAMEAU\/1 \S{43}\n$/, "no client proof, no request");
  assert.deepEqual(d.requests, []);
  up!.destroy();
  relay.server.close();
  d.close();
});

test("IMPOSTOR: silent, dripping or talkative, the client gives up in time and has only sent a nonce", async () => {
  const address = { pipe: PIPE_A, key: newKey() };
  const drips: NodeJS.Timeout[] = [];
  const replies: Record<string, ((sock: net.Socket, line: string) => void) | undefined> = {
    silent: undefined,
    dripping: (sock) => void drips.push(setInterval(() => sock.write("H"), 60)),
    garbage: (sock) => sock.write("HTTP/1.1 200 OK\r\n\r\n"),
    "a proof it made up": (sock) => sock.write(`HAMEAU/1 ${newNonce()} ${newNonce()}\n`),
    "the right proof with more behind": (sock, line) => {
      const cn = line.slice(9, 52);
      const sn = newNonce();
      sock.write(`HAMEAU/1 ${sn} ${proof("server", address, cn, sn)}\nmore`);
    },
    "hanging up": (sock) => sock.destroy(),
  };
  for (const [what, reply] of Object.entries(replies)) {
    const i = await impostor(reply);
    const r = await prove(i.port, address, 300);
    assert.ok(r.error, what);
    assert.ok(r.ms < 900, `${what}: ${r.ms} ms`);
    await sleep(20);
    assert.match(i.got(), /^HAMEAU\/1 \S{43}\n$/, what);
    i.server.close();
  }
  drips.forEach(clearInterval);
});

test("64 connections without a proof at most; the next are closed at once, proved ones don't count", async () => {
  const address = { pipe: PIPE_A, key: newKey() };
  const d = await guarded(address, { pendingMax: 2, timeoutMs: 400 });
  const kept = await prove(d.port, address);
  assert.equal(kept.error, null);
  const waiting = [raw(d.port, []), raw(d.port, [])];
  await sleep(100);
  const t0 = Date.now();
  assert.deepEqual(await raw(d.port, [hello(newNonce())]), { got: "", closed: true });
  assert.ok(Date.now() - t0 < 250);
  await Promise.all(waiting);
  assert.equal(await viaProof(d.port, address, { path: "/after" }), "ok /after", "the places are free again");
  kept.sock!.destroy();
  d.close();
});

test("the transport given to http.request: the socket's path, or a proved connection under Windows", () => {
  assert.deepEqual(daemonTransport("/x/hameau.sock", {}, "linux"), { socketPath: "/x/hameau.sock" });
  assert.deepEqual(daemonTransport("/x/hameau.sock", {}, "darwin"), { socketPath: "/x/hameau.sock" });
  assert.deepEqual(Object.keys(daemonTransport("C:\\x\\hameau.sock", {}, "win32")), ["createConnection"]);
  assert.ok(pidAlive(process.pid));
  assert.ok(!pidAlive(2 ** 30));
});

// ---------------------------------------------------------------------------
// A real pipe
// ---------------------------------------------------------------------------

let n = 0;
const freshFile = () => path.join(process.env.HAMEAU_HOME!, "..", `d${++n}`, "hameau.sock");
const daemon = () => http.createServer((req, res) => res.end(`ok ${req.url}`));
const get = (file: string, pathname = "/x", options = {}) =>
  new Promise<string>((resolve, reject) => {
    const req = http.request({ ...daemonTransport(file, options), path: pathname }, (res) => {
      let text = "";
      res.on("data", (c) => (text += c));
      res.on("end", () => resolve(text));
    });
    req.on("error", reject);
    req.end();
  });
/** Another process that listens on this pipe and prints what it receives, in hexadecimal. */
async function holder(pipe: string) {
  const child = spawn(process.execPath, ["-e", `require("net").createServer((s)=>{s.on("error",()=>{});s.on("data",(d)=>console.log(d.toString("hex")))}).listen(${JSON.stringify(pipe)},()=>console.log("up"))`], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  let out = "";
  child.stdout!.on("data", (c) => (out += c));
  while (!out.includes("up")) await sleep(20);
  return { child, got: () => Buffer.from(out.replace(/^up\s*/, "").replace(/\s/g, ""), "hex").toString("latin1") };
}

test("a real pipe: the address file, requests, a second instance refused, a clean stop", windowsOnly, async () => {
  const file = freshFile();
  const server = daemon();
  const d = await listenPipe(server, file);
  const written = readAddress(file)!;
  assert.deepEqual(written, d.address);
  assert.equal(written.pid, process.pid);
  assert.equal(await get(file, "/hook", { checkPid: true }), "ok /hook");
  assert.equal(await daemonAnswers(file), true);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["hameau.sock"], "no temporary file left");

  await assert.rejects(listenPipe(daemon(), file), /une autre instance de Hameau répond déjà/);
  assert.deepEqual(readAddress(file), written, "the second one touched nothing");
  await assert.rejects(listenPipe(daemon(), "\\\\.\\pipe\\hameau"), /HAMEAU_SOCKET est l'adresse d'un pipe/);

  d.remove();
  assert.ok(!fs.existsSync(file));
  await assert.rejects(get(file), /le démon ne répond pas/);
  server.close();
});

test("a pipe already held by another process: another name is drawn, five times at most", windowsOnly, async () => {
  const address = (pipe: string): Address => ({ v: 1, pipe, key: newKey(), pid: process.pid });
  const name = () => `\\\\.\\pipe\\hameau-${crypto.randomBytes(16).toString("hex")}`;
  const taken = name();
  const other = await holder(taken);
  const free = name();
  const names = [taken, taken, free];
  const file = freshFile();
  const server = daemon();
  const d = await listenPipe(server, file, { draw: () => address(names.shift()!) });
  assert.equal(d.address.pipe, free);
  assert.equal(await get(file), "ok /x");
  d.remove();
  server.close();

  let tries = 0;
  const again = freshFile();
  await assert.rejects(
    listenPipe(daemon(), again, { draw: () => (tries++, address(taken)) }),
    /tous déjà pris/,
  );
  assert.equal(tries, 5);
  assert.ok(!fs.existsSync(again), "no address for a pipe that isn't ours");
  assert.equal(other.got(), "");
  other.child.kill();
});

test("IMPOSTOR on the name a crashed daemon left: gets a nonce; the next start draws a new name", windowsOnly, async () => {
  const file = freshFile();
  const first = daemon();
  const crashed = await listenPipe(first, file);
  const left = fs.readFileSync(file, "utf8");
  crashed.remove();
  await new Promise((r) => first.close(r));
  const other = await holder(crashed.address.pipe);
  fs.writeFileSync(file, left); // the file a killed daemon leaves
  const t0 = Date.now();
  await assert.rejects(get(file), /le démon ne répond pas/);
  assert.ok(Date.now() - t0 < 1500);
  assert.match(other.got(), /^HAMEAU\/1 \S{43}\n$/);

  const server = daemon();
  const d = await listenPipe(server, file);
  assert.notEqual(d.address.pipe, crashed.address.pipe);
  assert.notEqual(d.address.key, crashed.address.key);
  assert.equal(await get(file), "ok /x");
  other.child.kill();
  d.remove();
  server.close();
});

test("the hook's check: nothing is opened when the process that wrote the address is gone", windowsOnly, async () => {
  const pipe = `\\\\.\\pipe\\hameau-${crypto.randomBytes(16).toString("hex")}`;
  const other = await holder(pipe);
  const file = path.join(tmp, "dead");
  fs.writeFileSync(file, JSON.stringify({ v: 1, pipe, key: newKey(), pid: 2 ** 30 }));
  const error = await new Promise((r) => connectDaemon(file, { checkPid: true }, (e) => r(e)));
  assert.ok(error);
  assert.equal(other.got(), "");
  other.child.kill();
});

test("the address file deleted or damaged is written again; another instance that proves itself wins", windowsOnly, async () => {
  const until = async (what: string, check: () => boolean) => {
    for (let i = 0; i < 100 && !check(); i++) await sleep(50);
    assert.ok(check(), what);
  };
  const file = freshFile();
  let replaced = 0;
  const [s1, s2] = [daemon(), daemon()];
  const a = await listenPipe(s1, file, { checkMs: 50, onReplaced: () => replaced++ });
  fs.rmSync(file);
  await until("written again after a deletion", () => readAddress(file)?.pipe === a.address.pipe);
  fs.writeFileSync(file, "{}");
  await until("written again when damaged", () => readAddress(file)?.pipe === a.address.pipe);
  // A name nobody proves: ours again.
  fs.writeFileSync(file, JSON.stringify({ ...a.address, pipe: PIPE_A }));
  await until("written again over a name nobody proves", () => readAddress(file)?.pipe === a.address.pipe);
  assert.equal(replaced, 0);
  // Started at the same moment: another daemon wrote its own address last.
  const elsewhere = freshFile();
  const b = await listenPipe(s2, elsewhere);
  fs.copyFileSync(elsewhere, file);
  await until("the first one is told to leave", () => replaced === 1);
  a.remove();
  assert.equal(readAddress(file)?.pipe, b.address.pipe, "the winner's address stays");
  b.remove();
  s1.close();
  s2.close();
});
