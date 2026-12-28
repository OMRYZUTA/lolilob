// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Lobby } from "../server/lobby.ts";
import { GATE } from "../shared/layout.ts";
import { CHAT_BURST, CHAT_MAX, type ServerMessage } from "../shared/protocol.ts";

function setup(n = 2) {
  const lobby = new Lobby(1000);
  const sent: ServerMessage[][] = Array.from({ length: n }, () => []);
  const ids = sent.map((box) => lobby.connect({ send: (d) => box.push(JSON.parse(d)), close() {} }, 0)!);
  ids.forEach((id, i) => lobby.message(id, JSON.stringify({ t: "join", name: `P${i}`, hue: 40 * i }), 0));
  const say = (i: number, msg: Record<string, unknown>, now: number) => lobby.message(ids[i], JSON.stringify(msg), now);
  const heard = (i: number) => sent[i].filter((m) => m.t === "chat").map((m) => (m as { text: string }).text);
  return { lobby, sent, ids, say, heard };
}

describe("chat", () => {
  it("sends a line to every player, the speaker included, with the speaker's name and colour", () => {
    const { lobby, sent, say } = setup();
    say(0, { t: "chat", text: "hello team" }, 1000);
    const p0 = lobby.snapshot()[0];
    for (const box of sent) assert.deepEqual(box.filter((m) => m.t === "chat"), [{ t: "chat", id: p0.id, name: "P0", hue: 0, text: "hello team" }]);
  });

  it("reaches players in the flags arena, a photo room and the party room", () => {
    const { lobby, say, heard } = setup(3);
    const [a] = lobby.snapshot();
    a.x = GATE.zoneX - 1;
    a.z = 0;
    say(0, { t: "move", x: GATE.zoneX + 0.1, z: 0, ry: 0 }, 1000);
    assert.equal(lobby.snapshot().some((p) => p.id === a.id), false, "the first player is in the arena");
    say(1, { t: "room", id: "lisbon" }, 1000);
    say(2, { t: "chat", text: "anyone up for a game?" }, 2000);
    say(0, { t: "chat", text: "in the arena, come" }, 2000);
    for (const i of [0, 1, 2]) assert.deepEqual(heard(i), ["anyone up for a game?", "in the arena, come"]);
  });

  it("flattens line breaks and invisible marks, cuts long lines and drops empty ones", () => {
    const { say, heard } = setup(1);
    say(0, { t: "chat", text: "  two\nlines‮ here  " }, 1000);
    say(0, { t: "chat", text: " \n\t " }, 2000);
    say(0, { t: "chat", text: 42 }, 3000);
    say(0, { t: "chat", text: "x".repeat(CHAT_MAX + 50) }, 4000);
    assert.deepEqual(heard(0), ["two lines here", "x".repeat(CHAT_MAX)]);
  });

  it("allows a burst of five lines, then one every two seconds", () => {
    const { say, heard } = setup(1);
    for (let i = 0; i < 8; i++) say(0, { t: "chat", text: `line ${i}` }, 1000);
    assert.equal(heard(0).length, CHAT_BURST);
    say(0, { t: "chat", text: "too soon" }, 2500);
    say(0, { t: "chat", text: "two seconds later" }, 3000);
    assert.deepEqual(heard(0).slice(CHAT_BURST), ["two seconds later"]);
  });

  it("ignores chat from a connection that has not joined", () => {
    const { lobby, heard } = setup(1);
    const stranger = lobby.connect({ send() {}, close() {} }, 0)!;
    lobby.message(stranger, JSON.stringify({ t: "chat", text: "spam" }), 1000);
    assert.deepEqual(heard(0), []);
  });

  it("shows a newcomer the lines said before they joined", () => {
    const { lobby, say } = setup(1);
    say(0, { t: "chat", text: "first!" }, 1000);
    const box: ServerMessage[] = [];
    const late = lobby.connect({ send: (d) => box.push(JSON.parse(d)), close() {} }, 2000)!;
    lobby.message(late, JSON.stringify({ t: "join", name: "Late" }), 2000);
    const welcome = box.find((m) => m.t === "welcome");
    assert.deepEqual(welcome?.t === "welcome" && welcome.chat.map((l) => l.text), ["first!"]);
  });
});
