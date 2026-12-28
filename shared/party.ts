import { PLAYER_RADIUS, ROOM, type Point } from "./layout.ts";

// The party room: a big hall of its own, entered through a door in the lobby's west wall.
// Positions inside it are in the party room's own metres, centred on the dance floor; the client draws
// the hall far from the lobby (PARTY_ORIGIN) so the two never show through each other.

export const PARTY = { halfW: 22, halfD: 16, wallH: 8 } as const;
export const PARTY_ORIGIN = { x: -400, z: 0 } as const;

/** The party door in the lobby's west wall, north of the elevator. Walking into it enters the party room. */
export const PARTY_DOOR = { x: -ROOM.halfW + 0.4, z: -5.5, halfWidth: 1.6, zoneX: -ROOM.halfW + 1.3 } as const;
/** Where a player stands in the lobby after leaving the party: just inside the door, facing east. */
export const PARTY_DOOR_EXIT = { x: PARTY_DOOR.zoneX + 2.2, z: PARTY_DOOR.z, ry: Math.PI / 2 } as const;
export function inPartyDoor(x: number, z: number): boolean {
  return x <= PARTY_DOOR.zoneX && Math.abs(z - PARTY_DOOR.z) <= PARTY_DOOR.halfWidth;
}

/** The way back out, in the party room's east wall. */
export const PARTY_EXIT = { x: PARTY.halfW - 0.4, z: 0, halfWidth: 1.6, zoneX: PARTY.halfW - 1.3 } as const;
// Far enough in that the camera, a few metres behind, stays inside the hall rather than behind the door.
export const PARTY_SPAWN = { x: PARTY_EXIT.zoneX - 8.5, z: 0, ry: (3 * Math.PI) / 2 } as const;
export function inPartyExit(x: number, z: number): boolean {
  return x >= PARTY_EXIT.zoneX && Math.abs(z - PARTY_EXIT.z) <= PARTY_EXIT.halfWidth;
}

export const DANCE_FLOOR = { x: 0, z: 0, half: 5 } as const;
export function onDanceFloor(x: number, z: number): boolean {
  return Math.abs(x - DANCE_FLOOR.x) <= DANCE_FLOOR.half && Math.abs(z - DANCE_FLOOR.z) <= DANCE_FLOOR.half;
}

/**
 * A tall swing set of two seats hanging from a bar along x, just under the ceiling; the seats swing north and south
 * on long ropes, so a well pumped swing carries its rider almost up to the ceiling.
 */
export const SWING = { x: -14, z: -8.5, bar: 7.2, postX: 4, seats: [-15.5, -12.5] } as const;
/** The rope from the bar to a seat. */
export const SWING_ROPE = SWING.bar - 0.75;
/** The big mechanical bull on its padded ring; `body` is how far its bulk keeps walkers away. */
export const BULL = { x: -13, z: 9, ring: 5, body: 2.3 } as const;
/** The draw-it table, long along x, and the big board on the north wall above it that shows the drawing to the room. */
export const DRAW = { x: 0, z: -11.5, halfL: 1.6, halfW: 0.9, h: 0.9 } as const;
export const DRAW_BOARD = { y: 3, w: 6.4, h: 3.6 } as const;
/** The ping pong table, long along x; side A plays from the west end, side B from the east end. */
export const TABLE = { x: 11, z: -9, halfL: 2, halfW: 1.1, h: 0.9 } as const;
/** The bar counter along the south wall: drinks on its west half, magic cookies on its east half. */
export const BAR = { x0: 6, x1: 18, z: 12, depth: 1.1 } as const;
/** Two speaker stacks flank the dance floor's north edge. */
export const SPEAKERS: readonly Point[] = [-1, 1].map((s) => ({ x: DANCE_FLOOR.x + s * (DANCE_FLOOR.half + 1.4), z: DANCE_FLOOR.z - DANCE_FLOOR.half + 0.5 }));

/** What a player is doing in the party room; "" is walking about. */
export type Act = "" | "swing1" | "swing2" | "bull" | "pongA" | "pongB" | "draw";
export const ACTS: readonly Act[] = ["swing1", "swing2", "bull", "pongA", "pongB", "draw"];

/** Things a player can walk up to and use. */
export type Thing = "swing1" | "swing2" | "bull" | "pongA" | "pongB" | "draw" | "drink" | "cookie";

interface Spot {
  thing: Thing;
  /** Where the player stands to use it, and how close counts. */
  x: number;
  z: number;
  reach: number;
}

export const SPOTS: readonly Spot[] = [
  { thing: "swing1", x: SWING.seats[0], z: SWING.z + 1.5, reach: 1.6 },
  { thing: "swing2", x: SWING.seats[1], z: SWING.z + 1.5, reach: 1.6 },
  { thing: "bull", x: BULL.x, z: BULL.z, reach: BULL.ring - 0.6 },
  { thing: "pongA", x: TABLE.x - TABLE.halfL - 1, z: TABLE.z, reach: 1.8 },
  { thing: "pongB", x: TABLE.x + TABLE.halfL + 1, z: TABLE.z, reach: 1.8 },
  { thing: "draw", x: DRAW.x, z: DRAW.z + DRAW.halfW + 1, reach: 1.8 },
  { thing: "drink", x: (BAR.x0 + BAR.x1) / 2 - 3, z: BAR.z - BAR.depth / 2 - 1, reach: 3 },
  { thing: "cookie", x: (BAR.x0 + BAR.x1) / 2 + 3, z: BAR.z - BAR.depth / 2 - 1, reach: 3 },
];

/** The closest thing within reach of a standing player, or null. */
export function thingAt(x: number, z: number): Thing | null {
  let best: Spot | null = null;
  let bestD = Infinity;
  for (const s of SPOTS) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d <= s.reach && d < bestD) {
      best = s;
      bestD = d;
    }
  }
  return best?.thing ?? null;
}

/** Where a player is held while doing an act, and which way they face. */
export function actSeat(act: Exclude<Act, "">): { x: number; z: number; ry: number } {
  if (act === "swing1" || act === "swing2") return { x: SWING.seats[act === "swing1" ? 0 : 1], z: SWING.z, ry: 0 };
  if (act === "bull") return { x: BULL.x, z: BULL.z, ry: Math.PI / 2 };
  if (act === "pongA") return { x: TABLE.x - TABLE.halfL - 0.7, z: TABLE.z, ry: Math.PI / 2 };
  if (act === "draw") return { x: DRAW.x, z: DRAW.z + DRAW.halfW + 0.6, ry: Math.PI };
  return { x: TABLE.x + TABLE.halfL + 0.7, z: TABLE.z, ry: (3 * Math.PI) / 2 };
}

/** Where a player steps off an act. */
export function actStep(act: Exclude<Act, "">): Point {
  if (act === "swing1" || act === "swing2") return { x: SWING.seats[act === "swing1" ? 0 : 1], z: SWING.z + 2 };
  if (act === "bull") return { x: BULL.x + BULL.body + 1.2, z: BULL.z };
  const s = SPOTS.find((q) => q.thing === act)!;
  return { x: s.x, z: s.z };
}

// Solid furniture, as circles and boxes on the floor plan.
const CIRCLES: readonly [Point, number][] = [
  [{ x: SWING.x - SWING.postX, z: SWING.z }, 0.35],
  [{ x: SWING.x + SWING.postX, z: SWING.z }, 0.35],
  [{ x: BULL.x, z: BULL.z }, BULL.body],
];
const BOXES: readonly { x0: number; x1: number; z0: number; z1: number }[] = [
  { x0: TABLE.x - TABLE.halfL, x1: TABLE.x + TABLE.halfL, z0: TABLE.z - TABLE.halfW, z1: TABLE.z + TABLE.halfW },
  { x0: DRAW.x - DRAW.halfL, x1: DRAW.x + DRAW.halfL, z0: DRAW.z - DRAW.halfW, z1: DRAW.z + DRAW.halfW },
  { x0: BAR.x0, x1: BAR.x1, z0: BAR.z - BAR.depth / 2, z1: BAR.z + BAR.depth / 2 },
  ...SPEAKERS.map((q) => ({ x0: q.x - 0.5, x1: q.x + 0.5, z0: q.z - 0.45, z1: q.z + 0.45 })),
];

export function clampToParty(x: number, z: number): Point {
  const mx = PARTY.halfW - PLAYER_RADIUS;
  const mz = PARTY.halfD - PLAYER_RADIUS;
  return { x: Math.min(mx, Math.max(-mx, x)), z: Math.min(mz, Math.max(-mz, z)) };
}

/** The party room's movement rule, shared by server and client like resolveMove in the lobby. */
export function resolvePartyMove(x: number, z: number, others: readonly Point[]): Point {
  let p = clampToParty(x, z);
  for (const b of BOXES) {
    const x0 = b.x0 - PLAYER_RADIUS;
    const x1 = b.x1 + PLAYER_RADIUS;
    const z0 = b.z0 - PLAYER_RADIUS;
    const z1 = b.z1 + PLAYER_RADIUS;
    if (p.x <= x0 || p.x >= x1 || p.z <= z0 || p.z >= z1) continue;
    // Push out through the nearest side.
    const out = [
      { d: p.x - x0, q: { x: x0, z: p.z } },
      { d: x1 - p.x, q: { x: x1, z: p.z } },
      { d: p.z - z0, q: { x: p.x, z: z0 } },
      { d: z1 - p.z, q: { x: p.x, z: z1 } },
    ].sort((a, c) => a.d - c.d)[0].q;
    p = clampToParty(out.x, out.z);
  }
  const solids: [Point, number][] = [
    ...CIRCLES.map(([q, r]): [Point, number] => [q, r + PLAYER_RADIUS]),
    ...others.map((q): [Point, number] => [q, PLAYER_RADIUS * 2]),
  ];
  for (const [q, minDist] of solids) {
    const dx = p.x - q.x;
    const dz = p.z - q.z;
    const d = Math.hypot(dx, dz);
    if (d >= minDist) continue;
    const nx = d > 1e-6 ? dx / d : 1;
    const nz = d > 1e-6 ? dz / d : 0;
    p = clampToParty(q.x + nx * minDist, q.z + nz * minDist);
  }
  return p;
}

// Timings shared by the server rules and the client's drawing.
/** A drink makes a player dizzy for this long; a magic cookie brings the bunnies and dodos for this long. */
export const DRINK_MS = 30_000;
export const COOKIE_MS = 40_000;
/** Buzz bits on a player: 1 had a drink, 2 ate a magic cookie. */
export const BUZZ_DRINK = 1;
export const BUZZ_COOKIE = 2;
/**
 * The bull ride is a balance game. The rider's own screen runs the balance (stepBalance) and says when they fall;
 * the server ends a ride that goes quiet for BULL_SILENT_MS (a closed or frozen tab) and calls the bull tamed at BULL_MAX_MS.
 */
export const BULL_MAX_MS = 120_000;
export const BULL_SILENT_MS = 3000;
/** The rider's screen reports its lean about this often, so everyone sees them sway. */
export const LEAN_EVERY_MS = 100;
/** Swing: each Pump press swings the seat higher, up to SWING_MAX radians each way; an unpumped swing dies down. */
export const SWING_PUMP = 0.16;
export const SWING_MAX = 1.35;
export const SWING_DECAY_MS = 14_000;
export const SWING_PUMP_COOLDOWN_MS = 200;
/** One full swing there and back. */
export const SWING_PERIOD_MS = 4400;
/** Ping pong: a ball flies end to end in SERVE_MS, a little faster after each return; the first to 7 wins. */
export const SERVE_MS = 1400;
export const MIN_FLIGHT_MS = 650;
export const SPEEDUP = 0.93;
/** A hit counts from halfway through the ball's flight to this long after it reaches your end. */
export const HIT_EARLY = 0.5;
export const HIT_LATE_MS = 350;
export const SERVE_WAIT_MS = 1200;
export const WIN_SCORE = 7;

// The bull's shaking and the rider's balance. Both depend only on seconds into the ride and the ride's start time
// (its seed), so every screen draws the same bull and the rider's screen can run the balance without waiting for the server.

/** Gravity tips a leaning rider further; the bull's push knocks them; the rider's lean input fights back; drag calms. */
export const BALANCE = { gravity: 1.5, push: 3, control: 4, drag: 1.5 } as const;
/** How hard the bull shakes: gentle at first, then stronger every second, with no ceiling. */
export function bullStrength(sec: number): number {
  return 0.15 + Math.max(0, sec) / 18;
}
/** The bull's rhythm speeds up from 1x to 2x over its first 40 s; this is how far through its rhythm it has come. */
function bullPhase(sec: number): number {
  const ramp = 40;
  const k = 1 / ramp;
  const t = Math.max(0, sec);
  return t < ramp ? t + (k * t * t) / 2 : ramp + (k * ramp * ramp) / 2 + 2 * (t - ramp);
}
/** Three phase offsets from the ride's seed, so each ride shakes in its own pattern. */
function bullOffsets(seed: number): [number, number, number] {
  let h = Math.floor(Math.abs(seed)) % 2147483647 || 1;
  const next = () => (h = (h * 48271) % 2147483647) / 2147483647;
  return [next() * Math.PI * 2, next() * Math.PI * 2, next() * Math.PI * 2];
}
/** The bull's sideways push on its rider at `sec` seconds into the ride; it grows with bullStrength. */
export function bullPush(sec: number, seed: number): number {
  const [a, b, c] = bullOffsets(seed);
  const p = bullPhase(sec);
  return bullStrength(sec) * (0.6 * Math.sin(1.3 * p + a) + 0.4 * Math.sin(2.3 * p + b) + 0.2 * Math.sin(4.1 * p + c));
}
/** How the bull's body moves: it rolls against its push, rears and bucks. Radians and metres. */
export function bullMotion(sec: number, seed: number): { roll: number; pitch: number; lift: number; yaw: number } {
  const s = Math.min(1.6, bullStrength(sec));
  const p = bullPhase(sec);
  const [, , c] = bullOffsets(seed);
  const buck = Math.sin(3.2 * p + c);
  return {
    roll: Math.max(-0.6, Math.min(0.6, -0.3 * bullPush(sec, seed))),
    pitch: 0.22 * s * buck,
    lift: 0.22 * s * Math.abs(buck),
    yaw: 0.3 * s * Math.sin(0.9 * p + c),
  };
}
/** A rider's balance: `lean` is -1 (fallen to the left) to 1 (fallen to the right), and how fast it is changing. */
export interface Balance {
  lean: number;
  vel: number;
}
/** A rider falls off once their lean reaches this far either way. */
export const FALL_AT = 1;
/**
 * Moves the balance on by `dt` seconds, `sec` seconds into the ride, with the rider pressing `input` (-1 left to 1 right).
 * Small fixed steps keep it the same at any frame rate.
 */
export function stepBalance(b: Balance, input: number, sec: number, seed: number, dt: number): Balance {
  const u = Math.max(-1, Math.min(1, input));
  let { lean, vel } = b;
  const steps = Math.max(1, Math.ceil(dt * 120));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const t = sec - dt + (i + 1) * h;
    const acc = BALANCE.gravity * lean + BALANCE.push * bullPush(t, seed) + BALANCE.control * u - BALANCE.drag * vel;
    vel += acc * h;
    lean += vel * h;
  }
  return { lean, vel };
}

// Draw it: one player draws a secret word at the table; the others guess it in the chat.
export const DRAW_WORDS = [
  "cat", "house", "pizza", "rocket", "banana", "guitar", "sun", "tree", "fish", "car", "bicycle", "robot", "dragon",
  "elephant", "umbrella", "snowman", "airplane", "glasses", "phone", "castle", "flower", "ice cream", "train", "spider",
  "ghost", "cake", "rainbow", "boat", "apple", "clock", "crown", "dinosaur", "giraffe", "lamp", "moon", "octopus",
  "penguin", "rabbit", "shark", "star", "tent", "volcano", "whale", "key", "ladder", "mushroom", "pineapple", "snail",
  "turtle", "hamburger", "butterfly", "camera", "cactus", "hat", "kite", "lighthouse", "mermaid", "pirate", "unicorn",
] as const;
/** The board's drawing is 1000 by 1000 units across its 16:9 face; each ink piece is a colour index then x,y pairs. */
export const INK_SCALE = 1000;
export const INK_COLORS = ["#1b1b24", "#ff3b5c", "#2f7cff", "#1fae5b", "#ffb21f", "#a64dff", "#ffffff"] as const;
/** The last colour is white, an eraser on the white board. Points per piece and per round are capped. */
export const INK_PIECE_POINTS = 60;
export const INK_ROUND_POINTS = 8000;
/** Letters shown as blanks, so guessers know how long the word is: "ice cream" is "_ _ _   _ _ _ _ _". */
export function wordBlanks(word: string): string {
  return word
    .split(" ")
    .map((w) => Array.from(w, () => "_").join(" "))
    .join("   ");
}
/** A guess counts when the word appears in it as whole words, ignoring case and punctuation: "is it a cat?" guesses cat. */
export function guessMatches(guess: string, word: string): boolean {
  const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  const w = norm(word);
  return w.trim().length > 0 && norm(guess).includes(w);
}

/** The party room's live state, sent with each lobby update. */
export interface PartySummary {
  /** Server clock, so clients can place the ball where the server has it. */
  now: number;
  /** Ride start of the current bull rider, 0 when nobody rides. */
  bull: number;
  /** Longest ride so far, in ms, and who rode it. */
  best: number;
  bestBy: string;
  /** Last finished ride: a change of n means someone was just thrown off. */
  ride: { n: number; by: number; name: string; ms: number };
  /** Ping pong: scores, the ball (from side 0 = A, 1 = B, hit at server time `at`, flight `dur` ms), and last winner. */
  pong: { a: number; b: number; from: 0 | 1; at: number; dur: number; on: boolean; win: { n: number; name: string } };
  /** How high each swing is swinging, in radians each way. */
  swing: [number, number];
  /** Draw it: who is drawing (empty when nobody), blanks for the word, and the last word shown to everyone. */
  draw: { by: string; blanks: string; last: { n: number; word: string; by: string; guessedBy: string } };
}
