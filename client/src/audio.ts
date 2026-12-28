import { VOICE_FULL_M, VOICE_RANGE_M } from "../../shared/voice.ts";

// One audio context and one master volume for every sound, so the Sound button mutes everything.
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let muted = false;

export function audioCtx(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function masterOut(): AudioNode {
  audioCtx();
  return master!;
}

export function setMuted(m: boolean): void {
  muted = m;
  if (master) master.gain.value = m ? 0 : 1;
}
export const isMuted = (): boolean => muted;

/** Where the listener stands and which way the camera faces, so left and right follow the speaker's side. */
export function setListener(x: number, z: number, yaw: number): void {
  if (!ctx) return;
  const l = ctx.listener;
  if (!l.positionX) return;
  l.positionX.value = x;
  l.positionY.value = 0;
  l.positionZ.value = z;
  l.forwardX.value = -Math.sin(yaw);
  l.forwardY.value = 0;
  l.forwardZ.value = -Math.cos(yaw);
  l.upX.value = 0;
  l.upY.value = 1;
  l.upZ.value = 0;
}

/** A panner with the lobby's rule: full volume within 2 m, fading evenly to silent at 12 m. */
export function makePanner(x: number, z: number): PannerNode {
  const p = audioCtx().createPanner();
  p.panningModel = "equalpower";
  p.distanceModel = "linear";
  p.refDistance = VOICE_FULL_M;
  p.maxDistance = VOICE_RANGE_M;
  p.rolloffFactor = 1;
  movePanner(p, x, z);
  p.connect(masterOut());
  return p;
}

export function movePanner(p: PannerNode, x: number, z: number): void {
  p.positionX.value = x;
  p.positionY.value = 0;
  p.positionZ.value = z;
}
