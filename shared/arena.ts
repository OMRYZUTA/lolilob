// The arena's shared rules: tuning comes from arena.json, movement collisions are run by both sides.
import tuning from "./arena.json" with { type: "json" };
import type { Point } from "./layout.ts";

export const T = tuning;
export type Team = "blue" | "orange";
export const TEAMS: readonly Team[] = ["blue", "orange"];

/** Blue plays on the Lisbon (west) side, Orange on the Tel Aviv (east) side. */
export function homeOf(team: Team): Point {
  return { x: team === "blue" ? -T.home.x : T.home.x, z: 0 };
}
export function otherTeam(team: Team): Team {
  return team === "blue" ? "orange" : "blue";
}
/** Which team's half a point is on. */
export function sideOf(x: number): Team {
  return x < 0 ? "blue" : "orange";
}

export const CRATES: readonly Point[] = T.crates.spots.map(([x, z]) => ({ x, z }));
export const PILLARS: readonly Point[] = T.pillars.spots.map(([x, z]) => ({ x, z }));
export const PITS: readonly Point[] = T.pits.spots.map(([x, z]) => ({ x, z }));

/** A player on the ground whose centre is over a pit falls in; a jumping player sails over. */
export function inPit(x: number, z: number): boolean {
  return PITS.some((q) => Math.hypot(x - q.x, z - q.z) < T.pits.radius);
}

export type Status = 0 | 1 | 2 | 3; // free, netted, slipping, fallen into a pit

export interface ArenaPlayer {
  id: number;
  name: string;
  hue: number;
  /** The player's hair style from the lobby, an index into HAIR_STYLES. */
  hair: number;
  team: Team;
  x: number;
  z: number;
  ry: number;
  st: Status;
  /** Dashing right now. */
  dash: boolean;
  /** Carries the other team's flag. */
  flag: boolean;
  /** Nets and bananas come only from crates. */
  nets: number;
  bananas: number;
  /** In the air: nets, bananas, peels and pits miss a jumping player. */
  air: boolean;
  /** Counts jumps so every client replays the hop once. */
  jumps: number;
  /** Bumped by every slip or net so the client can replay a hit animation. */
  hits: number;
  /** Counts dances; a change makes everyone play the move named by `danceMove` once. */
  dance: number;
  danceMove: number;
}

export interface ArenaSnapshot {
  t: "arena";
  phase: "waiting" | "countdown" | "play" | "over";
  /** Milliseconds left in the phase (match clock while playing). */
  left: number;
  score: Record<Team, number>;
  players: ArenaPlayer[];
  flags: { team: Team; x: number; z: number; carrier: number; away: boolean }[];
  nets: { id: number; x: number; z: number; ry: number }[];
  /** Bananas in the air, with where they will land and how long they have flown. */
  lobs: { id: number; sx: number; sz: number; x: number; z: number; age: number; total: number }[];
  peels: { id: number; x: number; z: number }[];
  crates: boolean[];
  /** Filled when phase is "over". */
  result?: ArenaResult;
}

export interface ArenaResult {
  winner: Team | "draw";
  awards: { key: "runner" | "net" | "banana" | "slippery"; title: string; player: number; name: string; count: number }[];
}

export type ArenaEvent =
  | { t: "ev"; k: "capture"; team: Team; by: number }
  | { t: "ev"; k: "flag-taken" | "flag-dropped" | "flag-returned"; team: Team; by: number }
  | { t: "ev"; k: "net" | "slip"; target: number; by: number }
  | { t: "ev"; k: "fall" | "dodge"; target: number }
  | { t: "ev"; k: "throw"; kind: "net" | "banana"; by: number };

export interface ArenaSummary {
  phase: ArenaSnapshot["phase"];
  players: number;
  blue: number;
  orange: number;
}

/** Stay in the arena, outside pillars and outside other players. */
export function resolveArenaMove(x: number, z: number, others: readonly Point[]): Point {
  const clamp = (px: number, pz: number): Point => {
    const mx = T.room.halfW - T.player.radius;
    const mz = T.room.halfD - T.player.radius;
    return { x: Math.min(mx, Math.max(-mx, px)), z: Math.min(mz, Math.max(-mz, pz)) };
  };
  let p = clamp(x, z);
  const solids: [Point, number][] = [
    ...PILLARS.map((q): [Point, number] => [q, T.pillars.radius + T.player.radius]),
    ...others.map((q): [Point, number] => [q, T.player.radius * 2]),
  ];
  for (const [q, minDist] of solids) {
    const dx = p.x - q.x;
    const dz = p.z - q.z;
    const d = Math.hypot(dx, dz);
    if (d >= minDist) continue;
    const nx = d > 1e-6 ? dx / d : 1;
    const nz = d > 1e-6 ? dz / d : 0;
    p = clamp(q.x + nx * minDist, q.z + nz * minDist);
  }
  return p;
}
