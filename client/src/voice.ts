import { VOICE_FRAME } from "../../shared/voice.ts";
import { audioCtx, makePanner, movePanner } from "./audio.ts";

const RATE = 48000;
const FRAME_SAMPLES = 960; // 20 ms
const TALK_LEVEL = 0.012;
const HANG_FRAMES = 15; // keep sending 0.3 s after the last loud frame so word endings are not cut
const JITTER_S = 0.08;

export const voiceSupported = (): boolean =>
  typeof AudioEncoder !== "undefined" && typeof AudioDecoder !== "undefined" && typeof AudioWorkletNode !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

interface Speaker {
  decoder: AudioDecoder;
  panner: PannerNode;
  next: number;
  seq: number;
  talkingUntil: number;
}

export interface VoiceHooks {
  sendMic(on: boolean): void;
  sendFrame(data: Uint8Array): void;
  /** Where the speaker stands, or null when they are not in view; in a room everyone sounds close. */
  where(id: number): { x: number; z: number } | null;
  onTalking(me: boolean): void;
}

/** Microphone capture and Opus encoding for me; decoding and positional playback for everyone else. */
export class Voice {
  on = false;
  /** Frames played so far, for automated checks. */
  played = 0;
  private busy = false;
  private stream: MediaStream | null = null;
  private capCtx: AudioContext | null = null;
  private encoder: AudioEncoder | null = null;
  private buf = new Float32Array(FRAME_SAMPLES);
  private fill = 0;
  private hang = 0;
  private ts = 0;
  private speakers = new Map<number, Speaker>();

  constructor(private hooks: VoiceHooks) {}

  /** Returns a short message when the mic could not start. */
  async toggle(): Promise<string | null> {
    if (this.busy) return null;
    this.busy = true;
    try {
      if (this.on) {
        this.stop();
        return null;
      }
      await this.start();
      return null;
    } catch (e) {
      this.stop();
      return e instanceof DOMException && e.name === "NotAllowedError" ? "Mic blocked - allow it in your browser's site settings" : "Could not start the mic";
    } finally {
      this.busy = false;
    }
  }

  private async start(): Promise<void> {
    audioCtx(); // created inside the tap so the browser lets sound play
    const stream = await navigator.mediaDevices.getUserMedia({
      // "all" also cancels the game's own sound in Chrome 141+; older browsers treat it as true.
      audio: { echoCancellation: "all" as unknown as boolean, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    this.stream = stream;
    const cap = new AudioContext({ sampleRate: RATE });
    this.capCtx = cap;
    await cap.audioWorklet.addModule("/mic-worklet.js");
    const enc = new AudioEncoder({
      output: (chunk) => {
        const out = new Uint8Array(chunk.byteLength + 1);
        out[0] = VOICE_FRAME;
        chunk.copyTo(out.subarray(1));
        this.hooks.sendFrame(out);
      },
      error: () => void this.toggle(),
    });
    enc.configure({ codec: "opus", sampleRate: RATE, numberOfChannels: 1, bitrate: 24000, opus: { frameDuration: 20000 } } as AudioEncoderConfig);
    this.encoder = enc;
    const node = new AudioWorkletNode(cap, "mic-tap");
    node.port.onmessage = (ev) => this.feedMic(ev.data as Float32Array);
    cap.createMediaStreamSource(stream).connect(node);
    this.on = true;
    this.hooks.sendMic(true);
  }

  private feedMic(chunk: Float32Array): void {
    let i = 0;
    while (i < chunk.length) {
      const n = Math.min(chunk.length - i, FRAME_SAMPLES - this.fill);
      this.buf.set(chunk.subarray(i, i + n), this.fill);
      this.fill += n;
      i += n;
      if (this.fill < FRAME_SAMPLES) continue;
      this.fill = 0;
      let sum = 0;
      for (const v of this.buf) sum += v * v;
      if (Math.sqrt(sum / FRAME_SAMPLES) > TALK_LEVEL) this.hang = HANG_FRAMES;
      const talking = this.hang > 0;
      this.hang = Math.max(0, this.hang - 1);
      this.hooks.onTalking(talking);
      if (!talking || !this.encoder || this.encoder.encodeQueueSize > 10) continue;
      this.encoder.encode(new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: FRAME_SAMPLES, numberOfChannels: 1, timestamp: this.ts, data: this.buf }));
      this.ts += 20000;
    }
  }

  /** Turning the mic off releases the track, which also switches off the computer's mic light. */
  stop(): void {
    const was = this.on;
    this.on = false;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.capCtx?.close().catch(() => {});
    this.capCtx = null;
    if (this.encoder?.state !== "closed") this.encoder?.close();
    this.encoder = null;
    this.fill = 0;
    this.hang = 0;
    this.hooks.onTalking(false);
    if (was) this.hooks.sendMic(false);
  }

  /** One forwarded frame: two bytes of speaker id, then Opus. */
  receive(data: ArrayBuffer): void {
    if (!voiceSupported() || data.byteLength < 3) return;
    const view = new DataView(data);
    const id = view.getUint16(0);
    let sp = this.speakers.get(id);
    if (!sp) {
      const panner = makePanner(0, 0);
      const speaker: Speaker = { panner, next: 0, seq: 0, talkingUntil: 0, decoder: null as unknown as AudioDecoder };
      speaker.decoder = new AudioDecoder({ output: (d) => this.play(id, speaker, d), error: () => this.speakers.delete(id) });
      speaker.decoder.configure({ codec: "opus", sampleRate: RATE, numberOfChannels: 1 });
      this.speakers.set(id, speaker);
      sp = speaker;
    }
    sp.talkingUntil = performance.now() + 250;
    sp.decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: sp.seq++ * 20000, data: new Uint8Array(data, 2) }));
  }

  private play(id: number, sp: Speaker, d: AudioData): void {
    const ctx = audioCtx();
    const samples = new Float32Array(d.numberOfFrames);
    d.copyTo(samples, { planeIndex: 0, format: "f32-planar" });
    const rate = d.sampleRate;
    d.close();
    const at = this.hooks.where(id);
    if (!at) return;
    movePanner(sp.panner, at.x, at.z);
    const b = ctx.createBuffer(1, samples.length, rate);
    b.copyToChannel(samples, 0);
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.connect(sp.panner);
    // A small cushion absorbs network jitter; if playback ran dry, restart the cushion.
    if (sp.next < ctx.currentTime + 0.02) sp.next = ctx.currentTime + JITTER_S;
    src.start(sp.next);
    this.played++;
    sp.next += b.duration;
  }

  isTalking(id: number): boolean {
    return (this.speakers.get(id)?.talkingUntil ?? 0) > performance.now();
  }

  forget(id: number): void {
    const sp = this.speakers.get(id);
    if (!sp) return;
    if (sp.decoder.state !== "closed") sp.decoder.close();
    sp.panner.disconnect();
    this.speakers.delete(id);
  }

  clear(): void {
    for (const id of [...this.speakers.keys()]) this.forget(id);
  }
}
