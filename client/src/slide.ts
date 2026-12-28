import * as THREE from "three";
import type { CityFrame } from "../../shared/layout.ts";

const UP = new THREE.Vector3(0, 1, 0);

/**
 * An open half-pipe along `bottom`, the line a rider slides on. `spread` is how far up each side the trough
 * reaches, in radians from the bottom. UV u runs along the trough (one unit every `uvPerMetre` metres), v across it.
 */
export function troughGeometry(bottom: THREE.Curve<THREE.Vector3>, segments: number, radius: number, spread: number, uvPerMetre = 0.25): THREE.BufferGeometry {
  const across = 16;
  const length = bottom.getLength();
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const side = new THREE.Vector3();
  const down = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const b = bottom.getPointAt(u);
    const t = bottom.getTangentAt(u);
    side.crossVectors(t, UP).normalize();
    down.crossVectors(t, side).normalize(); // points away from the open top
    for (let j = 0; j <= across; j++) {
      const a = -spread + (2 * spread * j) / across;
      // Centre of the pipe sits one radius above the bottom line.
      v.copy(b).addScaledVector(down, -radius).addScaledVector(down, Math.cos(a) * radius).addScaledVector(side, Math.sin(a) * radius);
      pos.push(v.x, v.y, v.z);
      uv.push(u * length * uvPerMetre, j / across);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < across; j++) {
      const a = i * (across + 1) + j;
      const b = a + across + 1;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Bright slide plastic with a darker band every few metres, so speed reads as stripes rushing past. */
export function slideTexture(): THREE.CanvasTexture {
  const t = canvasTex(64, 64, (g) => {
    g.fillStyle = "#ffc93c";
    g.fillRect(0, 0, 64, 64);
    g.fillStyle = "#ff9f1c";
    g.fillRect(0, 0, 14, 64);
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 64, 5);
    g.fillRect(0, 59, 64, 5);
  });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Running water: ripples on a turquoise strip; scroll its offset to make it flow. */
export function waterTexture(): THREE.CanvasTexture {
  const t = canvasTex(256, 128, (g) => {
    g.fillStyle = "#38bfdc";
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = "rgba(255,255,255,0.12)";
    for (let k = 0; k < 6; k++) g.fillRect(0, k * 22 + 4, 256, 6);
    g.strokeStyle = "rgba(255,255,255,0.8)";
    g.lineWidth = 2.5;
    g.lineCap = "round";
    for (let k = 0; k < 14; k++) {
      const y = 5 + k * 9;
      const x0 = (k * 71) % 256;
      for (const off of [0, 128]) {
        const x = (x0 + off) % 256;
        g.beginPath();
        g.moveTo(x, y);
        g.quadraticCurveTo(x + 8, y - 3, x + 16, y);
        g.quadraticCurveTo(x + 24, y + 3, x + 32, y);
        g.stroke();
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

const RIDE_S = 3.2;
const RIDER_H = 1.0;

/**
 * The ride from a lobby window down a water slide into a city: a first-person slide that spirals down through the
 * sky and ends in a splash pool in front of the city's photo. It runs for RIDE_S seconds, then calls `done`.
 */
export class SlideRide {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(75, 1, 0.1, 400);
  active = false;
  city: CityFrame | null = null;
  private t = 0;
  private done: (() => void) | null = null;
  private bottom: THREE.CatmullRomCurve3;
  private water: THREE.Texture;
  private photoMat = new THREE.MeshBasicMaterial({ color: 0xdddddd });
  private signMat = new THREE.MeshBasicMaterial({ transparent: true });
  private loader = new THREE.TextureLoader();
  private look = new THREE.Vector3();
  private photoAspect = 1.6;

  constructor() {
    this.scene.background = canvasTex(4, 256, (g) => {
      const grad = g.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, "#4aa8ff");
      grad.addColorStop(0.6, "#a8dcff");
      grad.addColorStop(1, "#e8f6ff");
      g.fillStyle = grad;
      g.fillRect(0, 0, 4, 256);
    });
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x88aa77, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(10, 30, 5);
    this.scene.add(sun);

    // A straight drop off the window, one and a half turns of spiral, then a run-out into the pool.
    const R = 7;
    const pts: THREE.Vector3[] = [new THREE.Vector3(0, 32, 4), new THREE.Vector3(0, 30.5, 0)];
    const turns = 1.5;
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * turns * Math.PI * 2;
      pts.push(new THREE.Vector3(-R + R * Math.cos(a), 28.5 - (i / steps) * 23, -6 - R * Math.sin(a)));
    }
    const last = pts[pts.length - 1];
    const dir = new THREE.Vector3(0, 0, 1); // the spiral above ends heading +z
    for (const d of [5, 10, 15]) pts.push(last.clone().addScaledVector(dir, d).setY(Math.max(1.2, last.y - d * 0.3)));
    this.bottom = new THREE.CatmullRomCurve3(pts);
    const end = this.bottom.getPointAt(1);

    const plastic = new THREE.MeshLambertMaterial({ map: slideTexture(), side: THREE.DoubleSide });
    this.scene.add(new THREE.Mesh(troughGeometry(this.bottom, 420, 1.3, 1.35), plastic));
    this.water = waterTexture();
    this.water.repeat.set(1, 2);
    const waterMat = new THREE.MeshBasicMaterial({ map: this.water, transparent: true, opacity: 0.85, side: THREE.DoubleSide });
    const water = new THREE.Mesh(troughGeometry(this.bottom, 420, 1.27, 0.75, 0.5), waterMat);
    water.position.y = 0.02;
    this.scene.add(water);

    // Poles under the slide, grass, and the splash pool at the bottom.
    const poleMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    // Only where no lower stretch of the slide runs underneath, so no pole pierces it.
    const samples = this.bottom.getSpacedPoints(400);
    for (let u = 0.08; u < 0.86; u += 0.04) {
      const p = this.bottom.getPointAt(u);
      if (samples.some((q) => q.y < p.y - 2 && Math.hypot(q.x - p.x, q.z - p.z) < 2)) continue;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, p.y, 8), poleMat);
      pole.position.set(p.x, p.y / 2 - 0.1, p.z);
      this.scene.add(pole);
    }
    const grass = new THREE.Mesh(new THREE.CircleGeometry(160, 48), new THREE.MeshLambertMaterial({ color: 0x7cc96b }));
    grass.rotation.x = -Math.PI / 2;
    this.scene.add(grass);
    const poolAt = end.clone().addScaledVector(dir, 6).setY(0.04);
    const pool = new THREE.Mesh(new THREE.CircleGeometry(7, 40), new THREE.MeshBasicMaterial({ map: waterTexture(), color: 0xbff4ff }));
    pool.rotation.x = -Math.PI / 2;
    pool.position.copy(poolAt);
    const rim = new THREE.Mesh(new THREE.RingGeometry(7, 7.8, 40), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    rim.rotation.x = -Math.PI / 2;
    rim.position.copy(poolAt).setY(0.05);
    this.scene.add(pool, rim);

    // The city waits behind the pool: its photo on a big board with its name above.
    const board = new THREE.Group();
    board.position.copy(end).addScaledVector(dir, 22).setY(6.5);
    board.rotation.y = Math.PI; // face back up the run-out
    const photo = new THREE.Mesh(new THREE.PlaneGeometry(16, 10), this.photoMat);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(16.8, 10.8, 0.3), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    frame.position.z = -0.2;
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.8), this.signMat);
    sign.position.set(0, 6.6, 0);
    board.add(frame, photo, sign);
    this.scene.add(board);
    this.photoAspect = 16 / 10;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.fov = aspect < 0.8 ? 90 : 75;
    this.camera.updateProjectionMatrix();
  }

  start(city: CityFrame, done: () => void): void {
    this.city = city;
    this.done = done;
    this.t = 0;
    this.active = true;
    this.signMat.map?.dispose();
    this.signMat.map = canvasTex(900, 180, (g) => {
      g.fillStyle = "#2b2140";
      g.beginPath();
      g.roundRect(0, 0, 900, 180, 40);
      g.fill();
      g.fillStyle = "#ffd166";
      g.font = "800 110px system-ui, sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(city.name, 450, 96, 860);
    });
    this.signMat.needsUpdate = true;
    this.photoMat.map = null;
    this.photoMat.color.set(0xdddddd);
    this.photoMat.needsUpdate = true;
    this.loader.load(city.photo, (tex) => {
      if (this.city !== city) return tex.dispose();
      tex.colorSpace = THREE.SRGBColorSpace;
      const img = tex.image as { width: number; height: number };
      const a = img.width / img.height;
      if (a > this.photoAspect) {
        tex.repeat.set(this.photoAspect / a, 1);
        tex.offset.set((1 - this.photoAspect / a) / 2, 0);
      } else {
        tex.repeat.set(1, a / this.photoAspect);
        tex.offset.set(0, (1 - a / this.photoAspect) / 2);
      }
      this.photoMat.map?.dispose();
      this.photoMat.map = tex;
      this.photoMat.color.set(0xffffff);
      this.photoMat.needsUpdate = true;
    });
    this.place(0);
  }

  /** Fraction of the ride done, 0 to 1. */
  progress(): number {
    return Math.min(1, this.t / RIDE_S);
  }

  update(dt: number): void {
    if (!this.active) return;
    this.t += dt;
    this.water.offset.x -= dt * 2.2;
    const s = this.progress();
    this.place(s);
    if (s >= 1) {
      this.active = false;
      const done = this.done;
      this.done = null;
      done?.();
    }
  }

  /** Riders start slowly off the window ledge and pick up speed on the way down. */
  private place(s: number): void {
    const u = Math.min(0.995, 0.15 * s + 0.85 * s * s);
    const b = this.bottom.getPointAt(u);
    this.camera.position.copy(b).setY(b.y + RIDER_H);
    this.look.copy(this.bottom.getPointAt(Math.min(1, u + 0.035)));
    this.look.y += RIDER_H * 0.6;
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.look);
    // Lean into the spiral's turn, easing in and out of it.
    const k = THREE.MathUtils.clamp((u - 0.06) / 0.74, 0, 1);
    this.camera.rotateZ(0.18 * Math.sin(Math.PI * k));
  }
}
