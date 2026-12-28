// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Arena } from "../server/arena.ts";
import { GATE, GATE_EXIT } from "../shared/layout.ts";
import { Lobby } from "../server/lobby.ts";
import { PITS, T, homeOf, type ArenaSnapshot, type Team } from "../shared/arena.ts";
import type { PlayerState, ServerMessage } from "../shared/protocol.ts";

const player = (id: number): PlayerState => ({ id, name: `P${id}`, hue: 10, hair: 0, x: 0, z: 0, ry: 0, wave: 0, jump: 0, dance: 0, danceMove: 0, roof: false });

interface Rig {
  arena: Arena;
  now: number;
  last: Map<number, ArenaSnapshot>;
  events: { k: string; [key: string]: unknown }[];
  run(ms: number): void;
  place(id: number, x: number, z: number, ry?: number): void;
  /** Hands a player what one crate gives, as if they had just picked it up. */
  arm(id: number): void;
  me(id: number): ArenaSnapshot["players"][number];
  say(id: number, msg: Record<string, unknown>): void;
}

/** An arena with n players already in the "play" phase. */
function rig(n: number): Rig {
  const arena = new Arena(false);
  const r: Rig = {
    arena,
    now: 10_000,
    last: new Map(),
    events: [],
    run(ms) {
      for (let t = 0; t < ms; t += 33) {
        r.now += 33;
        arena.step(r.now);
      }
    },
    place(id, x, z, ry) {
      const m = (arena as unknown as { members: Map<number, { p: { x: number; z: number; ry: number } }> }).members.get(id)!;
      m.p.x = x;
      m.p.z = z;
      if (ry !== undefined) m.p.ry = ry;
    },
    arm(id) {
      const m = (arena as unknown as { members: Map<number, { p: { nets: number; bananas: number } }> }).members.get(id)!;
      m.p.nets = T.net.max;
      m.p.bananas = T.banana.max;
    },
    me: (id) => arena.view().players.find((p) => p.id === id)!,
    say: (id, msg) => arena.handle(id, msg, r.now),
  };
  for (let i = 1; i <= n; i++) {
    arena.add(
      player(i),
      (d) => {
        const m = JSON.parse(d) as { t: string; k?: string };
        if (m.t === "arena") r.last.set(i, m as unknown as ArenaSnapshot);
        else if (m.t === "ev" && i === 1) r.events.push(m as { k: string });
      },
      r.now,
    );
  }
  r.run(100);
  r.run(T.countdownSeconds * 1000 + 100);
  assert.equal(arena.view().phase, "play");
  return r;
}

const teamOf = (r: Rig, id: number): Team => r.me(id).team;

describe("arena teams and rounds", () => {
  it("balances teams, caps at 8 v 8 and refuses the 17th player", () => {
    const arena = new Arena(false);
    const teams = Array.from({ length: 16 }, (_, i) => arena.add(player(i + 1), () => {}, 0));
    assert.equal(teams.filter((t) => t === "blue").length, 8);
    assert.equal(teams.filter((t) => t === "orange").length, 8);
    assert.equal(arena.add(player(17), () => {}, 0), null);
  });

  it("waits for two players, counts down 3 s, then plays", () => {
    const arena = new Arena(false);
    arena.add(player(1), () => {}, 1000);
    arena.step(1033);
    assert.equal(arena.view().phase, "waiting");
    arena.add(player(2), () => {}, 1066);
    arena.step(1100);
    assert.equal(arena.view().phase, "countdown");
    arena.step(1100 + 3000 + 50);
    assert.equal(arena.view().phase, "play");
  });

  it("starts blue on the Lisbon (west) side and orange on the Tel Aviv (east) side", () => {
    const r = rig(2);
    const blue = r.arena.view().players.find((p) => p.team === "blue")!;
    const orange = r.arena.view().players.find((p) => p.team === "orange")!;
    assert.ok(blue.x < 0 && orange.x > 0);
  });
});

describe("nets", () => {
  it("hold their target for 2 s and also catch a teammate", () => {
    const r = rig(4);
    const a = 1;
    const mate = [2, 3, 4].find((i) => teamOf(r, i) === teamOf(r, a))!;
    // Ang 0 throws toward +z; x = -8 is clear of the pillars.
    r.place(a, -8, -8);
    r.place(mate, -8, -3);
    r.arm(a);
    r.say(a, { t: "net", ang: 0 });
    r.run(900);
    assert.equal(r.me(mate).st, 1, "a teammate is netted");
    r.run(1100);
    assert.equal(r.me(mate).st, 1, "still held 1.8 s after the hit");
    r.run(400);
    assert.equal(r.me(mate).st, 0, "released after 2 s");
  });

  it("release after 1 s when the target wriggles", () => {
    const r = rig(2);
    const [a, b] = [1, 2];
    r.place(a, -8, -8);
    r.place(b, -8, -3);
    r.arm(a);
    r.say(a, { t: "net", ang: 0 });
    r.run(600);
    assert.equal(r.me(b).st, 1);
    for (let i = 0; i < T.net.struggleTaps; i++) r.say(b, { t: "struggle" });
    r.run(T.net.fastHoldMs + 100);
    assert.equal(r.me(b).st, 0);
  });

  it("send a player caught on the other team's half back home", () => {
    const r = rig(2);
    const [a, b] = [1, 2];
    const bTeam = teamOf(r, b);
    const enemySide = bTeam === "blue" ? 4 : -4;
    r.place(b, enemySide, 0);
    r.place(a, enemySide, 6);
    r.arm(a);
    r.say(a, { t: "net", ang: Math.PI });
    r.run(2600);
    const nb = r.me(b);
    assert.equal(nb.st, 0);
    assert.ok(Math.hypot(nb.x - homeOf(bTeam).x, nb.z) < T.home.radius, "back inside own home ring");
  });

  it("cannot be thrown by a flag carrier", () => {
    const r = rig(2);
    const enemy = teamOf(r, 1) === "blue" ? "orange" : "blue";
    const f = homeOf(enemy);
    r.place(2, 8, -9);
    r.place(1, f.x, f.z);
    r.run(100);
    assert.equal(r.me(1).flag, true);
    r.arm(1);
    r.say(1, { t: "net", ang: 0 });
    assert.equal(r.me(1).nets, T.net.max, "net stays unthrown");
  });
});

describe("crates", () => {
  it("are the only source of nets and bananas: everyone starts empty, a crate gives one of each, then is empty for 15 s", () => {
    const r = rig(2);
    assert.deepEqual([r.me(1).nets, r.me(1).bananas], [0, 0]);
    r.place(2, 8, -9);
    r.say(1, { t: "net", ang: 0 });
    r.say(1, { t: "banana", ang: 0, dist: 6 });
    r.run(100);
    assert.equal(r.last.get(1)!.nets.length + r.last.get(1)!.lobs.length, 0, "nothing to throw with empty hands");
    r.place(1, -9, 8);
    r.run(100);
    assert.deepEqual([r.me(1).nets, r.me(1).bananas], [1, 1]);
    // Throwing both and walking back on the same crate gives nothing until it refills.
    r.say(1, { t: "net", ang: Math.PI });
    r.run(T.banana.throwCooldownMs + 50);
    r.say(1, { t: "banana", ang: Math.PI, dist: 6 });
    r.place(1, -9, 8);
    r.run(T.crates.cooldownMs - 2000);
    assert.deepEqual([r.me(1).nets, r.me(1).bananas], [0, 0]);
    r.run(2200);
    assert.deepEqual([r.me(1).nets, r.me(1).bananas], [1, 1]);
  });
});

describe("jumping", () => {
  it("sails over a net, a landing banana and a peel", () => {
    const r = rig(2);
    r.place(1, -8, -8);
    r.place(2, -8, -3);
    r.arm(1);
    r.say(1, { t: "net", ang: 0 });
    r.run(100);
    r.say(2, { t: "jump" });
    r.run(T.player.jumpMs - 150);
    assert.equal(r.me(2).st, 0, "the net flew under the jumper");
    assert.ok(r.events.some((e) => e.k === "dodge" && e.target === 2));
    // A banana aimed at their feet lands while they are in the air.
    r.run(T.player.jumpCooldownMs);
    r.arm(1);
    r.say(1, { t: "banana", ang: 0, dist: 5 });
    r.run(Math.max(300, (5 / T.banana.speed) * 1000) - 300);
    r.say(2, { t: "jump" });
    r.run(400);
    assert.equal(r.me(2).st, 0, "the banana missed the jumper");
    assert.equal(r.last.get(1)!.peels.length, 0, "a dodged banana bounces away");
    // A jump carries a player over a peel lying in their path.
    r.run(T.player.jumpCooldownMs);
    r.arm(1);
    r.say(1, { t: "banana", ang: 0, dist: 9 });
    r.run(1500);
    const peel = r.last.get(1)!.peels[0];
    assert.ok(peel, "a missed banana leaves a peel");
    r.place(2, peel.x, peel.z - 1.6);
    r.say(2, { t: "jump" });
    r.say(2, { t: "move", x: peel.x, z: peel.z + 1.6, ry: 0 });
    r.run(T.player.jumpMs + 100);
    assert.equal(r.me(2).st, 0, "no slip while airborne");
  });

  it("is limited to one hop per second", () => {
    const r = rig(2);
    r.say(1, { t: "jump" });
    r.say(1, { t: "jump" });
    assert.equal(r.me(1).jumps, 1);
    r.run(T.player.jumpCooldownMs + 50);
    r.say(1, { t: "jump" });
    assert.equal(r.me(1).jumps, 2);
  });
});

describe("pits", () => {
  it("swallow a carrier who walks in: the flag goes home and they climb out at their own flag", () => {
    const r = rig(2);
    const mine = teamOf(r, 1);
    const enemy = mine === "blue" ? "orange" : "blue";
    const f = homeOf(enemy);
    r.place(2, 8, -9);
    r.place(1, f.x, f.z);
    r.run(100);
    assert.equal(r.me(1).flag, true);
    const pit = PITS.find((q) => Math.sign(q.x) === Math.sign(f.x))!;
    r.place(1, pit.x + Math.sign(f.x) * 2, pit.z);
    r.run(50);
    r.say(1, { t: "move", x: pit.x, z: pit.z, ry: 0 });
    r.run(50);
    assert.equal(r.me(1).st, 3, "fell in");
    assert.equal(r.me(1).flag, false);
    const back = r.last.get(1)!.flags.find((x) => x.team === enemy)!;
    assert.deepEqual([back.away, back.x, back.z], [false, f.x, f.z], "the flag is home at once");
    r.run(T.pits.fallMs + 100);
    const out = r.me(1);
    assert.equal(out.st, 0);
    assert.ok(Math.hypot(out.x - homeOf(mine).x, out.z) < T.home.radius, "back at their own flag");
  });

  it("are crossed safely by a jump", () => {
    const r = rig(2);
    r.place(2, 8, -9);
    const pit = PITS[0];
    const from = pit.z - T.pits.radius - 0.4;
    r.place(1, pit.x, from);
    r.say(1, { t: "jump" });
    // Run across at full speed, one move per server tick, like a real client.
    for (let z = from; z <= pit.z + T.pits.radius + 0.4; z += T.player.speed * 0.033) {
      r.say(1, { t: "move", x: pit.x, z, ry: 0 });
      r.run(33);
    }
    assert.equal(r.me(1).st, 0);
  });
});

describe("bananas", () => {
  it("make a direct hit slip even a teammate for 1.2 s and slide 2 m", () => {
    const r = rig(4);
    const mate = [2, 3, 4].find((i) => teamOf(r, i) === teamOf(r, 1))!;
    r.place(1, -8, -9);
    r.place(mate, -8, -2);
    r.arm(1);
    r.say(1, { t: "banana", ang: 0, dist: 7 });
    r.run(1000);
    assert.equal(r.me(mate).st, 2);
    const from = { x: -8, z: -2 };
    r.run(T.banana.slipMs + 200);
    const after = r.me(mate);
    assert.equal(after.st, 0);
    const slid = Math.hypot(after.x - from.x, after.z - from.z);
    assert.ok(slid > 1.4 && slid <= T.banana.slipSlide + 0.1, `slid ${slid} m`);
    assert.equal(r.last.get(1)!.peels.length, 0, "a direct hit leaves no peel");
  });

  it("leave a peel on a miss that trips anyone, including the thrower, but only for 20 s", () => {
    const r = rig(2);
    r.place(1, -8, 9);
    r.place(2, 8, -9);
    r.arm(1);
    r.say(1, { t: "banana", ang: 0, dist: 6 });
    r.run(1000);
    assert.equal(r.last.get(1)!.peels.length, 1);
    const peel = r.last.get(1)!.peels[0];
    // The thrower is safe for a moment, then trips like anyone.
    r.place(1, peel.x, peel.z);
    r.run(100);
    assert.equal(r.me(1).st, 0, "grace right after throwing");
    r.run(T.banana.ownerGraceMs);
    assert.equal(r.me(1).st, 2, "the thrower slips on their own peel");
    assert.equal(r.me(1).bananas, T.banana.max - 1);
  });

  it("peels vanish after 20 s", () => {
    const r = rig(2);
    r.place(1, -8, 9);
    r.place(2, 8, -9);
    r.arm(1);
    r.say(1, { t: "banana", ang: 0, dist: 6 });
    r.run(1000);
    assert.equal(r.last.get(1)!.peels.length, 1);
    r.run(T.banana.peelMs);
    assert.equal(r.last.get(1)!.peels.length, 0);
  });
});

describe("flags", () => {
  const enemyOf = (r: Rig, id: number): Team => (teamOf(r, id) === "blue" ? "orange" : "blue");

  it("are stolen on touch, drop when the carrier is hit and go home after 10 s", () => {
    const r = rig(2);
    const f = homeOf(enemyOf(r, 1));
    r.place(1, f.x, f.z);
    r.place(2, 8, -9);
    r.run(100);
    assert.equal(r.me(1).flag, true);
    r.place(2, r.me(1).x, r.me(1).z + 5);
    r.arm(2);
    r.say(2, { t: "net", ang: Math.PI });
    r.run(500);
    assert.equal(r.me(1).flag, false, "a net makes the carrier drop it");
    const dropped = r.last.get(1)!.flags.find((x) => x.team === enemyOf(r, 1))!;
    assert.equal(dropped.away, true);
    r.place(1, -9, 9);
    r.place(2, 9, 9);
    r.run(T.flag.returnMs + 200);
    const back = r.last.get(1)!.flags.find((x) => x.team === enemyOf(r, 1))!;
    assert.equal(back.away, false);
    assert.deepEqual([back.x, back.z], [f.x, f.z]);
  });

  it("go home at once when a teammate of the flag's team touches it", () => {
    const r = rig(4);
    const thief = 1;
    const enemy = enemyOf(r, thief);
    const f = homeOf(enemy);
    const guard = [2, 3, 4].find((i) => teamOf(r, i) === enemy)!;
    r.place(thief, f.x, f.z);
    r.run(100);
    assert.equal(r.me(thief).flag, true);
    r.place(guard, r.me(thief).x, r.me(thief).z + 6);
    r.arm(guard);
    r.say(guard, { t: "net", ang: Math.PI });
    r.run(400);
    const fl = r.last.get(1)!.flags.find((x) => x.team === enemy)!;
    assert.equal(fl.away, true, "dropped by the net");
    r.place(guard, fl.x, fl.z);
    r.run(100);
    const back = r.last.get(1)!.flags.find((x) => x.team === enemy)!;
    assert.deepEqual([back.away, back.x, back.z], [false, f.x, f.z], "home well before the 10 s timer");
  });

  it("count a capture even when your own flag is away, and the first to 3 wins with awards", () => {
    const r = rig(2);
    const mine = teamOf(r, 1);
    const home = homeOf(mine);
    const enemyHome = homeOf(enemyOf(r, 1));
    // Make player 2 take our flag away first.
    r.place(2, home.x, home.z);
    r.run(100);
    assert.equal(r.me(2).flag, true);
    for (let i = 0; i < T.scoreToWin; i++) {
      r.place(1, enemyHome.x, enemyHome.z);
      r.run(100);
      assert.equal(r.me(1).flag, true, `grab ${i + 1}`);
      r.place(1, home.x, home.z + 1);
      r.run(100);
      r.place(2, home.x, home.z);
      r.run(66);
    }
    const snap = r.last.get(1)!;
    assert.equal(snap.phase, "over");
    assert.equal(snap.score[mine], T.scoreToWin);
    assert.equal(snap.result!.winner, mine);
    const runner = snap.result!.awards.find((a) => a.key === "runner")!;
    assert.deepEqual([runner.player, runner.count], [1, 3]);
  });

  it("start a rematch 15 s after the match ends", () => {
    const r = rig(2);
    (r.arena as unknown as { finish(n: number): void }).finish(r.now);
    assert.equal(r.arena.view().phase, "over");
    r.run(T.rematchSeconds * 1000 - 500);
    assert.equal(r.arena.view().phase, "over");
    r.run(700);
    assert.equal(r.arena.view().phase, "countdown");
    assert.deepEqual(r.arena.view().score, { blue: 0, orange: 0 });
  });

  it("end after five minutes", () => {
    const r = rig(2);
    r.run(T.matchSeconds * 1000 + 100);
    assert.equal(r.arena.view().phase, "over");
    assert.equal(r.arena.view().result!.winner, "draw");
  });
});

describe("movement", () => {
  it("clamps a move to walking speed and keeps players out of pillars", () => {
    const r = rig(2);
    const before = r.me(1);
    r.say(1, { t: "move", x: before.x + 40, z: before.z, ry: 0 });
    assert.ok(r.me(1).x - before.x <= 13.5, "no teleport past the saved-up budget");
    r.place(1, -5, -2);
    r.say(1, { t: "move", x: -5, z: -4, ry: 0 });
    assert.ok(Math.hypot(r.me(1).x + 5, r.me(1).z + 4) >= T.pillars.radius + T.player.radius - 0.01);
  });

  it("ignores moves while netted", () => {
    const r = rig(2);
    r.place(1, -8, -8);
    r.place(2, -8, -3);
    r.arm(1);
    r.say(1, { t: "net", ang: 0 });
    r.run(300);
    const frozen = r.me(2);
    assert.equal(frozen.st, 1);
    r.say(2, { t: "move", x: frozen.x + 3, z: frozen.z, ry: 0 });
    assert.equal(r.me(2).x, frozen.x);
  });
});

describe("lobby gate", () => {
  function setup() {
    const lobby = new Lobby(1000);
    const sent: ServerMessage[][] = [[], []];
    const ids = [0, 1].map((i) => lobby.connect({ send: (d) => sent[i].push(JSON.parse(d)), close() {} }, 0)!);
    ids.forEach((id, i) => lobby.message(id, JSON.stringify({ t: "join", name: `P${i}` }), 0));
    return { lobby, sent, ids };
  }

  it("takes a player who walks into the gate to the arena and brings them back on leave", () => {
    const { lobby, sent, ids } = setup();
    const me = lobby.snapshot()[0];
    me.x = GATE.zoneX - 1;
    me.z = 0;
    lobby.message(ids[0], JSON.stringify({ t: "move", x: GATE.zoneX + 0.1, z: 0, ry: 0 }), 1000);
    assert.ok(sent[0].some((m) => m.t === "entered"));
    assert.equal(lobby.snapshot().length, 1, "arena players are not in the lobby");
    assert.equal(lobby.visible, 2, "but still count toward the player cap");
    lobby.message(ids[0], JSON.stringify({ t: "leave" }), 1100);
    const left = sent[0].find((m) => m.t === "left");
    assert.deepEqual(left && left.t === "left" ? [left.x, left.z] : null, [GATE_EXIT.x, GATE_EXIT.z]);
    assert.equal(lobby.snapshot().length, 2);
  });

  it("shows the live arena in lobby updates and drops a disconnected player from the match", () => {
    const { lobby, sent, ids } = setup();
    const me = lobby.snapshot()[0];
    me.x = GATE.zoneX - 1;
    me.z = 0;
    lobby.message(ids[0], JSON.stringify({ t: "move", x: GATE.zoneX + 0.1, z: 0, ry: 0 }), 1000);
    lobby.broadcast(1050);
    const state = sent[1].filter((m) => m.t === "state").at(-1);
    assert.equal(state && state.t === "state" ? state.arena?.players : -1, 1);
    lobby.disconnect(ids[0], 1200);
    assert.equal(lobby.arena.size, 0);
  });
});

// Intent source: the approved product behavior specification.
describe("arena bots", () => {
  const start = (humans: number) => {
    const arena = new Arena();
    for (let i = 1; i <= humans; i++) arena.add(player(i), () => {}, 1000);
    arena.step(1033);
    return arena;
  };
  for (const n of [2, 3, 5]) {
    it(`${n} people get 3 v 3 with bots, and the sign counts only people`, () => {
      const arena = start(n);
      const ps = arena.view().players;
      assert.equal(ps.filter((p) => p.team === "blue").length, 3);
      assert.equal(ps.filter((p) => p.team === "orange").length, 3);
      assert.equal(arena.summary().players, n);
    });
  }
  it("adds no bots at 6 people and a bot flag runner moves toward the enemy flag", () => {
    assert.equal(start(6).view().players.length, 6);
    const arena = start(2);
    arena.step(1033 + 3100);
    const bot = () => arena.view().players.find((p) => p.id >= 1_000_000 && p.team === "blue")!;
    const x0 = bot().x;
    for (let t = 1033 + 3100; t < 1033 + 3100 + 1500; t += 33) arena.step(t + 33);
    assert.ok(bot().x > x0 + 1, "the blue bot heads east toward the orange flag");
  });
  // Intent source: the approved product behavior specification.
  // between the flags; bots that stopped at a pit's rim never reached the enemy flag again.
  it("bots walk around the pits and score against two people who stand still", () => {
    const arena = start(2);
    let t = 1033;
    const fell: string[] = [];
    while (t < 1033 + 60_000 && arena.view().score.blue + arena.view().score.orange === 0) {
      t += 33;
      arena.step(t);
      for (const p of arena.view().players) if (p.id >= 1_000_000 && p.st === 3) fell.push(p.name);
    }
    const { score } = arena.view();
    assert.ok(score.blue + score.orange > 0, `no team scored in a minute of play (score ${JSON.stringify(score)})`);
    assert.deepEqual(fell, [], "no bot walked into a pit");
  });
});
