// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Lobby, type Client } from "../server/lobby.ts";
import { voiceGain } from "../shared/voice.ts";

describe("voiceGain", () => {
  it("is full within 2 m, half at 7 m, silent at 12 m", () => {
    assert.equal(voiceGain(0), 1);
    assert.equal(voiceGain(2), 1);
    assert.equal(voiceGain(7), 0.5);
    assert.equal(voiceGain(12), 0);
    assert.equal(voiceGain(30), 0);
  });
});

function join(lobby: Lobby, name: string, x: number, z = 0) {
  const got: Uint8Array[] = [];
  const client: Client = { send() {}, close() {}, sendBinary: (d) => got.push(d) };
  const id = lobby.connect(client, 0)!;
  lobby.message(id, JSON.stringify({ t: "join", name }), 0);
  const p = lobby.snapshot().find((q) => q.name === name)!;
  p.x = x;
  p.z = z;
  return { id, pid: p.id, got, p };
}
const frame = new Uint8Array([1, 9, 8, 7]);

describe("Lobby.voice", () => {
  it("sends the frame, tagged with the speaker, only to listeners within 12 m once the mic is on", () => {
    const lobby = new Lobby();
    const a = join(lobby, "A", 0);
    const near = join(lobby, "Near", 6);
    const far = join(lobby, "Far", 15);
    lobby.voice(a.id, frame, 0);
    assert.equal(near.got.length, 0, "mic still off");
    lobby.message(a.id, JSON.stringify({ t: "mic", on: true }), 0);
    lobby.voice(a.id, frame, 0);
    assert.equal(far.got.length, 0);
    assert.equal(a.got.length, 0);
    assert.deepEqual([...near.got[0]], [0, a.pid, 9, 8, 7]);
  });

  it("keeps levels apart, and a city room hears only itself", () => {
    const lobby = new Lobby();
    const a = join(lobby, "A", 0);
    const roof = join(lobby, "Roof", 1);
    roof.p.roof = true;
    const inRoom = join(lobby, "InRoom", -14);
    const outside = join(lobby, "Outside", 1);
    lobby.message(a.id, JSON.stringify({ t: "mic", on: true }), 0);
    lobby.message(a.id, JSON.stringify({ t: "room", id: "lisbon" }), 0);
    lobby.message(inRoom.id, JSON.stringify({ t: "room", id: "lisbon" }), 0);
    lobby.voice(a.id, frame, 0);
    assert.equal(inRoom.got.length, 1, "same room hears at any distance");
    assert.equal(outside.got.length, 0);
    assert.equal(roof.got.length, 0);
  });
});
