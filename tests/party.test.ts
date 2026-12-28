// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Lobby } from "../server/lobby.ts";
import { Party } from "../server/party.ts";
import { ROOM } from "../shared/layout.ts";
import {
  BULL_SILENT_MS,
  DRAW_WORDS,
  FALL_AT,
  PARTY,
  PARTY_DOOR_EXIT,
  SPOTS,
  SWING,
  SWING_MAX,
  SWING_PUMP,
  SWING_ROPE,
  bullPush,
  guessMatches,
  stepBalance,
  wordBlanks,
  type Thing,
} from "../shared/party.ts";
import type { PlayerState, ServerMessage } from "../shared/protocol.ts";

function lobbyOf(n: number) {
  const lobby = new Lobby();
  const ids = Array.from({ length: n }, (_, i) => {
    const id = lobby.connect({ send() {}, close() {} }, 0)!;
    lobby.message(id, JSON.stringify({ t: "join", name: `P${i}` }), 0);
    return id;
  });
  const say = (i: number, msg: object, now: number) => lobby.message(ids[i], JSON.stringify(msg), now);
  const who = (i: number) => lobby.snapshot().find((p) => p.name === `P${i}`)!;
  /** Walks through the points one second apart, slower than walking speed, so the server accepts every step. */
  const walk = (i: number, points: [number, number][], t0: number) => {
    points.forEach(([x, z], k) => say(i, { t: "move", x, z, ry: 0 }, t0 + (k + 1) * 1000));
    return t0 + points.length * 1000;
  };
  return { lobby, say, who, walk };
}

// From the spawn rows to the party door in the lobby's west wall, then into the hall's west half.
const TO_DOOR: [number, number][] = [[-3, 4], [-6, 1], [-9, -2], [-12, -5], [-15, -5.5], [-17.2, -5.5]];
const spot = (thing: Thing) => SPOTS.find((s) => s.thing === thing)!;

function guest(x: number, z: number): PlayerState {
  return { id: 7, name: "Dana", hue: 10, hair: 0, x, z, ry: 0, wave: 0, jump: 0, dance: 0, danceMove: 0, roof: false, party: true, act: "", buzz: 0 };
}

describe("party room", () => {
  it("the door in the lobby's west wall leads into a hall bigger than the lobby, and its exit leads back", () => {
    const { say, who, walk } = lobbyOf(2);
    let now = walk(0, TO_DOOR, 0);
    assert.equal(who(0).party, true);
    assert.equal(who(1).party, undefined, "the other player stays in the lobby");
    // Two metres further west than the lobby's own west wall still has floor.
    now = walk(0, [[8, 0], [4, 0], [0, 0], [-4, 0], [-8, 0], [-12, 0], [-16, 0], [-ROOM.halfW - 2, 0]], now);
    assert.equal(who(0).x, -ROOM.halfW - 2);
    say(0, { t: "party", do: "leave" }, now + 1000);
    assert.equal(who(0).party, false);
    assert.deepEqual([who(0).x, who(0).z], [PARTY_DOOR_EXIT.x, PARTY_DOOR_EXIT.z]);
  });

  it("a swing seat holds one rider, ignores their walking until they get off, and the other seat is free", () => {
    const { say, who, walk, lobby } = lobbyOf(2);
    let now = walk(0, TO_DOOR, 0);
    now = walk(1, TO_DOOR, now);
    const s = spot("swing1");
    const path: [number, number][] = [[8, 0], [4, 0], [0, 0], [-4, 0], [-8, 0], [-12, 0], [-15.5, 0], [-15.5, -4], [s.x, s.z]];
    now = walk(0, path, now);
    say(0, { t: "party", do: "use" }, now + 100);
    assert.equal(who(0).act, "swing1");
    say(0, { t: "move", x: s.x, z: s.z + 3, ry: 0 }, now + 2000);
    assert.equal(who(0).act, "swing1");
    assert.equal(who(0).z, SWING.z, "held on the seat, not walked off it");
    // The second player stands at the same seat's spot but can only take it after the first gets off.
    now = walk(1, [[8, 0.6], [4, 0.6], [0, 0.6], [-4, 0.6], [-8, 0.6], [-12, 0.6], [-15.5, 0.6], [-15.5, -4], [s.x, s.z]], now + 2000);
    say(1, { t: "party", do: "use" }, now + 100);
    assert.equal(who(1).act, "");
    say(0, { t: "party", do: "off" }, now + 200);
    assert.equal(who(0).act, "");
    assert.equal(lobby.party.holder("swing1"), undefined);
  });

  it("a swing moves only when its rider pumps it, swings higher with each pump up to nearly the ceiling, then dies down", () => {
    const party = new Party();
    const p = guest(spot("swing1").x, spot("swing1").z);
    party.handle(p, { do: "use" }, [], 0);
    assert.equal(party.summary(0).swing[0], 0, "still until pumped");
    party.handle(p, { do: "hit" }, [], 1000);
    party.handle(p, { do: "hit" }, [], 1100);
    // A second press within 200 ms is ignored: 0.16 has only died down a little (to 0.159) by then.
    assert.equal(party.summary(1000).swing[0], SWING_PUMP);
    assert.equal(party.summary(1100).swing[0], 0.159);
    // The next press adds 0.16 to what is left (0.1566): 0.317.
    party.handle(p, { do: "hit" }, [], 1300);
    assert.equal(party.summary(1300).swing[0], 0.317);
    for (let k = 0; k < 20; k++) party.handle(p, { do: "hit" }, [], 2000 + k * 250);
    const top = party.summary(6750).swing[0];
    assert.equal(top, SWING_MAX);
    // At the top of the arc the seat hangs this high: within 2.5 m of the 8 m ceiling, with the rider sitting above it.
    const seatY = SWING.bar - SWING_ROPE * Math.cos(top);
    assert.ok(seatY > PARTY.wallH - 2.5, `seat reaches ${seatY.toFixed(2)} m`);
    // 14 s without a pump takes it down to 1/e of its height; the other swing never moved.
    assert.equal(party.summary(6750 + 14_000).swing[0], Math.round((SWING_MAX / Math.E) * 1000) / 1000);
    assert.equal(party.summary(6750).swing[1], 0);
  });

  it("the bull ride lasts until the rider's screen says they fell, a rider gone quiet is thrown, and the longest ride is kept", () => {
    const party = new Party(() => 0);
    const p = guest(spot("bull").x + 2.5, spot("bull").z);
    party.handle(p, { do: "use" }, [], 0);
    assert.equal(p.act, "bull");
    for (let t = 100; t <= 5000; t += 100) {
      party.handle(p, { do: "lean", v: 0.4 }, [], t);
      party.step(t, () => []);
    }
    assert.equal(p.act, "bull", "still on while the screen keeps reporting");
    assert.equal(p.lean, 0.4, "everyone sees the rider's lean");
    party.handle(p, { do: "fell" }, [], 5200);
    assert.equal(p.act, "", "fell off");
    assert.equal(p.lean, undefined);
    assert.deepEqual(party.summary(5200).ride, { n: 1, by: 7, name: "Dana", ms: 5200 });
    assert.equal(party.summary(5200).best, 5200);

    // A rider whose screen goes quiet (a closed tab) is thrown after BULL_SILENT_MS; a shorter ride keeps the record.
    p.x = spot("bull").x + 2.5;
    party.handle(p, { do: "use" }, [], 10_000);
    party.handle(p, { do: "lean", v: 99 }, [], 10_500);
    assert.equal(p.lean, 1.5, "a lean is clamped");
    party.step(10_500 + BULL_SILENT_MS - 1, () => []);
    assert.equal(p.act, "bull");
    party.step(10_500 + BULL_SILENT_MS, () => []);
    assert.equal(p.act, "");
    assert.equal(party.summary(14_000).ride.ms, 3500);
    assert.equal(party.summary(14_000).best, 5200);
    assert.equal(party.summary(14_000).bestBy, "Dana");
  });

  it("the bull starts slowly and shakes stronger and stronger, so balancing gets harder the longer you stay on", () => {
    const peak = (from: number, to: number) => {
      let m = 0;
      for (let t = from; t < to; t += 0.01) m = Math.max(m, Math.abs(bullPush(t, 1234)));
      return m;
    };
    const first = peak(0, 5);
    const later = peak(25, 30);
    assert.ok(first < 0.5, `gentle at first: ${first.toFixed(2)}`);
    assert.ok(later > first * 4, `much stronger after 25 s: ${later.toFixed(2)} against ${first.toFixed(2)}`);

    /** Seconds until the rider falls, at 60 frames a second, leaning with `lean` (or not at all), up to two minutes. */
    const ride = (lean: (b: { lean: number; vel: number }) => number) => {
      let b = { lean: 0, vel: 0 };
      for (let f = 1; f <= 60 * 120; f++) {
        b = stepBalance(b, lean(b), f / 60, 1234, 1 / 60);
        if (Math.abs(b.lean) >= FALL_AT) return f / 60;
      }
      return 120;
    };
    const idle = ride(() => 0);
    // A rider holding a key against the way they tip, as on a keyboard.
    const balanced = ride((b) => (b.lean + 0.35 * b.vel > 0.12 ? -1 : b.lean + 0.35 * b.vel < -0.12 ? 1 : 0));
    assert.ok(idle > 1 && idle < 10, `a rider who does nothing lasts a few seconds: ${idle.toFixed(1)} s`);
    assert.ok(balanced > idle * 3, `balancing lasts far longer: ${balanced.toFixed(1)} s`);
    assert.ok(balanced < 120, "but the bull wins in the end");
  });

  it("draw it: the one drawing alone gets the word, everyone gets the ink, and a right guess starts a new word", () => {
    const sent: { to: string; msg: ServerMessage }[] = [];
    const party = new Party(() => 0, (to, msg) => sent.push({ to: to?.name ?? "all", msg }));
    const dana = guest(spot("draw").x, spot("draw").z);
    const noa = { ...guest(0, 0), id: 8, name: "Noa" };
    party.handle(dana, { do: "use" }, [], 0);
    assert.equal(dana.act, "draw");
    assert.deepEqual(sent, [
      { to: "all", msg: { t: "ink", n: 1, s: [] } },
      { to: "Dana", msg: { t: "word", word: DRAW_WORDS[0] } },
    ]);
    assert.deepEqual(party.summary(0).draw, { by: "Dana", blanks: "_ _ _", last: { n: 0, word: "", by: "", guessedBy: "" } });

    sent.length = 0;
    party.handle(dana, { do: "ink", s: [1, 10, 20, 30, 40] }, [], 100);
    party.handle(dana, { do: "ink", s: [1, 10, 20, 30] }, [], 110);
    party.handle(dana, { do: "ink", s: [99, 10, 20] }, [], 120);
    party.handle(dana, { do: "ink", s: [1, 10, 2000] }, [], 130);
    party.handle(noa, { do: "ink", s: [1, 10, 20] }, [], 140);
    assert.deepEqual(sent, [{ to: "all", msg: { t: "ink", n: 1, s: [1, 10, 20, 30, 40] } }], "only the drawer's well-formed piece goes out");
    sent.length = 0;
    party.handle(noa, { do: "sync" }, [], 150);
    assert.deepEqual(sent, [{ to: "Noa", msg: { t: "ink", n: 1, all: [[1, 10, 20, 30, 40]] } }]);

    assert.equal(party.guess(dana, "cat"), false, "the drawer cannot guess their own word");
    assert.equal(party.guess(noa, "a dog?"), false);
    assert.equal(party.guess(noa, "Is it a CAT?"), true);
    assert.deepEqual(party.summary(200).draw, { by: "Dana", blanks: "_ _ _ _ _", last: { n: 1, word: "cat", by: "Dana", guessedBy: "Noa" } });
    assert.deepEqual(sent.at(-1), { to: "Dana", msg: { t: "word", word: DRAW_WORDS[1] } }, "never the same word twice in a row");

    // Getting up shows the word to everyone; nobody guessed it.
    party.handle(dana, { do: "off" }, [], 300);
    assert.deepEqual(party.summary(300).draw, { by: "", blanks: "", last: { n: 2, word: DRAW_WORDS[1], by: "Dana", guessedBy: "" } });
    assert.equal(party.guess(noa, DRAW_WORDS[1]), false);
  });

  it("draw it: a chat line from the party room that names the word wins the round and is not shown as chat", () => {
    const lobby = new Lobby();
    const inbox = (name: string) => {
      const got: Record<string, unknown>[] = [];
      const id = lobby.connect({ send: (d) => got.push(JSON.parse(d)), close() {} }, 0)!;
      lobby.message(id, JSON.stringify({ t: "join", name }), 0);
      const p = lobby.snapshot().find((q) => q.name === name)!;
      p.party = true;
      return { id, got, p };
    };
    const dana = inbox("Dana");
    const noa = inbox("Noa");
    [dana.p.x, dana.p.z] = [spot("draw").x, spot("draw").z];
    lobby.message(dana.id, JSON.stringify({ t: "party", do: "use" }), 100);
    const word = (dana.got.find((m) => m.t === "word") as { word: string }).word;
    assert.equal(noa.got.find((m) => m.t === "word"), undefined, "only the drawer is told the word");
    lobby.message(noa.id, JSON.stringify({ t: "chat", text: "a dog?" }), 200);
    lobby.message(noa.id, JSON.stringify({ t: "chat", text: `${word}!` }), 300);
    assert.deepEqual(
      dana.got.filter((m) => m.t === "chat").map((m) => m.text),
      ["a dog?"],
      "the wrong guess is chat, the right one is not shown",
    );
    assert.deepEqual(lobby.party.summary(300).draw.last, { n: 1, word, by: "Dana", guessedBy: "Noa" });
  });

  it("a guess counts only as whole words: blanks show the word's length", () => {
    assert.equal(guessMatches("ice-cream!", "ice cream"), true);
    assert.equal(guessMatches("category", "cat"), false);
    assert.equal(guessMatches("", "cat"), false);
    assert.equal(wordBlanks("ice cream"), "_ _ _   _ _ _ _ _");
  });

  it("ping pong: the robot plays the empty end, a hit in time returns the ball, and a miss gives the point away", () => {
    let roll = 0.5;
    const party = new Party(() => roll);
    const p = guest(spot("pongA").x, spot("pongA").z);
    party.handle(p, { do: "use" }, [], 0);
    assert.equal(p.act, "pongA");
    party.step(0, () => []);
    // Dana serves: the ball leaves at 1.2 s and reaches the robot 1.4 s later, which returns it (roll under 0.8).
    assert.deepEqual(pong(party, 0), { from: 0, at: 1200, dur: 1400, a: 0, b: 0 });
    party.step(2600, () => []);
    assert.deepEqual(pong(party, 2600), { from: 1, at: 2600, dur: 1302, a: 0, b: 0 });
    // Too early (before half the flight) does nothing; in time it goes back, a little faster.
    party.handle(p, { do: "hit" }, [], 3250);
    assert.equal(pong(party, 3250).from, 1);
    party.handle(p, { do: "hit" }, [], 3300);
    assert.deepEqual(pong(party, 3300), { from: 0, at: 3300, dur: 1211, a: 0, b: 0 });
    // The robot misses this one (roll over 0.8): Dana's point, and the robot serves.
    roll = 0.9;
    party.step(4511, () => []);
    assert.deepEqual(pong(party, 4511), { from: 1, at: 5711, dur: 1400, a: 1, b: 0 });
    // Dana misses the serve: 350 ms after it arrives the point goes to the robot.
    party.step(7111, () => []);
    assert.equal(pong(party, 7111).b, 0);
    party.step(7462, () => []);
    assert.equal(pong(party, 7462).b, 1);
  });

  it("first to 7 wins, and the scores start over", () => {
    const party = new Party(() => 0.9);
    const p = guest(spot("pongA").x, spot("pongA").z);
    party.handle(p, { do: "use" }, [], 0);
    let now = 0;
    party.step(now, () => []);
    for (let k = 0; k < 7; k++) {
      // Each robot miss is Dana's point; then Dana returns the robot's serve and the robot misses again.
      const b = party.summary(now).pong;
      if (b.from === 1) {
        now = b.at + b.dur;
        party.handle(p, { do: "hit" }, [], now);
      }
      const c = party.summary(now).pong;
      now = c.at + c.dur;
      party.step(now, () => []);
    }
    const s = party.summary(now).pong;
    assert.deepEqual(s.win, { n: 1, name: "Dana" });
    assert.deepEqual([s.a, s.b], [0, 0]);
  });

  it("a drink makes a player dizzy for 30 s and a magic cookie brings the bunnies and dodos for 40 s", () => {
    const party = new Party();
    const p = guest(spot("drink").x, spot("drink").z);
    party.handle(p, { do: "use" }, [], 0);
    assert.equal(p.buzz, 1);
    // A second drink within a second is ignored: the dizziness still ends 30 s after the first.
    party.handle(p, { do: "use" }, [], 500);
    p.x = spot("cookie").x;
    party.handle(p, { do: "use" }, [], 1500);
    assert.equal(p.buzz, 3);
    party.step(29_999, () => []);
    assert.equal(p.buzz, 3);
    party.step(30_000, () => []);
    assert.equal(p.buzz, 2);
    party.step(41_500, () => []);
    assert.equal(p.buzz, 0);
  });

  it("party commands from the lobby, and using nothing, change nothing", () => {
    const { say, who } = lobbyOf(1);
    say(0, { t: "party", do: "use" }, 100);
    say(0, { t: "party", do: "leave" }, 200);
    assert.equal(who(0).party, undefined);
    const party = new Party();
    const p = guest(0, 0);
    party.handle(p, { do: "use" }, [], 0);
    party.handle(p, { do: "hit" }, [], 10);
    party.handle(p, { do: { evil: true } }, [], 20);
    assert.deepEqual([p.act, p.buzz], ["", 0]);
  });
});

function pong(party: Party, now: number) {
  const s = party.summary(now).pong;
  return { from: s.from, at: s.at, dur: s.dur, a: s.a, b: s.b };
}

// Intent source: the approved product behavior specification.
describe("party room voices", () => {
  it("a player in the party room is heard by others in the hall, not by a lobby player at the same spot", () => {
    const lobby = new Lobby();
    const ears = (name: string, x: number, party: boolean) => {
      const got: Uint8Array[] = [];
      const id = lobby.connect({ send() {}, close() {}, sendBinary: (d) => got.push(d) }, 0)!;
      lobby.message(id, JSON.stringify({ t: "join", name }), 0);
      const p = lobby.snapshot().find((q) => q.name === name)!;
      [p.x, p.z, p.party] = [x, 0, party];
      return { id, got };
    };
    const dj = ears("DJ", 0, true);
    const dancer = ears("Dancer", 1, true);
    const below = ears("Lobby", 0, false);
    lobby.message(dj.id, JSON.stringify({ t: "mic", on: true }), 0);
    lobby.voice(dj.id, new Uint8Array([1, 9, 8, 7]), 0);
    assert.equal(dancer.got.length, 1);
    assert.equal(below.got.length, 0);
  });
});
