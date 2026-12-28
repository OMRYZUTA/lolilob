// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { connect } from "node:net";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { WebSocket } from "ws";
import { createApp, type App, type AppOptions } from "../server/app.ts";
import { NAME_MAX, PLAYER_RADIUS, PLAYER_SPEED, ROOM } from "../shared/layout.ts";
import type { PlayerState, ServerMessage } from "../shared/protocol.ts";

// The per-room cap the README promises, written out rather than read from the constant the server enforces,
// so a changed server cap fails these tests.
const DOCUMENTED_CAP = 32;
const HOLD_MS = 400;
const JOIN_DEADLINE_MS = 800;

let dir: string;

interface Running {
  app: App;
  base: string;
  wsUrl: string;
}

async function start(opts: Partial<AppOptions> = {}): Promise<Running> {
  const app = createApp({ staticDir: dir, holdMs: HOLD_MS, joinDeadlineMs: JOIN_DEADLINE_MS, ...opts });
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const { port } = app.server.address() as AddressInfo;
  const running = { app, base: `http://127.0.0.1:${port}`, wsUrl: `ws://127.0.0.1:${port}/ws` };
  // Closed in after() so a failing test cannot leave a server holding the process open.
  started.push(running);
  return running;
}

let main: Running;
const started: Running[] = [];

before(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "lobby-static-"));
  writeFileSync(path.join(dir, "index.html"), "<h1>lobby</h1>");
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "assets", "a.js"), "1");
  writeFileSync(path.join(dir, "..", "lobby-secret.txt"), "secret");
  main = await start();
});
after(async () => {
  for (const r of started) await r.app.close();
});

class Peer {
  ws: WebSocket;
  last: PlayerState[] = [];
  id = -1;
  token = "";
  closed = false;
  fullSeen = false;
  replacedSeen = false;
  constructor(url: string, headers?: Record<string, string>) {
    this.ws = new WebSocket(url, { headers });
    this.ws.on("message", (d) => {
      const m = JSON.parse(String(d)) as ServerMessage;
      if (m.t === "welcome") {
        this.id = m.id;
        this.token = m.token;
        this.last = m.players;
      } else if (m.t === "state") this.last = m.players;
      else if (m.t === "full") this.fullSeen = true;
      else if (m.t === "replaced") this.replacedSeen = true;
    });
    this.ws.on("close", () => (this.closed = true));
    this.ws.on("error", () => (this.closed = true));
  }
  open() {
    return new Promise<void>((res, rej) => {
      if (this.ws.readyState === WebSocket.OPEN) return res();
      this.ws.once("open", () => res());
      this.ws.once("error", rej);
    });
  }
  send(o: unknown) {
    this.ws.send(typeof o === "string" ? o : JSON.stringify(o));
  }
  async joined(name = "P", hue = 10, resume?: string) {
    await this.open();
    this.send({ t: "join", name, hue, resume });
    await until(() => this.id > 0);
  }
  me() {
    return this.last.find((p) => p.id === this.id);
  }
}

const peer = (r: Running, headers?: Record<string, string>) => new Peer(r.wsUrl, headers);
const roomPeer = (r: Running, room: string) => new Peer(`${r.wsUrl}?room=${encodeURIComponent(room)}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until(f: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out");
    await sleep(20);
  }
}

describe("http", () => {
  it("serves the page with no login, a health endpoint and a no-index header", async () => {
    const page = await fetch(main.base + "/");
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "<h1>lobby</h1>");
    assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.match(page.headers.get("x-robots-tag") ?? "", /noindex/);
    const health = await (await fetch(main.base + "/healthz")).json();
    assert.equal(health.ok, true);
  });

  it("refuses paths that climb out of the static folder", async () => {
    assert.equal((await fetch(main.base + "/..%2Flobby-secret.txt")).status, 404);
    const raw = await new Promise<string>((resolve) => {
      const s = connect(Number(new URL(main.base).port), "127.0.0.1", () => s.write("GET /../lobby-secret.txt HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"));
      let out = "";
      s.on("data", (d) => (out += d));
      s.on("close", () => resolve(out));
    });
    assert.doesNotMatch(raw, /secret/);
  });

  it("rejects methods other than GET and HEAD", async () => {
    assert.equal((await fetch(main.base + "/", { method: "POST", body: "x" })).status, 405);
  });
});

describe("websocket lobby", () => {
  it("isolates players and state by shareable room link", async () => {
    const first = roomPeer(main, "first-room");
    const second = roomPeer(main, "first-room");
    const separate = roomPeer(main, "second-room");
    await first.joined("First");
    await second.joined("Second");
    await separate.joined("Separate");
    await until(() => first.last.some((p) => p.name === "Second") && second.last.some((p) => p.name === "First") && separate.last.some((p) => p.name === "Separate"));
    assert.deepEqual(first.last.map((p) => p.name).sort(), ["First", "Second"]);
    assert.deepEqual(separate.last.map((p) => p.name), ["Separate"]);
  });

  it("enforces the 32-player cap independently in each room", async () => {
    const seated: Peer[] = [];
    for (let i = 0; i < DOCUMENTED_CAP; i++) {
      const player = roomPeer(main, "capacity-room");
      await player.joined(`P${i}`);
      seated.push(player);
    }
    const overflow = roomPeer(main, "capacity-room");
    await overflow.open();
    overflow.send({ t: "join", name: "Overflow" });
    await until(() => overflow.fullSeen || overflow.id > 0);
    assert.equal(overflow.fullSeen, true, "the 33rd player is turned away");
    const otherRoom = roomPeer(main, "available-room");
    await otherRoom.open();
    otherRoom.send({ t: "join", name: "Available" });
    await until(() => otherRoom.fullSeen || otherRoom.id > 0);
    assert.equal(otherRoom.fullSeen, false, "the other room has its own player slots");
    assert.equal(otherRoom.me()?.name, "Available");
    for (const player of seated) player.ws.close();
  });

  it("cleans names and stores a colour for a normal join", async () => {
    const p = peer(main);
    await p.joined("  Dana\u202e   Cohen \n", 450);
    assert.equal(p.me()?.name, "Dana Cohen");
    assert.equal(p.me()?.hue, 90);
  });

  it("caps long and non-string names", async () => {
    const long = peer(main);
    await long.joined("x".repeat(500));
    assert.equal(long.me()?.name.length, NAME_MAX);
    const odd = peer(main);
    await odd.open();
    odd.send({ t: "join", name: { a: 1 }, hue: "red" });
    await until(() => odd.id > 0);
    assert.match(odd.me()?.name ?? "", /^Guest \d+$/);
  });

  it("ignores NaN, strings, Infinity and malformed json without dropping anyone", async () => {
    const a = peer(main);
    const b = peer(main);
    await a.joined("A");
    await b.joined("B");
    const bBefore = { ...b.me()! };
    const aBefore = { ...a.me()! };
    for (const bad of ['{"t":"move","x":"1","z":2,"ry":0}', '{"t":"move","x":null,"z":0,"ry":0}', "not json", "[]", "null", '{"t":"nope"}', '{"t":"move","z":1}']) a.send(bad);
    // JSON.stringify would turn Infinity into null, so the number must go out as raw text.
    a.send('{"t":"move","x":1e999,"z":0,"ry":0}');
    await sleep(250);
    assert.equal(a.closed, false);
    const bAfter = b.last.find((p) => p.id === b.id)!;
    assert.deepEqual({ x: bAfter.x, z: bAfter.z }, { x: bBefore.x, z: bBefore.z });
    // Every message above is invalid, so the sender must not have moved at all.
    assert.deepEqual({ x: a.me()!.x, z: a.me()!.z }, { x: aBefore.x, z: aBefore.z });
  });

  it("closes connections that send oversize frames and keeps serving others", async () => {
    const evil = peer(main);
    await evil.joined("evil");
    evil.send("x".repeat(5000));
    await until(() => evil.closed);
    assert.equal((await fetch(main.base + "/healthz")).status, 200);
  });

  it("survives a message flood and keeps the other player's view live", async () => {
    const flood = peer(main);
    const calm = peer(main);
    await flood.joined("flood");
    await calm.joined("calm");
    for (let i = 0; i < 5000; i++) flood.send({ t: "move", x: i % 2, z: 0, ry: 0 });
    await until(() => flood.closed, 5000);
    await until(() => calm.last.every((p) => p.name !== "flood"));
    assert.equal(calm.closed, false);
  });

  it("rejects cross-site websocket origins", async () => {
    const p = peer(main, { Origin: "https://evil.example" });
    await until(() => p.closed);
    assert.equal(p.id, -1);
  });

  it("drops a connection that never joins, even if it keeps sending junk", async () => {
    const r = await start();
    const idle = peer(r);
    await idle.open();
    const junk = peer(r);
    await junk.open();
    const timer = setInterval(() => junk.closed || junk.send(Math.random() < 0.5 ? "{}" : "junk"), 100);
    try {
      await until(() => idle.closed && junk.closed, 3000);
    } finally {
      clearInterval(timer);
    }
  });

  it("turns away players past the cap with a full notice, and frees seats once a held place expires", async () => {
    const r = await start();
    const seated: Peer[] = [];
    for (let i = 0; i < DOCUMENTED_CAP; i++) {
      const p = peer(r);
      await p.joined("s" + i);
      seated.push(p);
    }
    const extra = peer(r);
    await extra.open();
    extra.send({ t: "join", name: "extra" });
    await until(() => extra.fullSeen && extra.closed);
    seated[0].ws.close();
    await sleep(HOLD_MS + 300);
    const again = peer(r);
    await again.joined("late");
    assert.ok(again.id > 0);
  });
});

describe("resume", () => {
  // Review finding resume-refused-when-full: a held seat must be reclaimable even when every seat is taken.
  it("lets a player take their own seat back in a full lobby before the old socket is noticed dead", async () => {
    const r = await start();
    const seated: Peer[] = [];
    for (let i = 0; i < DOCUMENTED_CAP; i++) {
      const p = peer(r);
      await p.joined("s" + i);
      seated.push(p);
    }
    const back = peer(r);
    await back.open();
    back.send({ t: "join", name: "s0", resume: seated[0].token });
    await until(() => back.id === seated[0].id);
    assert.equal(back.fullSeen, false);
    assert.equal(seated[0].replacedSeen, true);
  });

  // Review finding tab-takeover-flapping: the replaced tab is told to stop, so two tabs never trade one seat.
  it("tells the replaced connection to stay out and closes it with a distinct code", async () => {
    const r = await start();
    const first = peer(r);
    await first.joined("Dana");
    let code = 0;
    first.ws.on("close", (c) => (code = c));
    const second = peer(r);
    await second.open();
    second.send({ t: "join", name: "Dana", resume: first.token });
    await until(() => first.closed);
    assert.equal(first.replacedSeen, true);
    assert.equal(code, 4001);
    assert.equal(second.id, first.id);
  });
});

describe("movement", () => {
  it("clamps teleports to the room and to walking speed", async () => {
    const r = await start();
    const p = peer(r);
    await p.joined();
    const start0 = p.me()!;
    await sleep(300);
    p.send({ t: "move", x: 1e9, z: -1e9, ry: 0 });
    await sleep(250);
    const after = p.me()!;
    assert.ok(Math.hypot(after.x - start0.x, after.z - start0.z) <= PLAYER_SPEED * 1.2 * 0.7);
    assert.ok(Math.abs(after.x) <= ROOM.halfW && Math.abs(after.z) <= ROOM.halfD);
  });

  it("makes up walking when messages arrive bunched after a hiccup", async () => {
    const r = await start();
    const p = peer(r);
    await p.joined();
    const z0 = p.me()!.z;
    await sleep(1000);
    // A phone that stalled for a second delivers its last five positions together.
    for (let i = 1; i <= 5; i++) p.send({ t: "move", x: p.me()!.x, z: z0 - 0.9 * i, ry: 0 });
    await sleep(250);
    assert.ok(Math.abs(p.me()!.z - (z0 - 4.5)) < 0.05, `got ${z0 - p.me()!.z} m`);
  });

  it("stops one player walking through another", async () => {
    const r = await start();
    const a = peer(r);
    const b = peer(r);
    await a.joined("A");
    await b.joined("B");
    await sleep(700);
    const target = b.last.find((p) => p.id === a.id)!;
    b.send({ t: "move", x: target.x, z: target.z, ry: 0 });
    await sleep(250);
    const bAfter = b.me()!;
    assert.ok(Math.hypot(bAfter.x - target.x, bAfter.z - target.z) >= PLAYER_RADIUS * 2 - 0.02);
  });
});

describe("waving", () => {
  it("is shown to everyone once, and a second wave inside the cooldown is ignored", async () => {
    const r = await start();
    const a = peer(r);
    const b = peer(r);
    await a.joined("A");
    await b.joined("B");
    a.send({ t: "wave" });
    await until(() => (b.last.find((p) => p.id === a.id)?.wave ?? 0) === 1);
    a.send({ t: "wave" });
    await sleep(200);
    assert.equal(b.last.find((p) => p.id === a.id)?.wave, 1);
  });
});

describe("jumping", () => {
  // The cooldown keeps a held button from queuing jumps faster than the animation.
  it("is shown to everyone once, and a second jump inside the cooldown is ignored", async () => {
    const r = await start();
    const a = peer(r);
    const b = peer(r);
    await a.joined("A");
    await b.joined("B");
    a.send({ t: "jump" });
    await until(() => (b.last.find((p) => p.id === a.id)?.jump ?? 0) === 1);
    a.send({ t: "jump" });
    await sleep(200);
    assert.equal(b.last.find((p) => p.id === a.id)?.jump, 1);
    await sleep(800);
    a.send({ t: "jump" });
    await until(() => (b.last.find((p) => p.id === a.id)?.jump ?? 0) === 2);
  });
});

describe("reconnecting", () => {
  it("returns a dropped player to the same id and place within the hold time", async () => {
    const r = await start();
    const watcher = peer(r);
    await watcher.joined("W");
    const a = peer(r);
    await a.joined("Amit", 200);
    await sleep(500);
    a.send({ t: "move", x: a.me()!.x + 1.5, z: a.me()!.z - 1.5, ry: 1 });
    await sleep(200);
    const placed = { ...a.me()! };
    a.ws.close();
    await until(() => !watcher.last.some((p) => p.id === placed.id));
    const back = peer(r);
    await back.joined("ignored", 5, a.token);
    assert.equal(back.id, placed.id);
    assert.equal(back.me()?.name, "Amit");
    assert.deepEqual({ x: back.me()!.x, z: back.me()!.z }, { x: placed.x, z: placed.z });
    await until(() => watcher.last.some((p) => p.id === placed.id));
  });

  it("gives a new player after the hold has run out", async () => {
    const r = await start();
    const a = peer(r);
    await a.joined("Amit");
    const oldId = a.id;
    a.ws.close();
    await sleep(HOLD_MS + 300);
    const back = peer(r);
    await back.joined("Amit", 10, a.token);
    assert.notEqual(back.id, oldId);
  });

  it("lets a returning connection take over while its old socket has not yet been noticed dead", async () => {
    const r = await start();
    const old = peer(r);
    await old.joined("Amit");
    const fresh = peer(r);
    await fresh.joined("Amit", 10, old.token);
    assert.equal(fresh.id, old.id);
    await until(() => old.closed);
    await sleep(150);
    assert.equal(fresh.last.filter((p) => p.id === fresh.id).length, 1);
    assert.equal(r.app.lobby.visible, 1);
  });

  it("does not let a guessed token take someone else's place", async () => {
    const r = await start();
    const a = peer(r);
    await a.joined("Amit");
    const thief = peer(r);
    await thief.joined("Thief", 10, "not-the-token");
    assert.notEqual(thief.id, a.id);
    assert.equal(a.closed, false);
  });
});
