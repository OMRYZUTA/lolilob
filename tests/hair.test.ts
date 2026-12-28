// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Lobby } from "../server/lobby.ts";
import { GATE } from "../shared/layout.ts";
import type { ArenaSnapshot } from "../shared/arena.ts";
import { HAIR_STYLES, type ServerMessage } from "../shared/protocol.ts";

function setup(hairs: unknown[]) {
  const lobby = new Lobby(1000);
  const sent: ServerMessage[][] = hairs.map(() => []);
  const ids = hairs.map((_, i) => lobby.connect({ send: (d) => sent[i].push(JSON.parse(d)), close() {} }, 0)!);
  ids.forEach((id, i) => lobby.message(id, JSON.stringify({ t: "join", name: `P${i}`, hair: hairs[i] }), 0));
  const say = (i: number, msg: Record<string, unknown>, now: number) => lobby.message(ids[i], JSON.stringify(msg), now);
  return { lobby, sent, say };
}

describe("hair styles", () => {
  it("shows each player's picked style to the others in the lobby", () => {
    const mohawk = HAIR_STYLES.indexOf("Mohawk");
    const none = HAIR_STYLES.indexOf("None");
    const { sent } = setup([mohawk, none]);
    const seen = sent[1].filter((m) => m.t === "welcome").at(-1);
    assert.deepEqual(
      seen?.t === "welcome" && seen.players.map((p) => [p.name, HAIR_STYLES[p.hair]]),
      [
        ["P0", "Mohawk"],
        ["P1", "None"],
      ],
    );
  });

  it("gives a robot hair when the style sent is missing or not a style", () => {
    const { lobby } = setup([undefined, HAIR_STYLES.length, -1, 1.5, "2", null]);
    for (const p of lobby.snapshot()) assert.ok(p.hair >= 0 && p.hair < HAIR_STYLES.length && HAIR_STYLES[p.hair] !== "None", `${p.name} got ${p.hair}`);
  });

  it("keeps the style in the flags arena", () => {
    const afro = HAIR_STYLES.indexOf("Afro");
    const { lobby, sent, say } = setup([afro, 0]);
    const [a] = lobby.snapshot().map((p) => p.id);
    for (const p of lobby.snapshot()) {
      p.x = GATE.zoneX - 1;
      p.z = p.id === a ? -1 : 1;
    }
    say(0, { t: "move", x: GATE.zoneX + 0.1, z: -1, ry: 0 }, 1000);
    say(1, { t: "move", x: GATE.zoneX + 0.1, z: 1, ry: 0 }, 1000);
    lobby.stepArena(1100);
    lobby.stepArena(1200);
    const snap = sent[1].filter((m): m is ArenaSnapshot => m.t === "arena").at(-1);
    assert.equal(HAIR_STYLES[snap?.players.find((p) => p.id === a)?.hair ?? -1], "Afro");
  });
});
