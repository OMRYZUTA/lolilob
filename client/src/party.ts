import * as THREE from "three";
import {
  BAR,
  BULL,
  BUZZ_DRINK,
  DANCE_FLOOR,
  DRAW,
  DRAW_BOARD,
  FALL_AT,
  INK_COLORS,
  INK_SCALE,
  PARTY,
  PARTY_DOOR,
  PARTY_EXIT,
  PARTY_ORIGIN,
  SWING,
  SWING_PERIOD_MS,
  SWING_ROPE,
  SPEAKERS,
  TABLE,
  bullMotion,
  type Act,
  type PartySummary,
} from "../../shared/party.ts";

// The party room's look and moving parts. Everything sits in one group at PARTY_ORIGIN, so player
// positions from the server (party room metres) only need the origin added.

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function signTexture(title: string, sub: string, bg: string, fg: string): THREE.CanvasTexture {
  return canvasTexture(768, 192, (g) => {
    g.fillStyle = bg;
    g.fillRect(0, 0, 768, 192);
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillStyle = fg;
    g.font = "800 72px system-ui, sans-serif";
    g.fillText(title, 384, sub ? 66 : 96, 720);
    if (sub) {
      g.fillStyle = "#ffffff";
      g.font = "600 40px system-ui, sans-serif";
      g.fillText(sub, 384, 146, 720);
    }
  });
}

const lambert = (color: number, extra: THREE.MeshLambertMaterialParameters = {}) => new THREE.MeshLambertMaterial({ color, ...extra });
const basic = (color: number, extra: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({ color, ...extra });

function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function cyl(rt: number, rb: number, h: number, mat: THREE.Material, x: number, y: number, z: number, seg = 16): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  m.position.set(x, y, z);
  return m;
}

const NEON = [0xff4fd8, 0x4fe3ff, 0xffe14f, 0x7dff6b, 0xff7a4f, 0xa66bff];

/** The door in the lobby's west wall: a glowing pink doorway with a sign. */
function addLobbyDoor(scene: THREE.Scene): THREE.Mesh {
  const g = new THREE.Group();
  g.position.set(PARTY_DOOR.x, 0, PARTY_DOOR.z);
  const w = PARTY_DOOR.halfWidth + 0.3;
  const frame = lambert(0x2b2140);
  for (const side of [-1, 1]) g.add(box(0.4, 3.6, 0.4, frame, 0.1, 1.8, side * w));
  g.add(box(0.5, 0.45, w * 2 + 0.4, frame, 0.1, 3.7, 0));
  const glowMat = basic(0xff4fd8);
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(w * 2 - 0.4, 3.4), glowMat);
  glow.rotation.y = Math.PI / 2;
  glow.position.set(-0.05, 1.7, 0);
  g.add(glow);
  // Lights around the frame, like a club entrance.
  for (let i = 0; i < 14; i++) {
    const a = i / 13;
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), basic(NEON[i % NEON.length]));
    const [y, z] = a < 0.3 ? [a / 0.3 * 3.6, -w] : a < 0.7 ? [3.95, -w + ((a - 0.3) / 0.4) * w * 2] : [(1 - a) / 0.3 * 3.6, w];
    bulb.position.set(0.35, y, z);
    g.add(bulb);
  }
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), new THREE.MeshBasicMaterial({ map: signTexture("PARTY ROOM", "Swing, bull, draw it, ping pong, bar", "#2b2140", "#ff4fd8") }));
  sign.rotation.y = Math.PI / 2;
  sign.position.set(0.4, 4.6, 0);
  g.add(sign);
  scene.add(g);
  return glow;
}

/**
 * The robot's Sitting clip lowers its hips to about half a metre and moves them back behind its feet,
 * so a seated robot's origin goes this far below and in front of the seat.
 */
const SIT = { hips: 0.5, back: 0.28 } as const;

export interface SeatPose {
  x: number;
  y: number;
  z: number;
  /** Facing, with the swing's arc or the bull's bucking. */
  q: THREE.Quaternion;
  sit: boolean;
}

/** The bull's body rests this high, on a pedestal, so the big bull stands clear of its ring. */
const BULL_Y = 1.6;
/** How far a rider's lean tips them over, in radians, at the point where they fall. */
const LEAN_RAD = 0.75;

/** Draws ink pieces (a colour index, then x,y pairs in INK_SCALE units) onto a board canvas. */
export function drawInk(g: CanvasRenderingContext2D, piece: readonly number[], w: number, h: number): void {
  if (piece.length < 3) return;
  const eraser = piece[0] === INK_COLORS.length - 1;
  g.strokeStyle = g.fillStyle = INK_COLORS[piece[0]] ?? INK_COLORS[0];
  g.lineWidth = (eraser ? 0.05 : 0.016) * w;
  g.lineCap = g.lineJoin = "round";
  const sx = w / INK_SCALE;
  const sy = h / INK_SCALE;
  if (piece.length === 3) {
    g.beginPath();
    g.arc(piece[1] * sx, piece[2] * sy, g.lineWidth / 2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.beginPath();
  g.moveTo(piece[1] * sx, piece[2] * sy);
  for (let i = 3; i < piece.length; i += 2) g.lineTo(piece[i] * sx, piece[i + 1] * sy);
  g.stroke();
}

/** The party room scene: built once, animated every frame, and told the server's party state. */
export class PartyRoom {
  readonly group = new THREE.Group();
  private tiles: THREE.MeshBasicMaterial[] = [];
  private disco: THREE.Mesh;
  private beams: THREE.Group;
  private balloons: { m: THREE.Object3D; y: number; p: number }[] = [];
  private swings: { pivot: THREE.Group; angle: number; amp: number }[] = [];
  private board: { ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture; n: number };
  private drawSignMat: THREE.MeshBasicMaterial;
  private drawKey = "";
  /** Ink pieces on the board this round, for the end-to-end checks. */
  inkPieces = 0;
  private bull: THREE.Group;
  private bullBody: THREE.Group;
  private ball: THREE.Mesh;
  private paddles: THREE.Group[] = [];
  private scoreMat: THREE.SpriteMaterial;
  private recordMat: THREE.MeshBasicMaterial;
  private lobbyGlow: THREE.Mesh;
  private offset = NaN;
  private scoreKey = "";
  private recordKey = "";
  private lastHitAt = [0, 0];
  /** Who sits where, from the latest players list. */
  occupied = new Set<Act>();
  state: PartySummary | null = null;
  /** Names on each ping pong end, for the scoreboard. */
  pongNames: [string, string] = ["", ""];

  constructor(scene: THREE.Scene) {
    this.lobbyGlow = addLobbyDoor(scene);
    const g = this.group;
    g.position.set(PARTY_ORIGIN.x, 0, PARTY_ORIGIN.z);
    scene.add(g);
    const W = PARTY.halfW;
    const D = PARTY.halfD;
    const H = PARTY.wallH;

    // Ground outside the hall, so a camera behind a wall looks onto a dark yard instead of sky.
    const yard = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), lambert(0x2d2347));
    yard.rotation.x = -Math.PI / 2;
    yard.position.y = -0.03;
    g.add(yard);

    const floorTex = canvasTexture(128, 128, (c) => {
      c.fillStyle = "#3b2a63";
      c.fillRect(0, 0, 128, 128);
      c.fillStyle = "#33245a";
      c.fillRect(0, 0, 64, 64);
      c.fillRect(64, 64, 64, 64);
    });
    floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(W, D);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, D * 2), lambert(0xffffff, { map: floorTex }));
    floor.rotation.x = -Math.PI / 2;
    g.add(floor);

    // Walls: deep violet with neon stripes and stars. Each plane faces into the room only.
    const wallTex = canvasTexture(512, 256, (c) => {
      c.fillStyle = "#24173f";
      c.fillRect(0, 0, 512, 256);
      for (let i = 0; i < 70; i++) {
        c.fillStyle = ["#ffe14f", "#ffffff", "#4fe3ff"][i % 3];
        const x = (i * 97) % 512;
        const y = (i * 53) % 150;
        c.fillRect(x, y, 3, 3);
      }
      const stripes = ["#ff4fd8", "#4fe3ff", "#ffe14f"];
      stripes.forEach((col, i) => {
        c.fillStyle = col;
        c.fillRect(0, 170 + i * 18, 512, 8);
      });
    });
    wallTex.wrapS = THREE.RepeatWrapping;
    const wallMat = (len: number) => {
      const t = wallTex.clone();
      t.repeat.set(len / 8, 1);
      t.needsUpdate = true;
      return lambert(0xffffff, { map: t });
    };
    const wall = (len: number, x: number, z: number, ry: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(len, H), wallMat(len));
      m.position.set(x, H / 2, z);
      m.rotation.y = ry;
      g.add(m);
    };
    wall(W * 2, 0, -D, 0);
    wall(W * 2, 0, D, Math.PI);
    wall(D * 2, -W, 0, Math.PI / 2);
    wall(D * 2, W, 0, -Math.PI / 2);
    // A dark ceiling dotted with fairy lights, so a tall phone screen looks up at the hall's roof instead of the sky.
    const ceilTex = canvasTexture(256, 256, (c) => {
      c.fillStyle = "#170d2b";
      c.fillRect(0, 0, 256, 256);
      for (let i = 0; i < 40; i++) {
        c.fillStyle = ["#ff4fd8", "#4fe3ff", "#ffe14f", "#ffffff"][i % 4];
        c.fillRect((i * 101) % 256, (i * 67) % 256, 3, 3);
      }
    });
    ceilTex.wrapS = ceilTex.wrapT = THREE.RepeatWrapping;
    ceilTex.repeat.set(W / 6, D / 6);
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W * 2, D * 2), new THREE.MeshBasicMaterial({ map: ceilTex }));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = H;
    g.add(ceiling);

    // A big banner on the north wall.
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(14, 2.2), new THREE.MeshBasicMaterial({ map: signTexture("PARTY ROOM", "", "#ff4fd8", "#ffffff") }));
    banner.position.set(0, 6.2, -D + 0.05);
    g.add(banner);

    // Strings of bulbs along every wall, drawn as one instanced mesh.
    const bulbs: [number, number, number, number][] = [];
    for (const [len, x, z, alongX] of [[W * 2, 0, -D + 0.2, true], [W * 2, 0, D - 0.2, true], [D * 2, -W + 0.2, 0, false], [D * 2, W - 0.2, 0, false]] as const) {
      const n = Math.round(len / 1.6);
      for (let i = 0; i <= n; i++) {
        const k = i / n;
        const along = -len / 2 + k * len;
        bulbs.push([alongX ? along : x, 7.2 - Math.sin(k * Math.PI * 6) ** 2 * 0.5, alongX ? z : along, NEON[i % NEON.length]]);
      }
    }
    const lights = new THREE.InstancedMesh(new THREE.SphereGeometry(0.13, 8, 6), basic(0xffffff), bulbs.length);
    const at = new THREE.Matrix4();
    bulbs.forEach(([x, y, z, c], i) => {
      lights.setMatrixAt(i, at.makeTranslation(x, y, z));
      lights.setColorAt(i, new THREE.Color(c));
    });
    g.add(lights);

    this.addExit();
    this.addDanceFloor();
    this.disco = this.addDisco();
    this.beams = this.addBeams();
    this.addSwings();
    [this.board, this.drawSignMat] = this.addDrawTable();
    [this.bull, this.bullBody] = this.addBull();
    [this.ball, this.scoreMat] = this.addTable();
    this.recordMat = this.addBar();
    this.addBalloons();
    this.addSpeakers();
  }

  private addExit(): void {
    const g = new THREE.Group();
    g.position.set(PARTY_EXIT.x, 0, PARTY_EXIT.z);
    const w = PARTY_EXIT.halfWidth + 0.3;
    const frame = lambert(0xffe14f);
    for (const side of [-1, 1]) g.add(box(0.4, 3.6, 0.4, frame, -0.1, 1.8, side * w));
    g.add(box(0.5, 0.45, w * 2 + 0.4, frame, -0.1, 3.7, 0));
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(w * 2 - 0.4, 3.4), basic(0xbfe6ff));
    glow.rotation.y = -Math.PI / 2;
    glow.position.set(0.05, 1.7, 0);
    g.add(glow);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 1.15), new THREE.MeshBasicMaterial({ map: signTexture("LOBBY", "Walk out this way", "#2b2140", "#ffe14f") }));
    sign.rotation.y = -Math.PI / 2;
    sign.position.set(-0.4, 4.6, 0);
    g.add(sign);
    this.group.add(g);
  }

  private addDanceFloor(): void {
    const n = 5;
    const size = (DANCE_FLOOR.half * 2) / n;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const mat = basic(NEON[(i + j) % NEON.length]);
        const tile = new THREE.Mesh(new THREE.PlaneGeometry(size - 0.08, size - 0.08), mat);
        tile.rotation.x = -Math.PI / 2;
        tile.position.set(DANCE_FLOOR.x - DANCE_FLOOR.half + size * (i + 0.5), 0.015, DANCE_FLOOR.z - DANCE_FLOOR.half + size * (j + 0.5));
        this.group.add(tile);
        this.tiles.push(mat);
      }
    }
  }

  private addDisco(): THREE.Mesh {
    const ball = new THREE.Mesh(new THREE.IcosahedronGeometry(0.9, 2), new THREE.MeshStandardMaterial({ color: 0xdfe6f0, metalness: 0.9, roughness: 0.25, flatShading: true, emissive: 0x3a3a50 }));
    ball.position.set(DANCE_FLOOR.x, 6.6, DANCE_FLOOR.z);
    this.group.add(ball);
    this.group.add(cyl(0.02, 0.02, 1.4, lambert(0x999999), DANCE_FLOOR.x, 7.75, DANCE_FLOOR.z, 6));
    return ball;
  }

  private addBeams(): THREE.Group {
    const g = new THREE.Group();
    g.position.set(DANCE_FLOOR.x, 6.6, DANCE_FLOOR.z);
    const geo = new THREE.ConeGeometry(0.9, 6.4, 16, 1, true);
    geo.translate(0, -3.2, 0);
    for (let i = 0; i < 4; i++) {
      const beam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: NEON[i], transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      beam.rotation.z = 0.45;
      const holder = new THREE.Group();
      holder.rotation.y = (i / 4) * Math.PI * 2;
      holder.add(beam);
      g.add(holder);
    }
    this.group.add(g);
    return g;
  }

  private addSwings(): void {
    const wood = lambert(0xff7a4f);
    const g = new THREE.Group();
    g.position.set(SWING.x, 0, SWING.z);
    for (const side of [-1, 1]) {
      // Tall A-frame legs at each end, spread wide at the floor.
      for (const lean of [-1, 1]) {
        const spread = 1.3;
        const len = Math.hypot(SWING.bar, spread);
        const legM = box(0.26, len, 0.26, wood, side * SWING.postX, SWING.bar / 2, lean * (spread / 2));
        legM.rotation.x = lean * -Math.atan2(spread, SWING.bar);
        g.add(legM);
      }
    }
    const bar = cyl(0.13, 0.13, SWING.postX * 2 + 0.4, wood, 0, SWING.bar, 0);
    bar.rotation.z = Math.PI / 2;
    g.add(bar);
    const rope = lambert(0xf5e6c8);
    const seatMat = lambert(0x4fe3ff);
    for (const sx of SWING.seats) {
      const pivot = new THREE.Group();
      pivot.position.set(sx - SWING.x, SWING.bar, 0);
      const len = SWING_ROPE;
      for (const s of [-1, 1]) pivot.add(cyl(0.03, 0.03, len, rope, s * 0.32, -len / 2, 0, 6));
      pivot.add(box(0.85, 0.08, 0.42, seatMat, 0, -len, 0));
      g.add(pivot);
      this.swings.push({ pivot, angle: 0, amp: 0 });
    }
    this.group.add(g);
  }

  private addBull(): [THREE.Group, THREE.Group] {
    const g = new THREE.Group();
    g.position.set(BULL.x, 0, BULL.z);
    // Padded ring around the bull.
    // A flat mat, so players standing on it keep their feet and ring in view, with a soft rim.
    const mat = new THREE.Mesh(new THREE.CircleGeometry(BULL.ring, 48), lambert(0xff4f6a));
    mat.rotation.x = -Math.PI / 2;
    mat.position.y = 0.004;
    g.add(mat);
    const inner = new THREE.Mesh(new THREE.CircleGeometry(BULL.ring - 0.45, 48), lambert(0xffe14f));
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.007;
    g.add(inner);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(BULL.ring, 0.16, 8, 48), lambert(0xff4f6a));
    rim.rotation.x = -Math.PI / 2;
    g.add(rim);
    g.add(cyl(0.45, 0.85, 0.9, lambert(0x555566), 0, 0.45, 0));
    const body = new THREE.Group();
    body.position.y = BULL_Y;
    body.scale.setScalar(2);
    const hide = lambert(0x6b3b1f);
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.2, 6, 14), hide);
    torso.rotation.x = Math.PI / 2;
    torso.position.y = 0.2;
    body.add(torso);
    const head = box(0.55, 0.5, 0.6, hide, 0, 0.45, 0.95);
    body.add(head);
    body.add(box(0.42, 0.28, 0.2, lambert(0xe8b48c), 0, 0.33, 1.27));
    const horn = lambert(0xfff6e0);
    for (const s of [-1, 1]) {
      const h = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.5, 10), horn);
      h.position.set(s * 0.38, 0.8, 0.95);
      h.rotation.z = s * -1.0;
      body.add(h);
      body.add(box(0.06, 0.06, 0.02, basic(0x111111), s * 0.17, 0.55, 1.26));
      for (const z of [-0.45, 0.45]) {
        const l = cyl(0.09, 0.07, 0.5, hide, s * 0.24, -0.25, z, 8);
        body.add(l);
      }
    }
    const saddle = box(0.62, 0.1, 0.55, lambert(0xff4fd8), 0, 0.64, -0.05);
    body.add(saddle);
    const tail = cyl(0.03, 0.02, 0.6, hide, 0, 0.3, -1.0, 6);
    tail.rotation.x = 0.6;
    body.add(tail);
    g.add(body);
    this.group.add(g);
    return [g, body];
  }

  /** The draw-it table with its drawing on top, and the big board on the north wall that shows the drawing to the room. */
  private addDrawTable(): [{ ctx: CanvasRenderingContext2D; tex: THREE.CanvasTexture; n: number }, THREE.MeshBasicMaterial] {
    const c = document.createElement("canvas");
    c.width = 1024;
    c.height = 576;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    const paper = new THREE.MeshBasicMaterial({ map: tex });

    const wallZ = -PARTY.halfD + 0.06;
    const frameMat = lambert(0xffe14f);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(DRAW_BOARD.w, DRAW_BOARD.h), paper);
    board.position.set(DRAW.x, DRAW_BOARD.y, wallZ + 0.04);
    this.group.add(board);
    this.group.add(box(DRAW_BOARD.w + 0.4, DRAW_BOARD.h + 0.4, 0.06, frameMat, DRAW.x, DRAW_BOARD.y, wallZ));

    const g = new THREE.Group();
    g.position.set(DRAW.x, 0, DRAW.z);
    const wood = lambert(0x4fe3ff);
    g.add(box(DRAW.halfL * 2, 0.08, DRAW.halfW * 2, wood, 0, DRAW.h, 0));
    // The same drawing on a sheet of paper on the table top, the right way up for the one drawing (who faces north).
    const sheet = new THREE.Mesh(new THREE.PlaneGeometry(DRAW.halfL * 1.8, DRAW.halfL * 1.8 * (9 / 16)), paper);
    sheet.rotation.x = -Math.PI / 2;
    sheet.position.y = DRAW.h + 0.045;
    g.add(sheet);
    const legMat = lambert(0x333344);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.1, DRAW.h, 0.1, legMat, sx * (DRAW.halfL - 0.2), DRAW.h / 2, sz * (DRAW.halfW - 0.15)));
    // A jar of big crayons.
    g.add(cyl(0.14, 0.14, 0.3, lambert(0xffffff, { transparent: true, opacity: 0.5 }), DRAW.halfL - 0.3, DRAW.h + 0.19, -DRAW.halfW + 0.3, 12));
    INK_COLORS.slice(0, 5).forEach((col, i) => {
      const crayon = cyl(0.025, 0.025, 0.45, lambert(new THREE.Color(col).getHex()), DRAW.halfL - 0.3 + (i - 2) * 0.05, DRAW.h + 0.3, -DRAW.halfW + 0.3 + ((i % 2) - 0.5) * 0.06, 6);
      crayon.rotation.z = (i - 2) * 0.12;
      g.add(crayon);
    });
    // A sign on the table's front, facing the room, saying who draws and how long the word is.
    const signMat = new THREE.MeshBasicMaterial({ map: signTexture("DRAW IT", "Walk up to draw - guess in the chat", "#2b2140", "#ffe14f") });
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), signMat);
    sign.position.set(0, 0.48, DRAW.halfW + 0.02);
    g.add(sign);
    this.group.add(g);
    return [{ ctx, tex, n: -1 }, signMat];
  }

  /** Ink from the server: a piece for the current round, an empty piece that wipes the board, or a whole round. */
  onInk(n: number, piece?: number[], all?: number[][]): void {
    const b = this.board;
    const { width: w, height: h } = b.ctx.canvas;
    if (all || n !== b.n || !piece || piece.length === 0) {
      b.ctx.fillStyle = "#ffffff";
      b.ctx.fillRect(0, 0, w, h);
      b.n = n;
      this.inkPieces = 0;
    }
    this.inkPieces += all ? all.length : piece && piece.length > 0 ? 1 : 0;
    for (const p of all ?? (piece ? [piece] : [])) drawInk(b.ctx, p, w, h);
    b.tex.needsUpdate = true;
  }

  private addTable(): [THREE.Mesh, THREE.SpriteMaterial] {
    const g = new THREE.Group();
    g.position.set(TABLE.x, 0, TABLE.z);
    const top = canvasTexture(256, 140, (c) => {
      c.fillStyle = "#1f6fd1";
      c.fillRect(0, 0, 256, 140);
      c.strokeStyle = "#ffffff";
      c.lineWidth = 4;
      c.strokeRect(3, 3, 250, 134);
      c.beginPath();
      c.moveTo(0, 70);
      c.lineTo(256, 70);
      c.stroke();
    });
    const table = new THREE.Mesh(new THREE.BoxGeometry(TABLE.halfL * 2, 0.08, TABLE.halfW * 2), [lambert(0x174f96), lambert(0x174f96), lambert(0xffffff, { map: top }), lambert(0x174f96), lambert(0x174f96), lambert(0x174f96)]);
    table.position.y = TABLE.h;
    g.add(table);
    const legMat = lambert(0x333344);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.1, TABLE.h, 0.1, legMat, sx * (TABLE.halfL - 0.3), TABLE.h / 2, sz * (TABLE.halfW - 0.2)));
    g.add(box(0.03, 0.22, TABLE.halfW * 2 + 0.2, new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 }), 0, TABLE.h + 0.15, 0));
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), basic(0xffffff));
    ball.position.set(0, TABLE.h + 0.3, 0);
    g.add(ball);
    for (const side of [0, 1]) {
      const paddle = new THREE.Group();
      const face = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.04, 20), lambert(side === 0 ? 0xff4f6a : 0x222222));
      face.rotation.z = Math.PI / 2;
      paddle.add(face);
      const handle = box(0.05, 0.25, 0.06, lambert(0xc68b4f), 0, -0.25, 0);
      paddle.add(handle);
      paddle.position.set((side === 0 ? -1 : 1) * (TABLE.halfL + 0.15), TABLE.h + 0.3, 0);
      g.add(paddle);
      this.paddles.push(paddle);
    }
    // Scoreboard above the table, readable from the room.
    // The scoreboard hangs over the table and always turns to face the viewer, so both ends can read it.
    const scoreMat = new THREE.SpriteMaterial({ map: signTexture("PING PONG", "Walk to an end to play", "#2b2140", "#4fe3ff") });
    const board = new THREE.Sprite(scoreMat);
    board.scale.set(3.6, 0.9, 1);
    board.position.set(0, 3.4, 0);
    g.add(board);
    g.add(cyl(0.015, 0.015, 4, legMat, 0, 5.85, 0, 6));
    this.group.add(g);
    return [ball, scoreMat];
  }

  private addBar(): THREE.MeshBasicMaterial {
    const g = new THREE.Group();
    const cx = (BAR.x0 + BAR.x1) / 2;
    g.position.set(cx, 0, BAR.z);
    const len = BAR.x1 - BAR.x0;
    g.add(box(len, 1.05, BAR.depth, lambert(0x8a4b2a), 0, 0.525, 0));
    g.add(box(len + 0.2, 0.08, BAR.depth + 0.2, lambert(0x2b2140), 0, 1.09, 0));
    // A neon strip along the front.
    g.add(box(len, 0.06, 0.02, basic(0xff4fd8), 0, 0.85, -BAR.depth / 2 - 0.01));
    // Cocktails on the west half.
    const glass = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.45 });
    for (let i = 0; i < 6; i++) {
      const x = -len / 2 + 1 + i * 0.75;
      const drink = lambert([0xff4f6a, 0x7dff6b, 0x4fe3ff, 0xffe14f, 0xff7a4f, 0xa66bff][i]);
      g.add(cyl(0.12, 0.08, 0.3, glass, x, 1.28, -0.1, 12));
      g.add(cyl(0.11, 0.075, 0.2, drink, x, 1.24, -0.1, 12));
      const straw = cyl(0.012, 0.012, 0.35, basic(0xffffff), x + 0.05, 1.45, -0.1, 6);
      straw.rotation.z = 0.25;
      g.add(straw);
      const umbrella = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.06, 10), lambert(NEON[(i + 2) % NEON.length]));
      umbrella.position.set(x - 0.05, 1.55, -0.1);
      g.add(umbrella);
    }
    // A jar and a plate of magic cookies on the east half.
    const cookieMat = lambert(0xc68642);
    const chip = basic(0x3b2314);
    const leaf = basic(0x3fa34d);
    g.add(cyl(0.5, 0.45, 0.04, lambert(0xffffff), 3, 1.15, -0.1, 24));
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const r = i === 6 ? 0 : 0.28;
      const y = i === 6 ? 1.24 : 1.19;
      const c = cyl(0.13, 0.13, 0.04, cookieMat, 3 + Math.cos(a) * r, y, -0.1 + Math.sin(a) * r, 14);
      g.add(c);
      g.add(box(0.03, 0.01, 0.03, chip, 3 + Math.cos(a) * r + 0.04, y + 0.025, -0.1 + Math.sin(a) * r));
      g.add(box(0.05, 0.01, 0.02, leaf, 3 + Math.cos(a) * r - 0.04, y + 0.025, -0.1 + Math.sin(a) * r + 0.03));
    }
    const jar = cyl(0.22, 0.22, 0.45, new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.4 }), 4.5, 1.36, 0, 16);
    g.add(jar);
    for (let i = 0; i < 4; i++) g.add(cyl(0.13, 0.13, 0.04, cookieMat, 4.5, 1.18 + i * 0.07, 0, 14));
    // Little signs on the counter.
    const tag = (text: string, x: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 0.5), new THREE.MeshBasicMaterial({ map: signTexture(text, "", "#2b2140", "#ffe14f") }));
      m.position.set(x, 1.9, -BAR.depth / 2 + 0.1);
      g.add(m);
      g.add(box(0.04, 0.7, 0.04, lambert(0x333344), x, 1.5, -BAR.depth / 2 + 0.12));
    };
    tag("DRINKS", -len / 2 + 2.9);
    tag("MAGIC COOKIES", 3.6);
    // Shelves of bottles behind the bar.
    const shelf = lambert(0x5a3a22);
    for (const y of [2, 3]) {
      g.add(box(len, 0.08, 0.5, shelf, 0, y, PARTY.halfD - BAR.z - 0.3));
      for (let i = 0; i < 18; i++) {
        const x = -len / 2 + 0.4 + i * (len - 0.8) / 17;
        g.add(cyl(0.08, 0.1, 0.42, lambert(NEON[(i + y) % NEON.length]), x, y + 0.25, PARTY.halfD - BAR.z - 0.3, 8));
      }
    }
    this.group.add(g);
    // The bull ride record, on a stand beside the bull's ring.
    const recordMat = new THREE.MeshBasicMaterial({ map: signTexture("BULL RECORD", "Nobody yet - hop on!", "#2b2140", "#ff7a4f") });
    const record = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.9), recordMat);
    record.position.set(BULL.x, 3.4, BULL.z - BULL.ring - 0.6);
    this.group.add(record);
    for (const s of [-1, 1]) this.group.add(box(0.08, 3, 0.08, lambert(0x333344), BULL.x + s * 1.4, 1.5, BULL.z - BULL.ring - 0.65));
    return recordMat;
  }

  private addBalloons(): void {
    const spots: [number, number][] = [[-20, -14], [20, -14], [-20, 14], [20, 14], [-4, -14.5], [4, -14.5], [20, -6], [20, 6]];
    spots.forEach(([x, z], k) => {
      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(new THREE.SphereGeometry(0.4, 14, 10), lambert(NEON[(k + i) % NEON.length]));
        b.scale.y = 1.2;
        const y = 2.6 + i * 0.35;
        b.position.set(x + (i - 1) * 0.5, y, z + (i % 2) * 0.3);
        this.group.add(b);
        this.balloons.push({ m: b, y, p: k * 1.7 + i });
      }
    });
  }

  private addSpeakers(): void {
    const mat = lambert(0x1b1b24);
    const cone = basic(0x444455);
    for (const { x, z } of SPEAKERS) {
      this.group.add(box(1, 2.2, 0.9, mat, x, 1.1, z));
      for (const y of [0.6, 1.5]) {
        const c = new THREE.Mesh(new THREE.CircleGeometry(0.3, 20), cone);
        c.position.set(x, y, z + 0.46);
        this.group.add(c);
      }
    }
  }

  /** Server time now, from the latest summary's clock. */
  serverNow(): number {
    return performance.now() + (Number.isNaN(this.offset) ? 0 : this.offset);
  }

  onSummary(s: PartySummary | undefined): void {
    if (!s) return;
    const sample = s.now - performance.now();
    // Follow the server clock smoothly; jitter in message delivery should not shake the ball.
    this.offset = Number.isNaN(this.offset) ? sample : this.offset + (sample - this.offset) * 0.1;
    if (this.state && s.pong.at !== this.state.pong.at && s.pong.from !== this.state.pong.from) this.lastHitAt[s.pong.from] = performance.now();
    this.state = s;
    const scoreKey = `${s.pong.on}:${s.pong.a}:${s.pong.b}:${this.pongNames.join("|")}`;
    if (scoreKey !== this.scoreKey) {
      this.scoreKey = scoreKey;
      this.scoreMat.map?.dispose();
      this.scoreMat.map = s.pong.on
        ? signTexture(`${s.pong.a} : ${s.pong.b}`, `${this.pongNames[0] || "Robot"} v ${this.pongNames[1] || "Robot"}`, "#2b2140", "#4fe3ff")
        : signTexture("PING PONG", "Walk to an end to play", "#2b2140", "#4fe3ff");
      this.scoreMat.needsUpdate = true;
    }
    const drawKey = `${s.draw.by}:${s.draw.blanks}`;
    if (drawKey !== this.drawKey) {
      this.drawKey = drawKey;
      this.drawSignMat.map?.dispose();
      this.drawSignMat.map = s.draw.by
        ? signTexture(`${s.draw.by} is drawing`, s.draw.blanks, "#2b2140", "#ffe14f")
        : signTexture("DRAW IT", "Walk up to draw - guess in the chat", "#2b2140", "#ffe14f");
      this.drawSignMat.needsUpdate = true;
    }
    const recordKey = `${s.best}:${s.bestBy}`;
    if (recordKey !== this.recordKey) {
      this.recordKey = recordKey;
      this.recordMat.map?.dispose();
      this.recordMat.map = signTexture("BULL RECORD", s.best > 0 ? `${s.bestBy} - ${(s.best / 1000).toFixed(1)} s` : "Nobody yet - hop on!", "#2b2140", "#ff7a4f");
      this.recordMat.needsUpdate = true;
    }
  }

  /** Where the ping pong ball is, in party room metres along the table (x) and height, or null with no game on. */
  ballAt(): { u: number; from: 0 | 1 } | null {
    const s = this.state;
    if (!s?.pong.on) return null;
    const u = (this.serverNow() - s.pong.at) / s.pong.dur;
    return { u, from: s.pong.from };
  }

  /** The lobby's party door glows to the beat even while the hall itself is out of sight. */
  updateDoor(t: number): void {
    const beat = Math.floor(t * 2);
    (this.lobbyGlow.material as THREE.MeshBasicMaterial).color.setHex(NEON[beat % 3 === 0 ? 0 : beat % 3 === 1 ? 5 : 1]);
  }

  update(dt: number, t: number): void {
    this.updateDoor(t);
    // Dance floor tiles change colour on the beat (about 120 per minute).
    const beat = Math.floor(t * 2);
    this.tiles.forEach((m, i) => m.color.setHex(NEON[(i * 7 + beat * 3 + ((i + beat) % 2)) % NEON.length]));
    this.disco.rotation.y = t * 0.6;
    this.beams.rotation.y = t * 0.9;
    for (const b of this.balloons) b.m.position.y = b.y + Math.sin(t * 1.3 + b.p) * 0.15;

    // Swings: as high as the server says their riders pumped them, all in step on the server's clock.
    const st = this.state;
    const now = this.serverNow();
    this.swings.forEach((s, i) => {
      const target = st?.swing?.[i] ?? 0;
      // Ease toward a pump's new height rather than jumping, so the seat never teleports.
      s.amp += (target - s.amp) * (1 - Math.exp(-dt * 2.5));
      s.angle = Math.sin((now / SWING_PERIOD_MS) * Math.PI * 2 + i * 1.3) * s.amp;
      s.pivot.rotation.x = s.angle;
    });

    // The bull stands still facing east until someone rides, then shakes harder every second; idle, it only breathes.
    const riding = st && st.bull > 0 ? Math.max(0, (now - st.bull) / 1000) : -1;
    if (riding < 0) {
      this.bullBody.rotation.set(0, 0, 0);
      this.bullBody.position.y = BULL_Y + Math.sin(t * 1.5) * 0.03;
      this.bull.rotation.y = Math.PI / 2;
    } else {
      const m = bullMotion(riding, st!.bull);
      this.bullBody.rotation.set(m.pitch, 0, m.roll);
      this.bullBody.position.y = BULL_Y + m.lift;
      this.bull.rotation.y = Math.PI / 2 + m.yaw;
    }

    // Ping pong ball: flies from one end to the other with one bounce on the far half.
    const b = this.ballAt();
    const end = (side: 0 | 1) => (side === 0 ? -1 : 1) * (TABLE.halfL + 0.15);
    if (!b) {
      this.ball.visible = false;
    } else {
      this.ball.visible = true;
      const u = Math.max(0, Math.min(1.25, b.u));
      const x0 = end(b.from);
      const x1 = -x0;
      const x = x0 + (x1 - x0) * u;
      const y = u < 0.62 ? TABLE.h + 0.06 + Math.sin((Math.PI * u) / 0.62) * 0.45 + (1 - u / 0.62) * 0.25 : TABLE.h + 0.06 + Math.sin((Math.PI * (u - 0.62)) / 0.76) * 0.4;
      const wobble = Math.sin((st?.pong.at ?? 0) * 0.37) * 0.6;
      this.ball.position.set(x, b.u < 0 ? TABLE.h + 0.31 : y, Math.sin(Math.PI * u) * wobble);
      if (b.u < 0) this.ball.position.x = x0;
    }
    this.paddles.forEach((p, side) => {
      const since = (performance.now() - this.lastHitAt[side]) / 1000;
      p.rotation.y = since < 0.25 ? (side === 0 ? -1 : 1) * Math.sin((since / 0.25) * Math.PI) * 0.9 : 0;
      if (b) p.position.z += ((b.from === side ? 0 : this.ball.position.z) - p.position.z) * (1 - Math.exp(-dt * 8));
    });
  }

  /** The world pose for a player held by an act: on a swing seat, on the bull or at a ping pong end. */
  /** The ride's seconds so far and its seed, for the rider's balance; null when nobody rides. */
  bullRide(): { sec: number; seed: number } | null {
    const st = this.state;
    return st && st.bull > 0 ? { sec: Math.max(0, (this.serverNow() - st.bull) / 1000), seed: st.bull } : null;
  }

  seatPose(act: Exclude<Act, "">, lean = 0): SeatPose {
    const o = this.group.position;
    if (act === "swing1" || act === "swing2") {
      const s = this.swings[act === "swing1" ? 0 : 1];
      const p = new THREE.Vector3(0, -SWING_ROPE + 0.04 - SIT.hips, SIT.back);
      s.pivot.updateWorldMatrix(true, false);
      s.pivot.localToWorld(p);
      return { x: p.x, y: p.y, z: p.z, q: s.pivot.getWorldQuaternion(new THREE.Quaternion()), sit: true };
    }
    if (act === "bull") {
      // The rider tips about the saddle by their lean (right is positive), on top of the bull's own roll.
      const k = this.bullBody.scale.x;
      const saddle = new THREE.Vector3(0, 0.69, -0.05);
      const tip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.max(-1.4, Math.min(1.4, lean)) * LEAN_RAD * (Math.abs(lean) >= FALL_AT ? 1.4 : 1));
      const p = new THREE.Vector3(0, -SIT.hips / k, SIT.back / k).applyQuaternion(tip).add(saddle);
      this.bullBody.updateWorldMatrix(true, false);
      this.bullBody.localToWorld(p);
      return { x: p.x, y: p.y, z: p.z, q: this.bullBody.getWorldQuaternion(new THREE.Quaternion()).multiply(tip), sit: true };
    }
    if (act === "draw") {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      return { x: o.x + DRAW.x, y: 0, z: o.z + DRAW.z + DRAW.halfW + 0.6, q, sit: false };
    }
    const side = act === "pongA" ? -1 : 1;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, side < 0 ? Math.PI / 2 : (3 * Math.PI) / 2, 0));
    return { x: o.x + TABLE.x + side * (TABLE.halfL + 0.7), y: 0, z: o.z + TABLE.z, q, sit: false };
  }
}

/** A dizzy player sways where everyone can see it. */
export function swayFor(buzz: number | undefined, t: number, phase: number): number {
  return buzz && buzz & BUZZ_DRINK ? Math.sin(t * 2.3 + phase) * 0.16 : buzz ? Math.sin(t * 1.4 + phase) * 0.07 : 0;
}
