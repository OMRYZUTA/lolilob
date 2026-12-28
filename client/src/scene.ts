import * as THREE from "three";
import type { ArenaSummary } from "../../shared/arena.ts";
import { CITIES, FRAME, GATE, PLANTS, ROOM, type CityFrame } from "../../shared/layout.ts";
import { ELEVATOR, ROOF_Y } from "../../shared/elevator.ts";
import { slideTexture, troughGeometry, waterTexture } from "./slide.ts";

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function textTexture(text: string, w: number, h: number, bg: string | null, fg: string, size: number) {
  return canvasTexture(w, h, (g) => {
    if (bg) {
      g.fillStyle = bg;
      g.fillRect(0, 0, w, h);
    }
    g.fillStyle = fg;
    g.font = `800 ${size}px system-ui, sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, w / 2, h / 2 + 2, w - 24);
  });
}

function wall(w: number, h: number, mat: THREE.Material, x: number, y: number, z: number, ry: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(x, y, z);
  m.rotation.y = ry;
  return m;
}

/** Cover-fit the photo inside the frame without stretching it. */
function coverFit(tex: THREE.Texture, frameAspect: number): void {
  const img = tex.image as { width: number; height: number };
  const a = img.width / img.height;
  if (a > frameAspect) {
    tex.repeat.set(frameAspect / a, 1);
    tex.offset.set((1 - frameAspect / a) / 2, 0);
  } else {
    tex.repeat.set(1, a / frameAspect);
    tex.offset.set(0, (1 - a / frameAspect) / 2);
  }
}

export const photoStatus: Record<string, "loading" | "loaded" | "placeholder"> = {};

/** City name with the photographer and license beneath it, as the licenses require. */
function plaqueTexture(city: CityFrame): THREE.CanvasTexture {
  return canvasTexture(760, 152, (g) => {
    g.fillStyle = "#2b2140";
    g.beginPath();
    g.roundRect(0, 0, 760, 152, 26);
    g.fill();
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#ffd166";
    g.font = "800 64px system-ui, sans-serif";
    g.fillText(city.name, 380, 54, 720);
    g.fillStyle = "#e9e4f5";
    g.font = "500 30px system-ui, sans-serif";
    g.fillText(`Photo: ${city.credit}`, 380, 118, 720);
  });
}

/** How far behind the wall the city view sits, and its size: big enough to fill the opening from any angle in the room. */
const VIEW = { depth: 1.3, w: 5.4, h: 4.3 } as const;

/**
 * One city as a big open window in the north wall (the wall itself has the hole): a white trim and sill, the city
 * photo outside as the view, and the top of a water slide just past the sill that a player jumps onto.
 * Returns the slide's water texture so the lobby can make it flow.
 */
function addWindow(scene: THREE.Scene, city: CityFrame, loader: THREE.TextureLoader): THREE.Texture {
  const g = new THREE.Group();
  g.position.set(city.x, 0, -ROOM.halfD);
  const { w, h, sill } = FRAME;
  const white = new THREE.MeshLambertMaterial({ color: 0xffffff });

  // The view outside.
  const photoMat = new THREE.MeshBasicMaterial({ color: 0xdddddd });
  const photo = new THREE.Mesh(new THREE.PlaneGeometry(VIEW.w, VIEW.h), photoMat);
  photo.position.set(0, FRAME.y + 0.15, -VIEW.depth);
  photo.name = `photo-${city.id}`;
  g.add(photo);

  // Reveal: the sides and top of the opening, as if the wall were thick.
  const reveal = new THREE.MeshLambertMaterial({ color: 0xf2ece0 });
  for (const sx of [-1, 1]) {
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(0.1, h, 0.45), reveal);
    jamb.position.set(sx * (w / 2 + 0.05), FRAME.y, -0.225);
    g.add(jamb);
  }
  const head = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.1, 0.45), reveal);
  head.position.set(0, sill + h + 0.05, -0.225);
  g.add(head);

  // Trim around the opening on the room side, and a deep sill to jump from.
  const trim = 0.18;
  for (const sx of [-1, 1]) {
    const side = new THREE.Mesh(new THREE.BoxGeometry(trim, h + trim, 0.08), white);
    side.position.set(sx * (w / 2 + trim / 2), FRAME.y + trim / 2, 0.04);
    g.add(side);
  }
  const top = new THREE.Mesh(new THREE.BoxGeometry(w + trim * 2, trim, 0.08), white);
  top.position.set(0, sill + h + trim / 2, 0.04);
  g.add(top);
  const ledge = new THREE.Mesh(new THREE.BoxGeometry(w + 0.5, 0.14, 0.95), white);
  ledge.position.set(0, sill - 0.07, -0.05);
  g.add(ledge);

  // The top of the water slide, dipping away out of sight below the opening.
  const lip = new THREE.CatmullRomCurve3([new THREE.Vector3(0, sill + 0.02, -0.5), new THREE.Vector3(0, sill - 0.2, -0.85), new THREE.Vector3(0, sill - 0.8, -1.25)]);
  g.add(new THREE.Mesh(troughGeometry(lip, 12, 1.1, 1.3), new THREE.MeshLambertMaterial({ map: slideTexture(), side: THREE.DoubleSide })));
  const water = waterTexture();
  const stream = new THREE.Mesh(troughGeometry(lip, 12, 1.07, 0.7, 0.5), new THREE.MeshBasicMaterial({ map: water, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
  stream.position.y = 0.015;
  g.add(stream);

  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.72), new THREE.MeshBasicMaterial({ map: plaqueTexture(city) }));
  plaque.position.set(0, sill + h + 0.6, 0.06);
  g.add(plaque);
  scene.add(g);

  photoStatus[city.id] = "loading";
  const placeholder = () => {
    photoStatus[city.id] = "placeholder";
    photoMat.map = textTexture(`${city.name} - photo unavailable`, 640, 480, "#3d3560", "#ffffff", 40);
    photoMat.color.set(0xffffff);
    photoMat.needsUpdate = true;
  };
  loader.load(
    city.photo,
    (tex) => {
      photoStatus[city.id] = "loaded";
      tex.colorSpace = THREE.SRGBColorSpace;
      coverFit(tex, VIEW.w / VIEW.h);
      photoMat.map = tex;
      photoMat.color.set(0xffffff);
      photoMat.needsUpdate = true;
    },
    undefined,
    placeholder,
  );
  return water;
}

/** A flat wall from x0 to x1 with an opening cut for each city window between them. */
function windowWall(x0: number, x1: number, mat: THREE.Material): THREE.Mesh {
  const H = ROOM.wallH;
  const shape = new THREE.Shape([new THREE.Vector2(x0, 0), new THREE.Vector2(x1, 0), new THREE.Vector2(x1, H), new THREE.Vector2(x0, H)]);
  for (const c of CITIES) {
    if (c.x - FRAME.w / 2 < x0 || c.x + FRAME.w / 2 > x1) continue;
    const l = c.x - FRAME.w / 2;
    const r = c.x + FRAME.w / 2;
    const b = FRAME.sill;
    const t = FRAME.sill + FRAME.h;
    shape.holes.push(new THREE.Path([new THREE.Vector2(l, b), new THREE.Vector2(l, t), new THREE.Vector2(r, t), new THREE.Vector2(r, b)]));
  }
  const m = new THREE.Mesh(new THREE.ShapeGeometry(shape), mat);
  m.position.z = -ROOM.halfD;
  return m;
}

function plant(scene: THREE.Scene, x: number, z: number): void {
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.35, 0.7, 16), new THREE.MeshLambertMaterial({ color: 0xd1603d }));
  pot.position.set(x, 0.35, z);
  const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), new THREE.MeshLambertMaterial({ color: 0x3fa34d }));
  leaves.position.set(x, 1.3, z);
  scene.add(pot, leaves);
}

/** The arena gate in the east wall; its sign shows the live match. */
function addGate(scene: THREE.Scene): (a: ArenaSummary | undefined) => void {
  const g = new THREE.Group();
  g.position.set(GATE.x, 0, GATE.z);
  const wood = new THREE.MeshLambertMaterial({ color: 0x7a4a2b });
  const w = GATE.halfWidth + 0.3;
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 0.4), wood);
    post.position.set(-0.1, 1.8, side * w);
    g.add(post);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, w * 2 + 0.4), wood);
  lintel.position.set(-0.1, 3.7, 0);
  g.add(lintel);
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(w * 2 - 0.4, 3.4),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.35, side: THREE.DoubleSide }),
  );
  glow.rotation.y = Math.PI / 2;
  glow.position.set(0.2, 1.7, 0);
  g.add(glow);
  const signMat = new THREE.MeshBasicMaterial({ map: gateSign(undefined) });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), signMat);
  sign.rotation.y = -Math.PI / 2;
  sign.position.set(-0.4, 4.6, 0);
  g.add(sign);
  scene.add(g);
  let key = "";
  return (a) => {
    const k = a ? `${a.phase}:${a.players}:${a.blue}:${a.orange}` : "";
    if (k === key) return;
    key = k;
    signMat.map?.dispose();
    signMat.map = gateSign(a);
    signMat.needsUpdate = true;
  };
}

function gateSign(a: ArenaSummary | undefined): THREE.CanvasTexture {
  return canvasTexture(768, 192, (g) => {
    g.fillStyle = "#2b2140";
    g.fillRect(0, 0, 768, 192);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#ffd166";
    g.font = "800 64px system-ui, sans-serif";
    g.fillText("FLAGS ARENA", 384, 62, 720);
    g.fillStyle = "#e9e4f5";
    g.font = "600 40px system-ui, sans-serif";
    const live = a && a.players > 0 ? `${a.players} playing - Blue ${a.blue} v ${a.orange} Orange` : "Walk in to play - nets and bananas!";
    g.fillText(live, 384, 140, 720);
  });
}

function elevatorSign(): THREE.CanvasTexture {
  return canvasTexture(768, 192, (g) => {
    g.fillStyle = "#1f8a70";
    g.fillRect(0, 0, 768, 192);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = "#ffd166";
    g.font = "800 64px system-ui, sans-serif";
    g.fillText("ROOFTOP PARTY", 384, 62, 720);
    g.fillStyle = "#e9e4f5";
    g.font = "600 40px system-ui, sans-serif";
    g.fillText("Elevator - walk in to ride up", 384, 140, 720);
  });
}

/** The lift in the west wall: its doors stand open and walking in rides up to the rooftop. */
function addElevator(scene: THREE.Scene): void {
  const g = new THREE.Group();
  g.position.set(ELEVATOR.x, 0, ELEVATOR.z);
  const steel = new THREE.MeshLambertMaterial({ color: 0xb8c0cc });
  const w = ELEVATOR.halfWidth + 0.3;
  const frameMat = new THREE.MeshLambertMaterial({ color: 0x4a4560 });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.6, 0.4), frameMat);
    post.position.set(0.1, 1.8, side * w);
    g.add(post);
    // Doors slid open into the wall beside each post.
    const door = new THREE.Mesh(new THREE.BoxGeometry(0.15, 3.4, w - 0.2), steel);
    door.position.set(0.2, 1.7, side * (w + 0.1 + (w - 0.2) / 2));
    g.add(door);
  }
  const lintel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, w * 2 + 0.4), frameMat);
  lintel.position.set(0.1, 3.7, 0);
  g.add(lintel);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(w * 2 - 0.4, 3.4), new THREE.MeshBasicMaterial({ color: 0xfff3b0 }));
  glow.rotation.y = Math.PI / 2;
  glow.position.set(-0.05, 1.7, 0);
  g.add(glow);
  // An arrow on the floor points into the lift.
  const arrow = new THREE.Mesh(
    new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0, 0.9), new THREE.Vector2(0.8, 0), new THREE.Vector2(0.3, 0), new THREE.Vector2(0.3, -0.9), new THREE.Vector2(-0.3, -0.9), new THREE.Vector2(-0.3, 0), new THREE.Vector2(-0.8, 0)])),
    new THREE.MeshBasicMaterial({ color: 0x1f8a70 }),
  );
  arrow.rotation.set(-Math.PI / 2, 0, Math.PI / 2);
  arrow.position.set(2.4, 0.02, 0);
  g.add(arrow);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), new THREE.MeshBasicMaterial({ map: elevatorSign() }));
  sign.rotation.y = Math.PI / 2;
  sign.position.set(0.4, 4.6, 0);
  g.add(sign);
  scene.add(g);
}

/** The rooftop finale sits 40 m above the lobby with the same footprint, so walking rules stay the same. */
function addRoof(scene: THREE.Scene): (t: number) => void {
  const g = new THREE.Group();
  g.position.y = ROOF_Y;
  const W = ROOM.halfW;
  const D = ROOM.halfD;
  const deck = canvasTexture(128, 128, (c) => {
    c.fillStyle = "#6b6f80";
    c.fillRect(0, 0, 128, 128);
    c.fillStyle = "#7c8196";
    c.fillRect(0, 0, 64, 64);
    c.fillRect(64, 64, 64, 64);
  });
  deck.wrapS = deck.wrapT = THREE.RepeatWrapping;
  deck.repeat.set(W, D);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * 2 + 2, D * 2 + 2), new THREE.MeshLambertMaterial({ map: deck }));
  floor.rotation.x = -Math.PI / 2;
  g.add(floor);
  const parapetMat = new THREE.MeshLambertMaterial({ color: 0xf4a261 });
  for (const [x, z, w, d] of [[0, -D - 0.5, W * 2 + 2, 0.5], [0, D + 0.5, W * 2 + 2, 0.5], [-W - 0.5, 0, 0.5, D * 2 + 1], [W + 0.5, 0, 0.5, D * 2 + 1]]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(w, 1, d), parapetMat);
    p.position.set(x, 0.5, z);
    g.add(p);
  }
  // A skyline of towers beyond the parapet, lit like a Tel Aviv evening.
  const towerColors = [0xff6b6b, 0x74b9ff, 0xffd166, 0x2ec4b6, 0xa29bfe, 0xff9f4a];
  for (let i = 0; i < 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    const r = 34 + (i % 5) * 6;
    const h = 12 + ((i * 37) % 30);
    const t = new THREE.Mesh(new THREE.BoxGeometry(5 + (i % 3) * 2, h, 5 + (i % 4)), new THREE.MeshLambertMaterial({ color: towerColors[i % towerColors.length] }));
    t.position.set(Math.cos(a) * r * 1.3, h / 2 - 20, Math.sin(a) * r);
    g.add(t);
  }
  // Party lights: three strings of bulbs across the deck.
  for (const z of [-6, 0, 6]) {
    for (let i = 0; i < 18; i++) {
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), new THREE.MeshBasicMaterial({ color: towerColors[(i + z + 6) % towerColors.length] }));
      bulb.position.set(-W + 1 + i * 2, 3.6 - Math.sin((i / 17) * Math.PI * 2) * 0.35, z);
      g.add(bulb);
    }
  }
  const banner = new THREE.Mesh(new THREE.PlaneGeometry(10, 1.6), new THREE.MeshBasicMaterial({ map: textTexture("ROOFTOP PARTY!", 1024, 160, "#2b2140", "#ffd166", 92) }));
  banner.position.set(0, 4.6, -D + 0.3);
  g.add(banner);
  for (const { x, z } of PLANTS) {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.35, 0.7, 16), new THREE.MeshLambertMaterial({ color: 0xd1603d }));
    pot.position.set(x, 0.35, z);
    const leaves = new THREE.Mesh(new THREE.IcosahedronGeometry(0.75, 1), new THREE.MeshLambertMaterial({ color: 0x3fa34d }));
    leaves.position.set(x, 1.3, z);
    g.add(pot, leaves);
  }
  // Confetti drifting down over the deck.
  const N = 300;
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const seed = (i: number, k: number) => ((Math.sin(i * 12.9898 + k * 78.233) * 43758.5453) % 1 + 1) % 1;
  for (let i = 0; i < N; i++) {
    const c = new THREE.Color(towerColors[i % towerColors.length]);
    col.set([c.r, c.g, c.b], i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  const confetti = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.22, vertexColors: true }));
  confetti.frustumCulled = false;
  g.add(confetti);
  scene.add(g);
  return (t) => {
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (seed(i, 1) - 0.5) * W * 2 + Math.sin(t * 0.8 + i) * 0.6;
      pos[i * 3 + 1] = 9 - ((t * (0.8 + seed(i, 2)) + seed(i, 3) * 9) % 9);
      pos[i * 3 + 2] = (seed(i, 4) - 0.5) * D * 2;
    }
    geo.attributes.position.needsUpdate = true;
  };
}

export function buildScene(): {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  updateGate: (a: ArenaSummary | undefined) => void;
  animateRoof: (t: number) => void;
  animateWindows: (t: number) => void;
} {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xbfe6ff);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xffd9a8, 1.6));
  const sun = new THREE.DirectionalLight(0xfff1d6, 1.4);
  sun.position.set(-6, 12, 8);
  scene.add(sun);

  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);

  // Floor: warm two-tone tiles, one tile per 2 m.
  const tiles = canvasTexture(128, 128, (g) => {
    g.fillStyle = "#f6dcb5";
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#efc58b";
    g.fillRect(0, 0, 64, 64);
    g.fillRect(64, 64, 64, 64);
  });
  tiles.wrapS = tiles.wrapT = THREE.RepeatWrapping;
  tiles.repeat.set(ROOM.halfW, ROOM.halfD);
  tiles.anisotropy = 4;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(ROOM.halfW * 2, ROOM.halfD * 2), new THREE.MeshLambertMaterial({ map: tiles }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);

  // Lawn outside the walls so the view past the room edge is ground rather than empty sky.
  const lawn = new THREE.Mesh(new THREE.PlaneGeometry(300, 300), new THREE.MeshLambertMaterial({ color: 0x8fd694 }));
  lawn.rotation.x = -Math.PI / 2;
  lawn.position.y = -0.03;
  scene.add(lawn);

  // Rug rings centre the room.
  [4.2, 3.2, 2.2].forEach((r, i) => {
    const ring = new THREE.Mesh(new THREE.CircleGeometry(r, 48), new THREE.MeshLambertMaterial({ color: [0xff6b6b, 0xffd166, 0x2ec4b6][i] }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.01 + i * 0.005, 0);
    scene.add(ring);
  });

  // Walls. The wall plane faces into the room only, so a camera outside sees straight through it.
  const W = ROOM.halfW;
  const D = ROOM.halfD;
  const H = ROOM.wallH;
  const portugal = new THREE.MeshLambertMaterial({ color: 0x2a9d8f });
  const israel = new THREE.MeshLambertMaterial({ color: 0x74b9ff });
  const cream = new THREE.MeshLambertMaterial({ color: 0xffe8c2 });
  const split = -1;
  scene.add(windowWall(-W, split, portugal));
  scene.add(windowWall(split, W, israel));
  scene.add(wall(D * 2, H, new THREE.MeshLambertMaterial({ color: 0xf4a261 }), -W, H / 2, 0, Math.PI / 2));
  scene.add(wall(D * 2, H, new THREE.MeshLambertMaterial({ color: 0xf4a261 }), W, H / 2, 0, -Math.PI / 2));
  scene.add(wall(W * 2, H, cream, 0, H / 2, D, Math.PI));

  // Azulejo-style blue tile band under the Portugal windows, up to the sills.
  const azulejo = canvasTexture(128, 128, (g) => {
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 128, 128);
    g.strokeStyle = "#1d4e9e";
    g.lineWidth = 6;
    g.strokeRect(3, 3, 122, 122);
    g.fillStyle = "#1d4e9e";
    for (const [x, y] of [[64, 64], [0, 0], [128, 0], [0, 128], [128, 128]]) {
      g.beginPath();
      g.arc(x, y, 26, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#fff";
    g.beginPath();
    g.arc(64, 64, 12, 0, Math.PI * 2);
    g.fill();
  });
  azulejo.wrapS = azulejo.wrapT = THREE.RepeatWrapping;
  const band = FRAME.sill - 0.14;
  azulejo.repeat.set((W + split) / band, 1);
  scene.add(wall(W + split, band, new THREE.MeshLambertMaterial({ map: azulejo }), (split - W) / 2, band / 2, -D + 0.01, 0));
  scene.add(wall(W - split, band, new THREE.MeshLambertMaterial({ color: 0xffd166 }), (split + W) / 2, band / 2, -D + 0.01, 0));

  // Country signs above each group of windows.
  const sign = (text: string, x: number) => {
    const m = wall(6, 0.9, new THREE.MeshBasicMaterial({ map: textTexture(text, 768, 115, "#ffffff", "#2b2140", 80) }), x, 5.35, -D + 0.02, 0);
    scene.add(m);
  };
  sign("PORTUGAL", -11.75);
  sign("ISRAEL", 9);

  const loader = new THREE.TextureLoader();
  const water = CITIES.map((city) => addWindow(scene, city, loader));
  const animateWindows = (t: number) => {
    for (const tex of water) tex.offset.x = -t * 1.6;
  };

  // Pennants along the side walls keep the room colourful.
  const flagColors = [0xff6b6b, 0xffd166, 0x2ec4b6, 0x6c5ce7, 0xff9f4a];
  const flag = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.3, 0, 0), new THREE.Vector3(0.3, 0, 0), new THREE.Vector3(0, -0.6, 0)]);
  flag.computeVertexNormals();
  for (const side of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const m = new THREE.Mesh(flag, new THREE.MeshBasicMaterial({ color: flagColors[i % flagColors.length], side: THREE.DoubleSide }));
      m.position.set(side * (W - 0.05), 5.3 - Math.sin((i / 15) * Math.PI) * 0.4, -D + 1 + i * ((D * 2 - 2) / 15));
      m.rotation.y = side < 0 ? Math.PI / 2 : -Math.PI / 2;
      scene.add(m);
    }
  }

  for (const { x, z } of PLANTS) plant(scene, x, z);

  addElevator(scene);
  const animateRoof = addRoof(scene);
  return { scene, camera, updateGate: addGate(scene), animateRoof, animateWindows };
}
