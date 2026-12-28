// Intent source: the approved product behavior specification.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { CITIES, DOOR, EXIT_KEYS, FRAME, MAX_PLAYERS, ROOM, doorAt, PLANTS, PLANT_RADIUS, PLAYER_RADIUS, findSpawn, resolveMove } from "../shared/layout.ts";

describe("shared movement rule", () => {
  it("never leaves a player inside a plant", () => {
    const pot = PLANTS[0];
    const p = resolveMove(pot.x + 0.1, pot.z + 0.1, []);
    assert.ok(Math.hypot(p.x - pot.x, p.z - pot.z) >= PLANT_RADIUS + PLAYER_RADIUS - 1e-9);
  });

  it("keeps two players a body apart when one walks into the other", () => {
    const other = { x: 2, z: 2 };
    const p = resolveMove(2.1, 2, [other]);
    assert.ok(Math.hypot(p.x - other.x, p.z - other.z) >= PLAYER_RADIUS * 2 - 1e-9);
  });

  it("lets a full lobby arrive one by one without anyone starting on top of another", () => {
    const placed: { x: number; z: number }[] = [];
    for (let i = 0; i < MAX_PLAYERS; i++) placed.push(findSpawn(placed));
    for (let i = 0; i < placed.length; i++)
      for (let j = i + 1; j < placed.length; j++)
        assert.ok(Math.hypot(placed[i].x - placed[j].x, placed[i].z - placed[j].z) >= PLAYER_RADIUS * 2 - 1e-9);
  });
});

describe("photo credits", () => {
  it("shown in the game are listed in CREDITS.md and have a photo file for every city", () => {
    const doc = readFileSync("CREDITS.md", "utf8");
    for (const c of CITIES) {
      const [author, license] = c.credit.split(", ");
      assert.ok(doc.includes(`| ${c.name} |`) && doc.includes(`| ${author} | ${license} |`), c.id);
      assert.ok(existsSync("client/public" + c.photo), c.photo);
    }
  });
});

// Intent source: the approved product behavior specification.
describe("famous sites", () => {
  it("gives every city room three site photos that exist and are credited in CREDITS.md", () => {
    const doc = readFileSync("CREDITS.md", "utf8");
    for (const c of CITIES) {
      assert.equal(c.sites.length, 3, c.id);
      for (const s of c.sites) {
        const [author, license] = s.credit.split(", ");
        assert.ok(doc.includes(`| ${c.name} | ${s.name} |`) && doc.includes(`| ${author} | ${license} |`), s.name);
        assert.ok(existsSync("client/public" + s.image), s.image);
      }
    }
  });
});

// Intent source: the approved product behavior specification.
describe("city rooms", () => {
  it("opens that city's door in front of each photo, and nowhere else", () => {
    for (const c of CITIES) assert.equal(doorAt(c.x, -ROOM.halfD + 1)?.id, c.id);
    assert.equal(doorAt(0, 7), null);
    assert.equal(doorAt(-3, -ROOM.halfD + 1), null); // between Porto (x -9) and Tel Aviv (3.5)
    assert.equal(doorAt(CITIES[0].x, -ROOM.halfD + DOOR.reach + 0.5), null);
    assert.ok(DOOR.halfWidth > FRAME.w / 2);
  });

  it("gives every city an existing room image and the four promised exit keys", () => {
    for (const c of CITIES) assert.ok(existsSync(new URL(`../client/public${c.room.image}`, import.meta.url)), c.id);
    assert.deepEqual([...EXIT_KEYS].sort(), ["Backspace", "Escape", "KeyQ", "KeyU"]);
  });
});
