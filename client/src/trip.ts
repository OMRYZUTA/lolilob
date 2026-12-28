import * as THREE from "three";
import { BUZZ_COOKIE, BUZZ_DRINK } from "../../shared/party.ts";

// What a buzzed player sees: bunnies and dodos come hopping in from afar and jump around them.
// Only the player who had the drink or cookie sees them; everyone else sees that player sway.

const lambert = (color: number) => new THREE.MeshLambertMaterial({ color });
const sphere = new THREE.SphereGeometry(1, 14, 10);
const cone = new THREE.ConeGeometry(1, 1, 10);
const leg = new THREE.CylinderGeometry(0.03, 0.03, 0.28, 6);

function blob(mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(sphere, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  return m;
}

const eye = lambert(0x1b1b1b);
const pink = lambert(0xff9fb5);
const white = lambert(0xffffff);
const beakMat = lambert(0xd8c25a);
const dodoHead = lambert(0xd9d4c7);
const dodoTail = lambert(0xf5f1e6);

/** A round bunny facing +z, about half a metre tall, with long ears. Returns the group and its body material. */
function bunny(color: number): { g: THREE.Group; body: THREE.MeshLambertMaterial } {
  const body = lambert(color);
  const g = new THREE.Group();
  g.add(blob(body, 0.26, 0.24, 0.32, 0, 0.24, 0));
  g.add(blob(body, 0.17, 0.16, 0.17, 0, 0.46, 0.22));
  for (const s of [-1, 1]) {
    const ear = blob(body, 0.05, 0.2, 0.035, s * 0.07, 0.7, 0.18);
    ear.rotation.z = s * -0.2;
    g.add(ear);
    const inner = blob(pink, 0.03, 0.15, 0.02, s * 0.07, 0.7, 0.2);
    inner.rotation.z = s * -0.2;
    g.add(inner);
    g.add(blob(eye, 0.028, 0.028, 0.028, s * 0.08, 0.5, 0.36));
  }
  g.add(blob(pink, 0.03, 0.025, 0.025, 0, 0.45, 0.39));
  g.add(blob(white, 0.08, 0.08, 0.08, 0, 0.26, -0.33));
  return { g, body };
}

/** A plump dodo facing +z, about 0.8 m tall, with its big hooked beak. */
function dodo(color: number): { g: THREE.Group; body: THREE.MeshLambertMaterial } {
  const body = lambert(color);
  const g = new THREE.Group();
  g.add(blob(body, 0.34, 0.32, 0.4, 0, 0.5, 0));
  g.add(blob(body, 0.12, 0.2, 0.12, 0, 0.78, 0.22));
  g.add(blob(dodoHead, 0.17, 0.16, 0.17, 0, 0.95, 0.28));
  const beak = new THREE.Mesh(cone, beakMat);
  beak.scale.set(0.08, 0.3, 0.08);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 0.92, 0.55);
  g.add(beak);
  g.add(blob(beakMat, 0.07, 0.06, 0.07, 0, 0.87, 0.68));
  for (const s of [-1, 1]) {
    g.add(blob(eye, 0.03, 0.03, 0.03, s * 0.1, 1.0, 0.38));
    const wing = blob(body, 0.06, 0.14, 0.2, s * 0.33, 0.55, -0.02);
    wing.rotation.z = s * 0.4;
    g.add(wing);
    const l = new THREE.Mesh(leg, beakMat);
    l.position.set(s * 0.12, 0.14, 0.04);
    g.add(l);
  }
  for (const [x, y] of [[0, 0.72], [-0.08, 0.66], [0.08, 0.66]]) g.add(blob(dodoTail, 0.07, 0.07, 0.1, x, y, -0.42));
  return { g, body };
}

const BUNNY_COLORS = [0xffffff, 0xf2e3cf, 0xc9a27e, 0xb8b8c0, 0x8a6a4f];
const DODO_COLORS = [0x8a94a6, 0x7a8597, 0x9aa3b5];

interface Critter {
  g: THREE.Group;
  body: THREE.MeshLambertMaterial;
  base: THREE.Color;
  kind: "bunny" | "dodo";
  size: number;
  x: number;
  z: number;
  /** Current hop: from, to, when it started and how long it lasts. */
  fx: number;
  fz: number;
  hx: number;
  hz: number;
  t0: number;
  dur: number;
  height: number;
  /** Where around the player it is heading (an offset from the player). */
  ox: number;
  oz: number;
  leaving: boolean;
  flip: boolean;
  hue: number;
}

interface Bounds {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export class Trip {
  private critters: Critter[] = [];
  private made = 0;
  private room: Bounds = { x0: -Infinity, x1: Infinity, z0: -Infinity, z1: Infinity };

  constructor(private scene: THREE.Scene) {}

  /** How many bunnies and dodos are hopping about right now. */
  get count(): { bunnies: number; dodos: number } {
    let bunnies = 0;
    let dodos = 0;
    for (const c of this.critters) if (!c.leaving) c.kind === "bunny" ? bunnies++ : dodos++;
    return { bunnies, dodos };
  }

  /**
   * `center` is the player's world position, `buzz` their buzz bits, and `room` the floor they stand in:
   * the creatures come in from its walls and stay inside it.
   */
  update(t: number, center: THREE.Vector3, buzz: number, room: Bounds): void {
    this.room = room;
    const cookie = (buzz & BUZZ_COOKIE) !== 0;
    const want = cookie ? 26 : buzz & BUZZ_DRINK ? 10 : 0;
    const staying = this.critters.filter((c) => !c.leaving);
    for (let i = staying.length; i < want; i++) this.spawn(t, center, cookie);
    for (let i = want; i < staying.length; i++) {
      const c = staying[i];
      c.leaving = true;
      const a = Math.atan2(c.z - center.z, c.x - center.x);
      c.ox = Math.cos(a) * 40;
      c.oz = Math.sin(a) * 40;
    }

    for (const c of [...this.critters]) {
      // The player went through a door: those left behind are gone, the rest follow into the new room.
      if (Math.hypot(c.x - center.x, c.z - center.z) > 60) {
        this.remove(c);
        continue;
      }
      let u = (t - c.t0) / c.dur;
      if (u >= 1) {
        c.x = c.hx;
        c.z = c.hz;
        if (c.leaving && Math.hypot(c.x - center.x, c.z - center.z) > 24) {
          this.remove(c);
          continue;
        }
        this.nextHop(c, t, center);
        u = 0;
      }
      const x = c.fx + (c.hx - c.fx) * u;
      const z = c.fz + (c.hz - c.fz) * u;
      const y = Math.sin(Math.PI * u) * c.height;
      c.g.position.set(x, center.y + y, z);
      c.g.rotation.y = Math.atan2(c.hx - c.fx, c.hz - c.fz);
      // Squash on landing, stretch in the air.
      const s = c.size * (1 + 0.18 * Math.sin(Math.PI * u) - (u < 0.12 ? 0.15 * (1 - u / 0.12) : 0));
      c.g.scale.set(c.size, s, c.size);
      c.g.rotation.x = c.flip ? u * Math.PI * 2 : 0;
      if (cookie) c.body.color.setHSL(((c.hue + t * 0.25) % 1 + 1) % 1, 0.85, 0.62);
      else c.body.color.copy(c.base);
    }
  }

  private spawn(t: number, center: THREE.Vector3, cookie: boolean): void {
    const kind = this.made++ % 3 === 2 ? "dodo" : "bunny";
    const color = kind === "bunny" ? BUNNY_COLORS[this.made % BUNNY_COLORS.length] : DODO_COLORS[this.made % DODO_COLORS.length];
    const { g, body } = kind === "bunny" ? bunny(color) : dodo(color);
    const a = Math.random() * Math.PI * 2;
    const r = 14 + Math.random() * 8;
    const c: Critter = {
      g,
      body,
      base: new THREE.Color(color),
      kind,
      size: cookie ? 0.8 + Math.random() * Math.random() * 2.6 : 0.9 + Math.random() * 0.4,
      x: Math.min(this.room.x1, Math.max(this.room.x0, center.x + Math.cos(a) * r)),
      z: Math.min(this.room.z1, Math.max(this.room.z0, center.z + Math.sin(a) * r)),
      fx: 0,
      fz: 0,
      hx: 0,
      hz: 0,
      t0: t - Math.random(),
      dur: 0,
      height: 0,
      ox: 0,
      oz: 0,
      leaving: false,
      flip: false,
      hue: Math.random(),
    };
    c.hx = c.x;
    c.hz = c.z;
    this.pickSpot(c);
    this.nextHop(c, t, center);
    // Stagger arrivals so they keep coming instead of landing as one wave.
    c.t0 = t + Math.random() * 1.5;
    this.scene.add(g);
    this.critters.push(c);
  }

  private pickSpot(c: Critter): void {
    const a = Math.random() * Math.PI * 2;
    const r = 2 + Math.random() * 5;
    c.ox = Math.cos(a) * r;
    c.oz = Math.sin(a) * r;
  }

  private nextHop(c: Critter, t: number, center: THREE.Vector3): void {
    // Leaving ones may hop out through the walls; the rest stay in the room.
    const r = this.room;
    const tx = c.leaving ? center.x + c.ox : Math.min(r.x1, Math.max(r.x0, center.x + c.ox));
    const tz = c.leaving ? center.z + c.oz : Math.min(r.z1, Math.max(r.z0, center.z + c.oz));
    const dx = tx - c.x;
    const dz = tz - c.z;
    const d = Math.hypot(dx, dz);
    const far = d > 6;
    // Long bounding hops while coming in from afar, small happy hops once around the player.
    const step = Math.min(d, (c.kind === "bunny" ? 1.1 : 0.8) * c.size * (far ? 1.8 : 1));
    if (d < 0.4 && !c.leaving) this.pickSpot(c);
    c.fx = c.x;
    c.fz = c.z;
    c.hx = d > 1e-3 ? c.x + (dx / d) * step : c.x;
    c.hz = d > 1e-3 ? c.z + (dz / d) * step : c.z;
    c.t0 = t;
    c.dur = (c.kind === "bunny" ? 0.42 : 0.6) * Math.sqrt(c.size) * (0.85 + Math.random() * 0.3);
    c.height = (c.kind === "bunny" ? 0.55 : 0.35) * c.size * (0.7 + Math.random() * 0.6) * (step < 0.2 ? 0.5 : 1);
    c.flip = c.kind === "bunny" && c.size > 1.4 && Math.random() < 0.15;
    if (Math.random() < 0.25 && !c.leaving) this.pickSpot(c);
  }

  private remove(c: Critter): void {
    this.scene.remove(c.g);
    c.body.dispose();
    this.critters.splice(this.critters.indexOf(c), 1);
  }
}
