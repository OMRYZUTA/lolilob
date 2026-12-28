// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Lobby } from "../server/lobby.ts";
import { GATE } from "../shared/layout.ts";
import type { ArenaSnapshot } from "../shared/arena.ts";
import { DANCE_COOLDOWN_MS, DANCE_MOVES, type ServerMessage } from "../shared/protocol.ts";

function setup() {
  const lobby = new Lobby(1000);
  const sent: ServerMessage[][] = [[], []];
  const ids = [0, 1].map((i) => lobby.connect({ send: (d) => sent[i].push(JSON.parse(d)), close() {} }, 0)!);
  ids.forEach((id, i) => lobby.message(id, JSON.stringify({ t: "join", name: `P${i}` }), 0));
  const say = (i: number, msg: Record<string, unknown>, now: number) => lobby.message(ids[i], JSON.stringify(msg), now);
  return { lobby, sent, ids, say };
}

describe("dancing", () => {
  it("shows the chosen move to everyone in the lobby, and ignores a second dance inside the cooldown", () => {
    const { lobby, say } = setup();
    const me = () => lobby.snapshot()[0];
    say(0, { t: "dance", move: 2 }, 10_000);
    assert.deepEqual([me().dance, me().danceMove], [1, 2]);
    say(0, { t: "dance", move: 4 }, 10_000 + DANCE_COOLDOWN_MS - 1);
    assert.deepEqual([me().dance, me().danceMove], [1, 2]);
    say(0, { t: "dance", move: 4 }, 10_000 + DANCE_COOLDOWN_MS);
    assert.deepEqual([me().dance, me().danceMove], [2, 4]);
  });

  it("refuses a move that does not exist", () => {
    const { lobby, say } = setup();
    for (const [i, move] of [DANCE_MOVES.length, -1, 1.5, "2", null].entries()) say(0, { t: "dance", move }, 10_000 + i * 5000);
    assert.equal(lobby.snapshot()[0].dance, 0);
  });

  it("works from inside a photo room, where lobby players see the robot at the photo dance", () => {
    const { lobby, say } = setup();
    say(0, { t: "room", id: "lisbon" }, 9_000);
    say(0, { t: "dance", move: 0 }, 10_000);
    assert.equal(lobby.snapshot()[0].dance, 1);
  });

  it("is shown to everyone in the flags arena", () => {
    const { lobby, sent, say } = setup();
    for (const p of lobby.snapshot()) {
      p.x = GATE.zoneX - 1;
      p.z = p.id === lobby.snapshot()[0].id ? -1 : 1;
    }
    const [a, b] = lobby.snapshot().map((p) => p.id);
    say(0, { t: "move", x: GATE.zoneX + 0.1, z: -1, ry: 0 }, 1000);
    say(1, { t: "move", x: GATE.zoneX + 0.1, z: 1, ry: 0 }, 1000);
    say(0, { t: "dance", move: 6 }, 10_000);
    lobby.stepArena(10_100);
    lobby.stepArena(10_200);
    const snap = sent[1].filter((m): m is ArenaSnapshot => m.t === "arena").at(-1);
    const dancer = snap?.players.find((p) => p.id === a);
    assert.ok(snap?.players.some((p) => p.id === b), "the watcher is in the arena too");
    assert.deepEqual([dancer?.dance, dancer?.danceMove], [1, 6]);
  });
});
