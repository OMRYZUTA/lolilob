// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Lobby } from "../server/lobby.ts";
import { ELEVATOR } from "../shared/elevator.ts";

describe("elevator", () => {
  it("rides a lone player up to the rooftop as soon as they walk in, and riding down returns them to the lobby", () => {
    const lobby = new Lobby();
    const id = lobby.connect({ send() {}, close() {} }, 0)!;
    lobby.message(id, JSON.stringify({ t: "join", name: "Solo" }), 0);
    const me = () => lobby.snapshot()[0];
    // Walk west along the middle of the room at walking speed, one step a second.
    for (let k = 1; k <= 6; k++) lobby.message(id, JSON.stringify({ t: "move", x: -k * 3.5, z: 0, ry: 0 }), k * 1000);
    assert.equal(me().roof, true);
    lobby.message(id, JSON.stringify({ t: "down" }), 8000);
    assert.equal(me().roof, false);
    assert.ok(me().x > ELEVATOR.zoneX, "back in front of the elevator, not inside it");
  });
});
