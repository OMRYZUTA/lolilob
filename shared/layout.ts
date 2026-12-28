// World layout shared by server (bounds, speed) and client (rendering).
// Units are metres; x runs west to east, z runs north (negative) to south.
export const ROOM = { halfW: 18, halfD: 10, wallH: 6 } as const;

export const PLAYER_RADIUS = 0.5;
export const PLAYER_SPEED = 5; // metres per second at full stick
export const SPAWN = { x: 0, z: 7 } as const;

export const MAX_PLAYERS = 32;
export const NAME_MAX = 16;

export type Country = "Portugal" | "Israel";

export interface CityFrame {
  id: string;
  name: string;
  country: Country;
  /** Centre of the window along the north wall. */
  x: number;
  photo: string;
  /** The only machine-read credit; shown under the photo in the game and listed in CREDITS.md. */
  credit: string;
  /**
   * The room behind the window. "sphere" is a full 360 equirectangular photo. "wall" is a flat photo on a
   * curved screen inside a sky dome, used where no free-license 360 photo exists.
   */
  room: { kind: "sphere" | "wall"; image: string; credit: string };
  /** The city's best-known sites, hung around the viewer inside its room; credits are also listed in CREDITS.md. */
  sites: readonly Site[];
}

export interface Site {
  name: string;
  image: string;
  credit: string;
}

/** Each city is a big open window in the north wall: width, height, sill height and centre height in metres. */
export const FRAME = { w: 4.4, h: 3.2, sill: 0.75, y: 0.75 + 3.2 / 2 } as const;

export const CITIES: readonly CityFrame[] = [
  { id: "lisbon", name: "Lisbon", country: "Portugal", x: -14.5, photo: "/photos/lisbon.jpg", credit: "Berthold Werner, CC BY-SA 4.0", room: { kind: "sphere", image: "/rooms/lisbon.jpg", credit: "Retinafunk (Chiado), CC BY-SA 2.0" }, sites: [{ name: "Belém Tower", image: "/sites/lisbon-belem-tower.jpg", credit: "Berthold Werner, CC BY-SA 4.0" }, { name: "Jerónimos Monastery", image: "/sites/lisbon-jeronimos.jpg", credit: "Vitor Oliveira, CC BY 2.0" }, { name: "São Jorge Castle", image: "/sites/lisbon-sao-jorge.jpg", credit: "Jakub Hałun, CC BY 4.0" }] },
  { id: "porto", name: "Porto", country: "Portugal", x: -9, photo: "/photos/porto.jpg", credit: "Thomas Dahlstrøm Nielsen, CC BY-SA 4.0", room: { kind: "sphere", image: "/rooms/porto.jpg", credit: "skfd via Mapillary, CC BY-SA 4.0" }, sites: [{ name: "Dom Luís I Bridge", image: "/sites/porto-dom-luis.jpg", credit: "Diego Delso, CC BY-SA 4.0" }, { name: "Clérigos Tower", image: "/sites/porto-clerigos.jpg", credit: "Alvesgaspar, CC BY-SA 4.0" }, { name: "Livraria Lello", image: "/sites/porto-lello.jpg", credit: "Sara Silva, CC BY-SA 3.0" }] },
  { id: "tel-aviv", name: "Tel Aviv", country: "Israel", x: 3.5, photo: "/photos/tel-aviv.jpg", credit: "Ynhockey, CC BY-SA 4.0", room: { kind: "wall", image: "/photos/tel-aviv.jpg", credit: "Ynhockey, CC BY-SA 4.0" }, sites: [{ name: "Old Jaffa", image: "/sites/tel-aviv-jaffa.jpg", credit: "TMorata, CC BY-SA 4.0" }, { name: "Beach promenade", image: "/sites/tel-aviv-promenade.jpg", credit: "israeltourism, CC BY-SA 2.0" }, { name: "White City (Bauhaus)", image: "/sites/tel-aviv-white-city.jpg", credit: "andynash, CC BY-SA 2.0" }] },
  { id: "bnei-brak", name: "Bnei Brak", country: "Israel", x: 9, photo: "/photos/bnei-brak.jpg", credit: "Ynhockey, CC BY-SA 4.0", room: { kind: "wall", image: "/photos/bnei-brak.jpg", credit: "Ynhockey, CC BY-SA 4.0" }, sites: [{ name: "Ponevezh Yeshiva", image: "/sites/bnei-brak-ponevezh.jpg", credit: "Dr. Avishai Teicher, CC BY 2.5" }, { name: "Rabbi Akiva Street", image: "/sites/bnei-brak-rabbi-akiva.jpg", credit: "Ken Walton, CC BY 2.0" }, { name: "Great Synagogue", image: "/sites/bnei-brak-great-synagogue.jpg", credit: "Dr. Avishai Teicher, CC BY 2.5" }] },
  { id: "kiryat-ono", name: "Kiryat Ono", country: "Israel", x: 14.5, photo: "/photos/kiryat-ono.jpg", credit: "Chenspec, CC BY-SA 4.0", room: { kind: "wall", image: "/photos/kiryat-ono.jpg", credit: "Chenspec, CC BY-SA 4.0" }, sites: [{ name: "Ono Academic College", image: "/sites/kiryat-ono-college.jpg", credit: "שי אשכזי, CC BY-SA 4.0" }, { name: "Yona Wallach Sculpture Garden", image: "/sites/kiryat-ono-sculpture-garden.jpg", credit: "Dr. Avishai Teicher, CC BY 2.5" }, { name: "Water tower", image: "/sites/kiryat-ono-water-tower.jpg", credit: "Dr. Avishai Teicher, CC BY 2.5" }] },
];

// Pots stand on the floor and block walking; the client draws them from this list.
export const PLANT_RADIUS = 0.5;
export const PLANTS: readonly { x: number; z: number }[] = [
  { x: -ROOM.halfW + 1, z: -ROOM.halfD + 1 },
  { x: ROOM.halfW - 1, z: -ROOM.halfD + 1 },
  { x: -ROOM.halfW + 1, z: ROOM.halfD - 1 },
  { x: ROOM.halfW - 1, z: ROOM.halfD - 1 },
  { x: -1, z: -ROOM.halfD + 1.2 },
];

export interface Point {
  x: number;
  z: number;
}

/**
 * The one movement rule shared by server and client: stay inside the room, stand outside plants and
 * outside other players. Both sides run this so a player is never pulled back by the server for walking
 * into something it also saw.
 */
export function resolveMove(x: number, z: number, others: readonly Point[]): Point {
  let p = clampToRoom(x, z);
  const solids: [Point, number][] = [
    ...PLANTS.map((q): [Point, number] => [q, PLANT_RADIUS + PLAYER_RADIUS]),
    ...others.map((q): [Point, number] => [q, PLAYER_RADIUS * 2]),
  ];
  for (const [q, minDist] of solids) {
    const dx = p.x - q.x;
    const dz = p.z - q.z;
    const d = Math.hypot(dx, dz);
    if (d >= minDist) continue;
    // Standing exactly on a solid has no direction to be pushed in; pick one.
    const nx = d > 1e-6 ? dx / d : 1;
    const nz = d > 1e-6 ? dz / d : 0;
    p = clampToRoom(q.x + nx * minDist, q.z + nz * minDist);
  }
  return p;
}

/** First free spot on rows facing the photo wall, so late arrivals never stack on one another. */
export function findSpawn(others: readonly Point[]): Point {
  for (let k = 0; k < 200; k++) {
    // Columns fan out from the centre: 0, +1, -1, +2, -2 ...
    const i = k % 9;
    const col = i === 0 ? 0 : i % 2 === 1 ? (i + 1) / 2 : -i / 2;
    const p = clampToRoom(SPAWN.x + col * 1.2, SPAWN.z - Math.floor(k / 9) * 1.2);
    const free =
      !PLANTS.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < PLANT_RADIUS + PLAYER_RADIUS) &&
      !others.some((q) => Math.hypot(p.x - q.x, p.z - q.z) < PLAYER_RADIUS * 2);
    if (free) return p;
  }
  return { x: SPAWN.x, z: SPAWN.z };
}

export function clampToRoom(x: number, z: number): { x: number; z: number } {
  const mx = ROOM.halfW - PLAYER_RADIUS;
  const mz = ROOM.halfD - PLAYER_RADIUS;
  return { x: Math.min(mx, Math.max(-mx, x)), z: Math.min(mz, Math.max(-mz, z)) };
}

/** The arena gate stands in the east wall; walking into this zone enters the flags arena. */
export const GATE = { x: ROOM.halfW - 0.4, z: 0, halfWidth: 1.6, zoneX: ROOM.halfW - 1.3 } as const;
/** Where a player stands after leaving the arena: just inside the room, facing west. */
export const GATE_EXIT = { x: GATE.zoneX - 2.2, z: 0, ry: (3 * Math.PI) / 2 } as const;
export function inGateZone(x: number, z: number): boolean {
  return x >= GATE.zoneX && Math.abs(z - GATE.z) <= GATE.halfWidth;
}

/** How close to a window (along the wall, and out from it) a player must stand to jump into its room. */
export const DOOR = { halfWidth: FRAME.w / 2 + 0.5, reach: 3.5 } as const;

/** The city whose window the player stands in front of, or null. */
export function doorAt(x: number, z: number): CityFrame | null {
  if (z - -ROOM.halfD > DOOR.reach) return null;
  return CITIES.find((c) => Math.abs(x - c.x) <= DOOR.halfWidth) ?? null;
}

/** Keys that leave a room (Q, Backspace, U, Escape); gamepad B is handled by the client. */
export const EXIT_KEYS: readonly string[] = ["KeyQ", "Backspace", "KeyU", "Escape"];
