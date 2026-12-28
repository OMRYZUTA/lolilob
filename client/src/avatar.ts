import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { DANCE_MOVES } from "../../shared/protocol.ts";
import { makeHair } from "./hair.ts";

// Robot by Tomas Laulhe (Quaternius), CC0 1.0, as published in the three.js examples.
const MODEL_URL = "/models/robot.glb";
const HEIGHT = 1.9;

let template: GLTF | null = null;
let scale = 1;
let footOffset = 0;
/** Where hair sits on the Head bone: the head's base centre and half width, in the bone's own units. */
const headFrame = { x: 0, y: 0, z: 0, unit: 1 };

let loading: Promise<void> | null = null;

/** Shares one download between callers; a failed load is forgotten so the next call retries. */
export function loadAvatarModel(): Promise<void> {
  if (template) return Promise.resolve();
  loading ??= new GLTFLoader()
    .loadAsync(MODEL_URL)
    .then((gltf) => {
      const box = new THREE.Box3().setFromObject(gltf.scene);
      scale = HEIGHT / (box.max.y - box.min.y);
      footOffset = -box.min.y * scale;
      measureHead(gltf.scene);
      template = gltf;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

const isHead = (o: THREE.Object3D): o is THREE.Bone => o instanceof THREE.Bone && o.name === "Head";

/** Measures the head's shell (its "Main" coloured part) in the Head bone's space, so hair fits it whatever the bone's scale. */
function measureHead(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  let bone: THREE.Bone | undefined;
  root.traverse((o) => {
    if (!bone && isHead(o)) bone = o;
  });
  if (!bone) return;
  const toBone = bone.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  bone.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || (o.material as THREE.Material).name !== "Main") return;
    o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toBone, o.matrixWorld)));
  });
  if (box.isEmpty()) return;
  headFrame.x = (box.min.x + box.max.x) / 2;
  headFrame.y = box.min.y;
  headFrame.z = (box.min.z + box.max.z) / 2;
  headFrame.unit = (box.max.x - box.min.x) / 2;
}

function labelTexture(text: string, fill = "#fff"): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 384;
  c.height = 96;
  const g = c.getContext("2d")!;
  g.font = "700 44px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = 10;
  g.strokeStyle = "rgba(43,33,64,.85)";
  g.strokeText(text, 192, 50, 360);
  g.fillStyle = fill;
  g.fillText(text, 192, 50, 360);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Seconds a chat line stays over its speaker's robot. */
const SAY_SECONDS = 6;
const BUBBLE_W = 512;
const BUBBLE_LINES = 3;
/** Metres wide; the canvas is drawn at BUBBLE_W pixels across. */
const BUBBLE_SIZE = 2.8;
/** Each new bubble draws over older ones, so the latest line stays readable when two robots stand close. */
let bubbleOrder = 12;

/** A white speech bubble with up to three wrapped lines; a longer line ends with an ellipsis. */
function bubbleTexture(text: string): { tex: THREE.CanvasTexture; aspect: number } {
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const font = "600 34px system-ui, sans-serif";
  g.font = font;
  const maxW = BUBBLE_W - 56;
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (g.measureText(next).width <= maxW) {
      line = next;
      continue;
    }
    if (line) lines.push(line);
    line = word;
    // A single word too wide for the bubble is cut to fit.
    while (g.measureText(line).width > maxW) {
      let cut = Array.from(line);
      while (cut.length > 1 && g.measureText(cut.join("")).width > maxW) cut = cut.slice(0, -1);
      lines.push(cut.join(""));
      line = Array.from(line).slice(cut.length).join("");
    }
  }
  if (line) lines.push(line);
  if (lines.length > BUBBLE_LINES) {
    lines.length = BUBBLE_LINES;
    let last = Array.from(lines[BUBBLE_LINES - 1]);
    while (last.length > 1 && g.measureText(`${last.join("")}...`).width > maxW) last = last.slice(0, -1);
    lines[BUBBLE_LINES - 1] = `${last.join("")}...`;
  }
  const lineH = 42;
  const pad = 20;
  const tail = 22;
  const textW = Math.max(...lines.map((l) => g.measureText(l).width));
  const boxW = Math.min(BUBBLE_W - 8, Math.max(120, textW + pad * 2 + 8));
  const boxH = lines.length * lineH + pad * 2 - 6;
  c.width = BUBBLE_W;
  c.height = boxH + tail + 8;
  // Resizing the canvas resets its drawing state.
  g.font = font;
  const x0 = (BUBBLE_W - boxW) / 2;
  g.beginPath();
  g.roundRect(x0, 4, boxW, boxH, 22);
  g.moveTo(BUBBLE_W / 2 - 16, boxH + 2);
  g.lineTo(BUBBLE_W / 2, boxH + tail);
  g.lineTo(BUBBLE_W / 2 + 16, boxH + 2);
  g.fillStyle = "rgba(255,255,255,.96)";
  g.strokeStyle = "rgba(43,33,64,.55)";
  g.lineWidth = 4;
  g.fill();
  g.stroke();
  // Cover the seam where the tail meets the box.
  g.fillRect(BUBBLE_W / 2 - 14, boxH - 4, 28, 8);
  g.fillStyle = "#2b2140";
  g.textAlign = "center";
  g.textBaseline = "middle";
  lines.forEach((l, i) => g.fillText(l, BUBBLE_W / 2, 4 + pad + lineH / 2 - 3 + i * lineH));
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return { tex, aspect: c.height / c.width };
}

/**
 * How each entry of DANCE_MOVES is drawn: a clip from the robot model, its speed, how long the move lasts,
 * and a body motion on top (seconds in, returns a turn in radians, a sideways and a forward offset and a lift in metres).
 */
interface DanceStyle {
  clip: string;
  speed: number;
  seconds: number;
  body(t: number, length: number): { turn: number; side: number; back: number; lift: number };
}
const still = { turn: 0, side: 0, back: 0, lift: 0 };
const DANCE_STYLES: Record<(typeof DANCE_MOVES)[number], DanceStyle> = {
  "Robot groove": { clip: "Dance", speed: 1, seconds: 3.3, body: () => still },
  // Two full turns that speed up and slow down.
  Spin: { clip: "Dance", speed: 1.3, seconds: 2.6, body: (t, n) => ({ ...still, turn: 4 * Math.PI * (0.5 - 0.5 * Math.cos((Math.PI * t) / n)) }) },
  // Legs walk forward while the body glides back, then the clip runs backwards as it glides home.
  Moonwalk: { clip: "Walking", speed: 0.8, seconds: 3, body: (t, n) => ({ ...still, back: -1.4 * Math.sin((Math.PI * t) / n) }) },
  "Head bang": { clip: "Yes", speed: 2.2, seconds: 2.6, body: (t) => ({ ...still, lift: 0.06 * Math.abs(Math.sin(t * Math.PI * 2.6)) }) },
  Shuffle: { clip: "No", speed: 1.6, seconds: 2.8, body: (t) => ({ ...still, side: 0.45 * Math.sin(t * Math.PI * 1.6), turn: 0.35 * Math.sin(t * Math.PI * 1.6) }) },
  // A punch to one side, then the other.
  "Disco punch": { clip: "Punch", speed: 1.2, seconds: 2.8, body: (t) => ({ ...still, turn: Math.floor((t * 1.2) / 0.83) % 2 === 0 ? 0.6 : -0.6 }) },
  // Three hops in a row, each one timed to the jump clip.
  Pogo: { clip: "Jump", speed: 1, seconds: 0.71 * 3, body: (t) => ({ ...still, lift: 0.55 * Math.sin(Math.PI * ((t / 0.71) % 1)) }) },
};
// One name tag texture per move, shared by every robot.
const danceTags = new Map<number, THREE.CanvasTexture>();
const danceTag = (move: number) => {
  let t = danceTags.get(move);
  if (!t) danceTags.set(move, (t = labelTexture(`${DANCE_MOVES[move]}!`, "#ffd166")));
  return t;
};

export interface Avatar {
  group: THREE.Group;
  /** Advance animation; walking and idle follow `moving`. */
  update(dt: number, moving: boolean): void;
  wave(): void;
  /** Hops off the ground once; the robot keeps walking if it was. */
  jump(): void;
  /** Metres the robot is off the ground right now. */
  lift(): number;
  /** Shows sound rings on the floor around the robot while its player is talking. */
  talk(on: boolean): void;
  /** Holds a pose instead of standing idle: sitting (a swing or the bull) or dancing; null stands again. */
  pose(kind: "sit" | "dance" | null): void;
  /** Plays one of DANCE_MOVES with its name over the robot; walking stops it. */
  dance(move: number): void;
  /** The DANCE_MOVES index playing right now, or -1. */
  dancing(): number;
  /** Shows a chat line in a speech bubble over the robot for a few seconds. */
  say(text: string): void;
  /** The chat line in the bubble right now, or "". */
  saying(): string;
  dispose(): void;
}

/** The robot faces local +z, so rotation.y = atan2(vx, vz) turns it toward its walk direction. */
export function makeAvatar(name: string, hue: number, isLocal: boolean, hair: number): Avatar {
  if (!template) throw new Error("avatar model not loaded");
  const group = new THREE.Group();
  const model = SkeletonUtils.clone(template.scene);
  model.scale.setScalar(scale);
  model.position.y = footOffset;

  // Each player gets their own body colour, so only the "Main" material is cloned; the rest stay shared.
  const owned: THREE.Material[] = [];
  model.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const base = o.material as THREE.MeshStandardMaterial;
    if (base.name !== "Main") return;
    const mat = base.clone();
    mat.color.setHSL(hue / 360, 0.7, 0.55);
    o.material = mat;
    owned.push(mat);
  });
  // The hair rides on the Head bone, so it nods, bangs and turns with the head.
  let head: THREE.Bone | undefined;
  model.traverse((o) => {
    if (!head && isHead(o)) head = o;
  });
  if (head) {
    const h = makeHair(hair);
    h.position.set(headFrame.x, headFrame.y, headFrame.z);
    h.scale.setScalar(headFrame.unit);
    head.add(h);
  }
  group.add(model);

  const mixer = new THREE.AnimationMixer(model);
  const clip = (n: string) => mixer.clipAction(THREE.AnimationClip.findByName(template!.animations, n)!);
  const idle = clip("Idle");
  const walk = clip("Walking");
  const wave = clip("Wave");
  const hop = clip("Jump");
  const sit = clip("Sitting");
  const dance = clip("Dance");
  // Sitting down plays once and stays seated.
  sit.setLoop(THREE.LoopOnce, 1);
  sit.clampWhenFinished = true;
  let posed: THREE.AnimationAction | null = null;
  for (const once of [wave, hop]) {
    once.setLoop(THREE.LoopOnce, 1);
    once.clampWhenFinished = true;
  }
  let current = idle;
  idle.play();
  let waving = false;
  // Seconds since the jump started; the body lift follows the clip's length.
  let hopT = -1;
  const hopLength = hop.getClip().duration;
  // Each move gets its own copy of its clip so looping it never changes the one-shot jump or wave.
  const danceActions = DANCE_MOVES.map((name) => {
    const style = DANCE_STYLES[name];
    const a = mixer.clipAction(THREE.AnimationClip.findByName(template!.animations, style.clip)!.clone());
    a.setLoop(THREE.LoopRepeat, Infinity);
    return a;
  });
  let danceMove = -1;
  let danceT = 0;
  mixer.addEventListener("finished", (e) => {
    if (e.action === wave) waving = false;
  });
  const play = (next: THREE.AnimationAction) => {
    if (next === current) return;
    next.reset().fadeIn(0.2).play();
    current.fadeOut(0.2);
    current = next;
  };
  const start = (action: THREE.AnimationAction) => {
    if (current === action) {
      // Fading the action out and in at once would leave it at zero weight, showing the bind pose.
      action.reset().play();
      return;
    }
    action.reset().fadeIn(0.15).play();
    current.fadeOut(0.15);
    current = action;
  };

  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.55, 24),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22 }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.01;
  group.add(shadow);

  if (isLocal) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.75, 32), new THREE.MeshBasicMaterial({ color: 0xffd166 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.02;
    group.add(ring);
  }

  const rings = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.0, 40), new THREE.MeshBasicMaterial({ color: 0x2ec4b6, transparent: true, opacity: 0.8 }));
  rings.rotation.x = -Math.PI / 2;
  rings.position.y = 0.03;
  rings.visible = false;
  group.add(rings);
  let talking = false;
  let ringT = 0;

  const tex = labelTexture(name);
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  label.scale.set(2.4, 0.6, 1);
  label.position.y = HEIGHT + 0.55;
  label.renderOrder = 10;
  group.add(label);
  const tagMaterial = new THREE.SpriteMaterial({ depthTest: false, transparent: true });
  const tag = new THREE.Sprite(tagMaterial);
  tag.scale.set(2.2, 0.55, 1);
  tag.renderOrder = 11;
  tag.visible = false;
  group.add(tag);
  const bubbleMaterial = new THREE.SpriteMaterial({ depthTest: false, transparent: true });
  const bubble = new THREE.Sprite(bubbleMaterial);
  bubble.renderOrder = 12;
  bubble.visible = false;
  group.add(bubble);
  let bubbleTex: THREE.CanvasTexture | null = null;
  let said = "";
  let sayT = 0;
  let bubbleH = 0;

  return {
    group,
    update(dt, moving) {
      rings.visible = talking;
      if (talking) {
        ringT = (ringT + dt * 1.6) % 1;
        rings.scale.setScalar(0.8 + ringT * 0.9);
        (rings.material as THREE.MeshBasicMaterial).opacity = 0.8 * (1 - ringT);
      }
      if (moving) waving = false;
      let lift = 0;
      if (hopT >= 0) {
        hopT += dt;
        if (hopT >= hopLength) hopT = -1;
        else lift = Math.sin((Math.PI * hopT) / hopLength) * 0.7;
      }
      let body = still;
      if (danceMove >= 0) {
        const style = DANCE_STYLES[DANCE_MOVES[danceMove]];
        danceT += dt;
        // Walking off ends the dance, as it ends a wave.
        if (moving || danceT >= style.seconds) danceMove = -1;
        else {
          body = style.body(danceT, style.seconds);
          if (style.clip === "Walking") danceActions[danceMove].timeScale = (danceT < style.seconds / 2 ? 1 : -1) * style.speed;
        }
      }
      tag.visible = danceMove >= 0;
      lift = Math.max(lift, body.lift);
      // A jump started while walking keeps the legs walking; standing still plays the full jump pose.
      play(hopT >= 0 && !moving ? hop : danceMove >= 0 ? danceActions[danceMove] : waving ? wave : moving ? walk : (posed ?? idle));
      model.position.set(body.side, footOffset + lift, body.back);
      model.rotation.y = body.turn;
      // The name rises with the robot so its head never covers the label.
      label.position.set(body.side, HEIGHT + 0.55 + lift, body.back);
      tag.position.set(body.side, HEIGHT + 1.1 + lift, body.back);
      if (said && (sayT += dt) >= SAY_SECONDS) said = "";
      bubble.visible = said !== "";
      // The bubble sits over the name, and over the dance move's name while one plays.
      if (said) bubble.position.set(body.side, HEIGHT + (tag.visible ? 1.45 : 0.9) + lift + bubbleH / 2, body.back);
      shadow.position.set(body.side, 0.01, body.back);
      shadow.scale.setScalar(1 - lift * 0.5);
      mixer.update(dt);
    },
    wave() {
      waving = true;
      start(wave);
    },
    jump() {
      hopT = 0;
      start(hop);
    },
    talk(on) {
      talking = on;
    },
    lift() {
      return model.position.y - footOffset;
    },
    pose(kind) {
      posed = kind === "sit" ? sit : kind === "dance" ? dance : null;
    },
    dance(move) {
      if (!DANCE_MOVES[move]) return;
      waving = false;
      danceMove = move;
      danceT = 0;
      const action = danceActions[move];
      action.timeScale = DANCE_STYLES[DANCE_MOVES[move]].speed;
      tagMaterial.map = danceTag(move);
      tagMaterial.needsUpdate = true;
      start(action);
    },
    dancing() {
      return danceMove;
    },
    say(text) {
      bubbleTex?.dispose();
      const b = bubbleTexture(text);
      bubbleTex = b.tex;
      bubbleMaterial.map = b.tex;
      bubbleMaterial.needsUpdate = true;
      bubbleH = BUBBLE_SIZE * b.aspect;
      bubble.scale.set(BUBBLE_SIZE, bubbleH, 1);
      bubble.renderOrder = ++bubbleOrder;
      said = text;
      sayT = 0;
    },
    saying() {
      return said;
    },
    dispose() {
      bubbleTex?.dispose();
      mixer.stopAllAction();
      tex.dispose();
      for (const m of owned) m.dispose();
      // The move name textures are shared between robots, so only this robot's material goes.
      for (const m of [shadow.material, label.material, rings.material, tagMaterial, bubbleMaterial]) (m as THREE.Material).dispose();
      shadow.geometry.dispose();
      rings.geometry.dispose();
    },
  };
}
