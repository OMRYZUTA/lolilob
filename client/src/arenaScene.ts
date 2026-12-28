import * as THREE from "three";
import { PILLARS, PITS, T, TEAMS, homeOf, type Team } from "../../shared/arena.ts";

export const TEAM_HUE: Record<Team, number> = { blue: 212, orange: 26 };
export const TEAM_COLOR: Record<Team, number> = { blue: 0x2f7bff, orange: 0xff8a1f };
export const TEAM_NAME: Record<Team, string> = { blue: "Blue", orange: "Orange" };

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function floatingText(text: string, color = "#fff"): THREE.Sprite {
  const tex = canvasTex(320, 96, (g) => {
    g.font = "800 60px system-ui, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.lineJoin = "round";
    g.lineWidth = 12;
    g.strokeStyle = "rgba(43,33,64,.9)";
    g.strokeText(text, 160, 50, 300);
    g.fillStyle = color;
    g.fillText(text, 160, 50, 300);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(3, 0.9, 1);
  s.renderOrder = 20;
  return s;
}

export function makeBanana(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffe135 });
  const body = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.07, 8, 16, Math.PI * 0.85), mat);
  body.rotation.z = Math.PI * 0.075;
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), new THREE.MeshLambertMaterial({ color: 0x5b3a1e }));
  tip.position.set(0.28, 0, 0);
  g.add(body, tip);
  return g;
}

export function makePeel(): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffd60a, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const petal = new THREE.Mesh(new THREE.CircleGeometry(0.26, 12, 0, Math.PI * 0.7), mat);
    petal.rotation.x = -Math.PI / 2 + 0.25;
    petal.rotation.z = (i / 4) * Math.PI * 2;
    petal.position.y = 0.04;
    g.add(petal);
  }
  const stem = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), new THREE.MeshLambertMaterial({ color: 0x7a5a1e }));
  stem.position.y = 0.1;
  g.add(stem);
  return g;
}

export function makeNetBall(): THREE.Mesh {
  return new THREE.Mesh(new THREE.IcosahedronGeometry(0.42, 1), new THREE.MeshBasicMaterial({ color: 0xffffff, wireframe: true }));
}

/** Rope cage that drops over a caught player. */
export function makeNetCage(): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.SphereGeometry(0.95, 10, 8),
    new THREE.MeshBasicMaterial({ color: 0xf4f1de, wireframe: true, transparent: true, opacity: 0.9 }),
  );
  m.position.y = 0.95;
  return m;
}

export interface FlagMesh {
  group: THREE.Group;
  cloth: THREE.Mesh;
  beacon: THREE.Mesh;
}

export function makeFlag(team: Team): FlagMesh {
  const group = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.6, 8), new THREE.MeshLambertMaterial({ color: 0xeeeeee }));
  pole.position.y = 1.3;
  const geo = new THREE.PlaneGeometry(1.3, 0.85, 10, 4);
  const cloth = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: TEAM_COLOR[team], side: THREE.DoubleSide }));
  cloth.position.set(0.68, 2.15, 0);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshLambertMaterial({ color: 0xffd166 }));
  knob.position.y = 2.65;
  const beacon = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.35, 8, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: TEAM_COLOR[team], transparent: true, opacity: 0.25, depthWrite: false }),
  );
  beacon.position.y = 4;
  group.add(pole, cloth, knob, beacon);
  return { group, cloth, beacon };
}

/** Ripples the cloth as if in a breeze. */
export function waveCloth(f: FlagMesh, t: number): void {
  const pos = f.cloth.geometry.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    pos.setZ(i, Math.sin(x * 4 - t * 6) * 0.08 * (x + 0.65));
  }
  pos.needsUpdate = true;
}

/** Fireworks: rockets climb, then burst into coloured sparks that fall and fade. */
export class Fireworks {
  private live: { pts: THREE.Points; vel: Float32Array; age: number; life: number; rocket: boolean; color: THREE.Color; burstAt: THREE.Vector3 }[] = [];
  constructor(private scene: THREE.Scene) {}

  /** Launches one rocket from (x, z) that bursts about `height` metres up after `delay` seconds. */
  launch(x: number, z: number, color: number, height = 9, delay = 0): void {
    setTimeout(() => this.spawn(new THREE.Vector3(x, 0.2, z), new THREE.Vector3(x + (Math.random() - 0.5) * 2, height + Math.random() * 3, z + (Math.random() - 0.5) * 2), new THREE.Color(color)), delay * 1000);
  }

  private spawn(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color): void {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([from.x, from.y, from.z]), 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xfff3b0, size: 0.45, transparent: true, depthWrite: false }));
    pts.frustumCulled = false;
    this.scene.add(pts);
    const life = 0.55;
    const vel = new Float32Array([(to.x - from.x) / life, (to.y - from.y) / life, (to.z - from.z) / life]);
    this.live.push({ pts, vel, age: 0, life, rocket: true, color, burstAt: to });
  }

  private burst(at: THREE.Vector3, color: THREE.Color): void {
    const n = 90;
    const pos = new Float32Array(n * 3);
    const vel = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      pos.set([at.x, at.y, at.z], i * 3);
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      const sp = 5 + Math.random() * 2.5;
      vel.set([r * Math.cos(a) * sp, u * sp, r * Math.sin(a) * sp], i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ color, size: 0.38, transparent: true, depthWrite: false }));
    pts.frustumCulled = false;
    this.scene.add(pts);
    this.live.push({ pts, vel, age: 0, life: 1.7, rocket: false, color, burstAt: at });
  }

  update(dt: number): void {
    this.live = this.live.filter((f) => {
      f.age += dt;
      const attr = f.pts.geometry.attributes.position as THREE.BufferAttribute;
      const pos = attr.array as Float32Array;
      for (let i = 0; i < pos.length; i += 3) {
        if (!f.rocket) {
          f.vel[i] *= 1 - dt * 1.2;
          f.vel[i + 2] *= 1 - dt * 1.2;
          f.vel[i + 1] -= 6 * dt;
        }
        pos[i] += f.vel[i] * dt;
        pos[i + 1] += f.vel[i + 1] * dt;
        pos[i + 2] += f.vel[i + 2] * dt;
      }
      attr.needsUpdate = true;
      if (!f.rocket) (f.pts.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - (f.age / f.life) ** 2);
      if (f.age < f.life) return true;
      if (f.rocket) this.burst(f.burstAt, f.color);
      this.scene.remove(f.pts);
      f.pts.geometry.dispose();
      (f.pts.material as THREE.Material).dispose();
      return false;
    });
  }

  get count(): number {
    return this.live.length;
  }
}

export function makeCrate(): { group: THREE.Group; fruit: THREE.Group; box: THREE.Mesh } {
  const group = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.7, 1.2), new THREE.MeshLambertMaterial({ color: 0xc58b4a }));
  box.position.y = 0.35;
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.14, 1.24), new THREE.MeshLambertMaterial({ color: 0xffd60a }));
  stripe.position.y = 0.45;
  const fruit = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const b = makeBanana();
    b.scale.setScalar(1.6);
    b.rotation.set(0, (i / 3) * Math.PI * 2, 0);
    b.position.set(Math.cos((i / 3) * Math.PI * 2) * 0.18, 0, Math.sin((i / 3) * Math.PI * 2) * 0.18);
    fruit.add(b);
  }
  const net = makeNetBall();
  net.scale.setScalar(0.6);
  net.position.y = 0.55;
  fruit.add(net);
  fruit.position.y = 1.4;
  group.add(box, stripe, fruit);
  return { group, fruit, box };
}

/** The arena: a long pitch, Lisbon blue on the west half and Tel Aviv orange on the east, with home rings, pillars and banana crates. */
export function buildArenaScene(): THREE.Scene {
  const W = T.room.halfW;
  const D = T.room.halfD;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fd8ff);
  scene.fog = new THREE.Fog(0x9fd8ff, 40, 90);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xd9c7a8, 1.7));
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.5);
  sun.position.set(-8, 16, 10);
  scene.add(sun);

  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshLambertMaterial({ color: 0x7fcf8a }));
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.05;
  scene.add(lawn);

  // Two tiled halves, each tinted by its team.
  for (const team of TEAMS) {
    const light = team === "blue" ? "#cfe3ff" : "#ffe2c2";
    const dark = team === "blue" ? "#b4d0fb" : "#fbcd9c";
    const tiles = canvasTex(128, 128, (g) => {
      g.fillStyle = light;
      g.fillRect(0, 0, 128, 128);
      g.fillStyle = dark;
      g.fillRect(0, 0, 64, 64);
      g.fillRect(64, 64, 64, 64);
    });
    tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
    tiles.repeat.set(W / 2, D);
    tiles.anisotropy = 4;
    const half = new THREE.Mesh(new THREE.PlaneGeometry(W, D * 2), new THREE.MeshLambertMaterial({ map: tiles }));
    half.rotation.x = -Math.PI / 2;
    half.position.x = team === "blue" ? -W / 2 : W / 2;
    scene.add(half);
  }
  const mid = new THREE.Mesh(new THREE.PlaneGeometry(0.25, D * 2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  mid.rotation.x = -Math.PI / 2;
  mid.position.y = 0.012;
  scene.add(mid);
  const centre = new THREE.Mesh(new THREE.RingGeometry(2.4, 2.65, 48), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  centre.rotation.x = -Math.PI / 2;
  centre.position.y = 0.012;
  scene.add(centre);

  for (const team of TEAMS) {
    const h = homeOf(team);
    const disc = new THREE.Mesh(new THREE.CircleGeometry(T.home.radius, 48), new THREE.MeshBasicMaterial({ color: TEAM_COLOR[team], transparent: true, opacity: 0.22 }));
    const ring = new THREE.Mesh(new THREE.RingGeometry(T.home.radius - 0.12, T.home.radius, 64), new THREE.MeshBasicMaterial({ color: TEAM_COLOR[team] }));
    for (const m of [disc, ring]) {
      m.rotation.x = -Math.PI / 2;
      m.position.set(h.x, 0.015, h.z);
      scene.add(m);
    }
  }

  // Walls with the two cities' colours, low enough to keep the pitch in view.
  const wallH = 2.2;
  const wallMat = (c: number) => new THREE.MeshLambertMaterial({ color: c });
  const addWall = (w: number, x: number, z: number, ry: number, c: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, wallH, 0.5), wallMat(c));
    m.position.set(x, wallH / 2, z);
    m.rotation.y = ry;
    scene.add(m);
  };
  addWall(W, -W / 2, -D - 0.25, 0, 0x2a9d8f);
  addWall(W, W / 2, -D - 0.25, 0, 0x74b9ff);
  addWall(W, -W / 2, D + 0.25, 0, 0x2a9d8f);
  addWall(W, W / 2, D + 0.25, 0, 0x74b9ff);
  addWall(D * 2 + 1, -W - 0.25, 0, Math.PI / 2, 0x1d4e9e);
  addWall(D * 2 + 1, W + 0.25, 0, Math.PI / 2, 0xe07b1a);

  // Pits: dark holes with a striped warning rim, drawn on the floor so a player sinking below it vanishes inside.
  // Walk in and you fall; jump to sail over.
  const outer = T.pits.radius + 0.3;
  const pitTex = canvasTex(256, 256, (g) => {
    const c = 128;
    const rIn = (T.pits.radius / outer) * c;
    for (let i = 0; i < 24; i++) {
      g.fillStyle = i % 2 ? "#2b2140" : "#ffd166";
      g.beginPath();
      g.moveTo(c, c);
      g.arc(c, c, c, (i / 24) * Math.PI * 2, ((i + 1) / 24) * Math.PI * 2);
      g.fill();
    }
    const grad = g.createRadialGradient(c, c, 6, c, c, rIn);
    grad.addColorStop(0, "#05030a");
    grad.addColorStop(0.75, "#1a1228");
    grad.addColorStop(1, "#3a2d52");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(c, c, rIn, 0, Math.PI * 2);
    g.fill();
  });
  for (const q of PITS) {
    const pit = new THREE.Mesh(new THREE.CircleGeometry(outer, 48), new THREE.MeshBasicMaterial({ map: pitTex }));
    pit.rotation.x = -Math.PI / 2;
    pit.position.set(q.x, 0.016, q.z);
    scene.add(pit);
  }

  for (const q of PILLARS) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(T.pillars.radius, T.pillars.radius, 2.4, 20), new THREE.MeshLambertMaterial({ color: 0xf2e9dc }));
    p.position.set(q.x, 1.2, q.z);
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(T.pillars.radius + 0.12, T.pillars.radius + 0.12, 0.25, 20), new THREE.MeshLambertMaterial({ color: 0x8d6e63 }));
    cap.position.set(q.x, 2.45, q.z);
    scene.add(p, cap);
  }
  return scene;
}
