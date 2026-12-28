import * as THREE from "three";
import { EXIT_KEYS, type CityFrame } from "../../shared/layout.ts";

const SITE_DIST = 11;
const SITE_H = 4.2;
/** Famous-site photos hang to the sides and behind (degrees of yaw), clear of the room's main view straight ahead. */
const SITE_YAWS = [115, 180, -115];
const siteDir = (yawDeg: number) => {
  const yaw = THREE.MathUtils.degToRad(yawDeg);
  return new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
};

function captionTexture(name: string, credit: string): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 200;
  const g = c.getContext("2d")!;
  g.fillStyle = "rgba(43,33,64,0.88)";
  g.beginPath();
  g.roundRect(0, 0, 1024, 200, 36);
  g.fill();
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillStyle = "#ffd166";
  g.font = "800 84px system-ui, sans-serif";
  g.fillText(name, 512, 78, 980);
  g.fillStyle = "#e9e4f5";
  g.font = "500 40px system-ui, sans-serif";
  g.fillText(`Photo: ${credit}`, 512, 160, 980);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PITCH_LIMIT = THREE.MathUtils.degToRad(85);
const FOV_MIN = 35;
const FOV_MAX = 95;
const WALL_RADIUS = 14;
const WALL_ARC = THREE.MathUtils.degToRad(150);

function gradientTexture(stops: [number, string][]): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 256;
  const g = c.getContext("2d")!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  for (const [at, colour] of stops) grad.addColorStop(at, colour);
  g.fillStyle = grad;
  g.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Soft dark disc that hides the tripod or photographer under the camera of a street 360. */
function nadirPatch(): THREE.Mesh {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 8, 64, 64, 64);
  grad.addColorStop(0, "rgba(40,40,46,1)");
  grad.addColorStop(0.7, "rgba(40,40,46,0.9)");
  grad.addColorStop(1, "rgba(40,40,46,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const mesh = new THREE.Mesh(
    new THREE.CircleGeometry(1.5, 48),
    new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = -1.7;
  return mesh;
}

/**
 * The inside of one city: the camera sits still in the middle and looks around.
 * Drag, arrow keys, WASD, the mouse wheel or a pinch-free touch drag look around; EXIT_KEYS, gamepad B or the
 * on-screen button leave.
 */
export class RoomView {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 200);
  city: CityFrame | null = null;
  yaw = 0;
  pitch = 0;
  private keys = new Set<string>();
  private drag: { id: number; x: number; y: number } | null = null;
  private padWasDown = false;
  private disposables: { dispose(): void }[] = [];
  private loadToken = 0;
  private sitesLoaded = 0;
  /** Yaw the view is turning to after a site name was pressed; dragging or keys cancel it. */
  private turnTo: number | null = null;
  status: "idle" | "loading" | "loaded" | "failed" = "idle";

  constructor(
    canvas: HTMLElement,
    private onExit: () => void,
  ) {
    addEventListener("keydown", (e) => {
      if (!this.city || e.target instanceof HTMLInputElement) return;
      if (EXIT_KEYS.includes(e.code)) {
        e.preventDefault();
        this.onExit();
        return;
      }
      this.keys.add(e.code);
      this.turnTo = null;
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.keys.clear());
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.city) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.turnTo = null;
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!this.city || this.drag?.id !== e.pointerId) return;
      const k = (this.camera.fov / 70) * 0.005;
      this.yaw += (e.clientX - this.drag.x) * k;
      this.pitch += (e.clientY - this.drag.y) * k;
      this.drag.x = e.clientX;
      this.drag.y = e.clientY;
      this.clamp();
    });
    const end = (e: PointerEvent) => {
      if (this.drag?.id === e.pointerId) this.drag = null;
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
    canvas.addEventListener(
      "wheel",
      (e) => {
        if (!this.city) return;
        e.preventDefault();
        this.camera.fov = THREE.MathUtils.clamp(this.camera.fov + e.deltaY * 0.05, FOV_MIN, FOV_MAX);
        this.camera.updateProjectionMatrix();
      },
      { passive: false },
    );
  }

  get active(): boolean {
    return this.city !== null;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  enter(city: CityFrame, onStatus: () => void): void {
    this.leave();
    this.city = city;
    this.status = "loading";
    this.yaw = 0;
    this.pitch = 0;
    this.camera.fov = this.camera.aspect < 0.8 ? 85 : 70;
    this.camera.updateProjectionMatrix();
    const token = ++this.loadToken;
    new THREE.TextureLoader().load(
      city.room.image,
      (tex) => {
        if (token !== this.loadToken) return tex.dispose();
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        this.build(city, tex);
        this.addSites(city);
        this.status = "loaded";
        onStatus();
      },
      undefined,
      () => {
        if (token !== this.loadToken) return;
        this.status = "failed";
        onStatus();
      },
    );
  }

  leave(): void {
    this.loadToken++;
    this.city = null;
    this.status = "idle";
    this.keys.clear();
    this.drag = null;
    this.turnTo = null;
    this.sitesLoaded = 0;
    this.scene.clear();
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
  }

  private track<T extends { dispose(): void }>(d: T): T {
    this.disposables.push(d);
    return d;
  }

  private build(city: CityFrame, tex: THREE.Texture): void {
    if (city.room.kind === "sphere") {
      const geo = this.track(new THREE.SphereGeometry(50, 64, 40));
      geo.scale(-1, 1, 1); // look at the inside without mirroring the picture
      this.scene.add(new THREE.Mesh(geo, this.track(new THREE.MeshBasicMaterial({ map: this.track(tex) }))));
      this.scene.add(nadirPatch());
      return;
    }
    // No free 360 photo exists: hang the flat photo on a curved screen inside a sky dome.
    const sky = this.track(new THREE.SphereGeometry(60, 32, 24));
    sky.scale(-1, 1, 1);
    const skyTex = this.track(
      gradientTexture([
        [0, "#3f86d6"],
        [0.42, "#bfe3ff"],
        [0.5, "#f4ecd8"],
        [0.55, "#c9b48c"],
        [1, "#7a6a50"],
      ]),
    );
    this.scene.add(new THREE.Mesh(sky, this.track(new THREE.MeshBasicMaterial({ map: skyTex }))));
    const img = (this.track(tex) as THREE.Texture).image as { width: number; height: number };
    const arcLen = WALL_RADIUS * WALL_ARC;
    const h = arcLen / (img.width / img.height);
    const screen = this.track(new THREE.CylinderGeometry(WALL_RADIUS, WALL_RADIUS, h, 64, 1, true, Math.PI - WALL_ARC / 2, WALL_ARC));
    tex.wrapS = THREE.RepeatWrapping;
    tex.repeat.x = -1; // a cylinder seen from inside runs its texture right to left
    tex.offset.x = 1;
    const mesh = new THREE.Mesh(screen, this.track(new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide })));
    mesh.position.y = h / 2 - 1.7;
    this.scene.add(mesh);
  }

  /** Hangs each famous-site photo in a frame with its name and credit underneath, facing the viewer. */
  private addSites(city: CityFrame): void {
    const token = this.loadToken;
    const loader = new THREE.TextureLoader();
    city.sites.forEach((site, i) => {
      const yaw = SITE_YAWS[i % SITE_YAWS.length];
      const group = new THREE.Group();
      group.position.copy(siteDir(yaw).multiplyScalar(SITE_DIST));
      group.lookAt(0, 0, 0);
      this.scene.add(group);
      const caption = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.2, 1.02)), this.track(new THREE.MeshBasicMaterial({ map: this.track(captionTexture(site.name, site.credit)), transparent: true })));
      caption.position.y = -SITE_H / 2 - 0.85;
      group.add(caption);
      loader.load(site.image, (tex) => {
        if (token !== this.loadToken) return tex.dispose();
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = 4;
        const img = tex.image as { width: number; height: number };
        const w = SITE_H * (img.width / img.height);
        const frame = new THREE.Mesh(this.track(new THREE.PlaneGeometry(w + 0.36, SITE_H + 0.36)), this.track(new THREE.MeshBasicMaterial({ color: 0xffffff })));
        frame.position.z = -0.02;
        const photo = new THREE.Mesh(this.track(new THREE.PlaneGeometry(w, SITE_H)), this.track(new THREE.MeshBasicMaterial({ map: this.track(tex) })));
        group.add(frame, photo);
        this.sitesLoaded++;
      });
    });
  }

  /** Famous-site photos shown so far in this room, out of how many it has. */
  sites(): { loaded: number; total: number } {
    return { loaded: this.sitesLoaded, total: this.city?.sites.length ?? 0 };
  }

  /** Turns the view smoothly to face a site photo, by its place in the city's list. */
  faceSite(i: number): void {
    if (!this.city) return;
    this.turnTo = THREE.MathUtils.degToRad(SITE_YAWS[i % SITE_YAWS.length]);
  }

  private clamp(): void {
    this.pitch = THREE.MathUtils.clamp(this.pitch, -PITCH_LIMIT, PITCH_LIMIT);
  }

  update(dt: number): void {
    const k = (c: string) => (this.keys.has(c) ? 1 : 0);
    const turn = 1.6 * dt * (this.camera.fov / 70);
    this.yaw += (k("ArrowLeft") + k("KeyA") - k("ArrowRight") - k("KeyD")) * turn;
    this.pitch += (k("ArrowUp") + k("KeyW") - k("ArrowDown") - k("KeyS")) * turn;
    const pad = navigator.getGamepads?.().find((p) => p);
    if (pad) {
      if (Math.abs(pad.axes[0] ?? 0) > 0.15) this.yaw -= (pad.axes[0] ?? 0) * turn * 1.5;
      if (Math.abs(pad.axes[1] ?? 0) > 0.15) this.pitch -= (pad.axes[1] ?? 0) * turn * 1.5;
      const down = pad.buttons[1]?.pressed ?? false;
      if (down && !this.padWasDown) this.onExit();
      this.padWasDown = down;
    }
    if (this.turnTo !== null) {
      const d = Math.atan2(Math.sin(this.turnTo - this.yaw), Math.cos(this.turnTo - this.yaw));
      const k = 1 - Math.exp(-dt * 6);
      this.yaw += d * k;
      this.pitch -= this.pitch * k;
      if (Math.abs(d) < 0.002) this.turnTo = null;
    }
    this.clamp();
    this.camera.rotation.set(this.pitch, this.yaw, 0, "YXZ");
  }
}
