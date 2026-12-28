import * as THREE from "three";
import { HAIR_STYLES } from "../../shared/protocol.ts";

/**
 * Hair for the robot, in head units: the head's half width is 1, its base sits at y = 0 and its face looks along +z.
 * The head is a barrel up to y 0.67 under a dome that tops out at y 1.12; the eyebrows stick out at the front
 * between y 0.8 and 0.93, so every style keeps the front of the dome clear down to the brows.
 */
const COLOR = 0x3d2a22;
const material = new THREE.MeshStandardMaterial({ color: COLOR, roughness: 0.85, flatShading: true });
// Long hair is an open curtain, so both of its sides show.
const curtainMaterial = new THREE.MeshStandardMaterial({ color: COLOR, roughness: 0.85, flatShading: true, side: THREE.DoubleSide });
const tieMaterial = new THREE.MeshStandardMaterial({ color: 0xff6b6b, roughness: 0.6, flatShading: true });

// The dome is wrapped in an ellipsoid shell centred here; it clears the dome everywhere by a few hundredths.
const CAP_Y = 0.45;
const CAP_R = 1.07;
const CAP_H = 0.74;

/**
 * An ellipsoid shell over the dome, open at the bottom. `edge(phi)` gives the shell's lower edge as a polar angle
 * from the crown at each azimuth (0 faces forward), so the fringe can sit higher than the back.
 */
function shell(edge: (phi: number) => number): THREE.BufferGeometry {
  const around = 20;
  const down = 7;
  const pos: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= around; i++) {
    const phi = (i / around) * Math.PI * 2;
    const maxTheta = edge(phi);
    for (let j = 0; j <= down; j++) {
      const theta = (j / down) * maxTheta;
      pos.push(CAP_R * Math.sin(theta) * Math.sin(phi), CAP_Y + CAP_H * Math.cos(theta), CAP_R * Math.sin(theta) * Math.cos(phi));
    }
  }
  for (let i = 0; i < around; i++) {
    for (let j = 0; j < down; j++) {
      const a = i * (down + 1) + j;
      const b = a + down + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** Lower edge of an ordinary haircut: just above the brows at the front, down to the top of the barrel at the back. */
const hairline = (front: number, back: number) => (phi: number) => {
  // 0 at the front, 1 at the back.
  const k = (1 - Math.cos(phi)) / 2;
  return front + (back - front) * k * k * (3 - 2 * k);
};
const ordinary = hairline(0.95, 1.62);

/** A cone standing on the shell at polar angle theta and azimuth phi, pointing straight out from the crown's centre. */
function spike(theta: number, phi: number, length: number, width: number, flat = 1): THREE.Mesh {
  const cone = new THREE.Mesh(new THREE.ConeGeometry(width, length, 5), material);
  const dir = new THREE.Vector3(Math.sin(theta) * Math.sin(phi), Math.cos(theta), Math.sin(theta) * Math.cos(phi));
  const base = new THREE.Vector3(CAP_R * dir.x, CAP_Y + CAP_H * dir.y, CAP_R * dir.z);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
  cone.position.copy(base).addScaledVector(dir, length / 2 - 0.08);
  cone.scale.x = flat;
  return cone;
}

function ball(r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, mat = material): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  return m;
}

const BUILDERS: Record<(typeof HAIR_STYLES)[number], (g: THREE.Group) => void> = {
  Short(g) {
    g.add(new THREE.Mesh(shell(ordinary), material));
  },
  Spiky(g) {
    g.add(new THREE.Mesh(shell(hairline(0.95, 1.5)), material));
    // A ring of spikes around a centre one, all standing out from the crown.
    g.add(spike(0.1, 0, 0.75, 0.24));
    for (let i = 0; i < 7; i++) g.add(spike(0.72, (i / 7) * Math.PI * 2 + Math.PI / 7, 0.6, 0.22));
  },
  Mohawk(g) {
    // A row of flat blades along the middle, front to back.
    for (let i = 0; i < 9; i++) {
      const t = -0.7 + (i / 8) * 1.95;
      g.add(spike(Math.abs(t), t < 0 ? 0 : Math.PI, 0.8 - Math.abs(t - 0.3) * 0.2, 0.3, 0.5));
    }
  },
  Afro(g) {
    g.add(new THREE.Mesh(shell(ordinary), material));
    // One big round puff, set back from the face so the eyes and brows stay in view.
    g.add(ball(1.2, 0, 1.08, -0.3, 1.12, 0.9, 0.95));
  },
  Ponytail(g) {
    g.add(new THREE.Mesh(shell(ordinary), material));
    // Tied high at the back with a coral band, hanging down behind the head.
    g.add(ball(0.2, 0, 0.95, -1.02, 1, 1, 0.8, tieMaterial));
    const tail = ball(0.4, 0, 0.32, -1.2, 0.75, 1.65, 0.7);
    tail.rotation.x = 0.18;
    g.add(tail);
  },
  Long(g) {
    g.add(new THREE.Mesh(shell(ordinary), material));
    // Straight hair falling past the head at the back and sides, open at the front for the face, with uneven tips.
    const open = 1.3;
    const fall = new THREE.CylinderGeometry(1.05, 1.13, 1.15, 18, 1, true, open, Math.PI * 2 - open * 2);
    const pos = fall.getAttribute("position");
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0 && i % 2 === 1) pos.setY(i, pos.getY(i) + 0.16);
    fall.computeVertexNormals();
    const curtain = new THREE.Mesh(fall, curtainMaterial);
    curtain.position.y = 0.1;
    g.add(curtain);
  },
  Bun(g) {
    g.add(new THREE.Mesh(shell(ordinary), material));
    g.add(ball(0.42, 0, 1.18, -0.42));
  },
  None() {},
};

const cache = new Map<number, THREE.Group>();

/**
 * The hair for one HAIR_STYLES index, in head units. Every robot with the same style shares one set of geometry and
 * materials, so a clone is cheap and nothing needs disposing per robot.
 */
export function makeHair(style: number): THREE.Group {
  const name = HAIR_STYLES[style] ?? HAIR_STYLES[0];
  let g = cache.get(style);
  if (!g) {
    g = new THREE.Group();
    g.name = `Hair ${name}`;
    BUILDERS[name](g);
    cache.set(style, g);
  }
  return g.clone();
}
