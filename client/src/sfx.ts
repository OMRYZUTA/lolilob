// Tiny synthesised sound effects, so the game needs no audio files. Silent if the browser refuses audio.
// With a position, the sound is heard from there: louder the closer you stand, silent past 12 m.
import { audioCtx, makePanner, masterOut } from "./audio.ts";

type At = { x: number; z: number };

function tone(freq: number, dur: number, type: OscillatorType, gain: number, slideTo?: number, delay = 0, at?: At): void {
  try {
    const ctx = audioCtx();
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(at ? makePanner(at.x, at.z) : masterOut());
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  } catch {
    // No audio is fine.
  }
}

export const sfx = {
  net: () => tone(700, 0.18, "triangle", 0.12, 200),
  netHit: () => tone(180, 0.3, "sawtooth", 0.1, 90),
  banana: () => tone(300, 0.2, "sine", 0.14, 700),
  slip: () => {
    tone(900, 0.45, "square", 0.08, 120);
    tone(450, 0.45, "sine", 0.1, 60);
  },
  flag: () => {
    tone(520, 0.12, "square", 0.08);
    tone(780, 0.16, "square", 0.08, undefined, 0.12);
  },
  capture: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.22, "triangle", 0.12, undefined, i * 0.11)),
  tick: () => tone(660, 0.08, "square", 0.06),
  go: () => tone(990, 0.35, "square", 0.08),
  ding: () => [784, 988, 1319].forEach((f, i) => tone(f, 0.18, "triangle", 0.1, undefined, i * 0.08)),
  dash: () => tone(260, 0.15, "sawtooth", 0.06, 620),
  jump: () => tone(330, 0.16, "sine", 0.1, 880),
  dodge: () => tone(1200, 0.14, "triangle", 0.07, 2000),
  fall: () => tone(880, 0.9, "sine", 0.1, 90),
  boom: (delay = 0) => {
    tone(120, 0.35, "sawtooth", 0.07, 40, delay);
    tone(1500 + Math.random() * 800, 0.25, "triangle", 0.04, 600, delay);
  },
  slide: () => {
    tone(700, 2.9, "sine", 0.05, 160);
    tone(1400, 2.9, "triangle", 0.025, 300);
  },
  splash: () => {
    tone(260, 0.5, "sawtooth", 0.08, 60);
    [1800, 2400, 1500].forEach((f, i) => tone(f, 0.18, "triangle", 0.04, f / 3, 0.04 + i * 0.05));
  },
  win: () => [523, 659, 784, 1047, 784, 1047, 1319].forEach((f, i) => tone(f, 0.26, "triangle", 0.12, undefined, i * 0.14)),

  // What other players do, heard from where they stand.
  step: (at: At) => tone(150, 0.07, "triangle", 0.1, 90, 0, at),
  waveAt: (at: At) => [880, 1175].forEach((f, i) => tone(f, 0.2, "sine", 0.1, undefined, i * 0.12, at)),
  jumpAt: (at: At) => tone(240, 0.22, "sine", 0.14, 620, 0, at),
  landAt: (at: At) => tone(120, 0.12, "triangle", 0.14, 60, 0, at),
  whooshAt: (at: At) => tone(1200, 0.35, "sawtooth", 0.05, 200, 0, at),
  dingAt: (at: At) => [784, 988, 1319].forEach((f, i) => tone(f, 0.18, "triangle", 0.1, undefined, i * 0.08, at)),
};
