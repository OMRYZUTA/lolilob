/** Proximity audio rule shared by the server (who gets a voice frame) and the client (how loud it plays). */
export const VOICE_FULL_M = 2;
export const VOICE_RANGE_M = 12;

/** Loudness from 0 to 1: full within VOICE_FULL_M, fading evenly to silent at VOICE_RANGE_M. */
export function voiceGain(distance: number): number {
  if (!(distance > VOICE_FULL_M)) return 1;
  if (distance >= VOICE_RANGE_M) return 0;
  return 1 - (distance - VOICE_FULL_M) / (VOICE_RANGE_M - VOICE_FULL_M);
}

/** First byte of a binary message a client sends: an Opus frame follows. */
export const VOICE_FRAME = 1;
