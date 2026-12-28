import type { ArenaEvent, ArenaSnapshot, ArenaSummary } from "./arena.ts";
import { NAME_MAX } from "./layout.ts";
import type { Act, PartySummary } from "./party.ts";

export interface PlayerState {
  id: number;
  name: string;
  hue: number;
  /** Index into HAIR_STYLES, picked on the join card; everyone sees it. */
  hair: number;
  x: number;
  z: number;
  ry: number;
  /** Counts waves; a change makes everyone play the wave animation once. */
  wave: number;
  /** Counts jumps; a change makes everyone play the jump once. */
  jump: number;
  /** Counts dances; a change makes everyone play the dance move named by `danceMove` once. */
  dance: number;
  /** Index into DANCE_MOVES of the latest dance. */
  danceMove: number;
  /** Up on the rooftop finale, a separate level above the lobby with the same footprint. */
  roof: boolean;
  /** In the party room, a separate hall with its own floor plan; x and z are then the party room's own. */
  party?: boolean;
  /** Riding a swing or the bull, or holding a ping pong paddle. */
  act?: Act;
  /** Buzz bits: 1 had a drink (dizzy), 2 ate a magic cookie (bunnies and dodos). */
  buzz?: number;
  /** On the bull: the rider's balance, -1 (falling left) to 1 (falling right). */
  lean?: number;
}

export type ClientMessage =
  | { t: "join"; name?: unknown; hue?: unknown; hair?: unknown; resume?: unknown }
  | { t: "wave" }
  | { t: "jump" }
  | { t: "dance"; move?: unknown }
  | { t: "move"; x?: unknown; z?: unknown; ry?: unknown }
  | { t: "leave" }
  | { t: "net"; ang?: unknown }
  | { t: "banana"; ang?: unknown; dist?: unknown }
  | { t: "dash" }
  | { t: "struggle" }
  /** Which city room the player is looking around in (null when back in the lobby); voice stays inside a room. */
  | { t: "room"; id?: unknown }
  | { t: "down" }
  /** Tells the server whether this player's mic is on; it drops voice frames while off. */
  | { t: "mic"; on?: unknown }
  | { t: "party"; do?: unknown }
  /** One line of text chat, shown to every player wherever they are. */
  | { t: "chat"; text?: unknown };

/** Longest chat line, in characters; a few emoji at four bytes each still fit the socket's message size limit. */
export const CHAT_MAX = 200;
/** A short burst of lines is fine, then one more every two seconds. */
export const CHAT_BURST = 5;
export const CHAT_REFILL_PER_SEC = 0.5;
/** Lines a player sees on joining, so a newcomer can follow the conversation. */
export const CHAT_HISTORY = 30;

export interface ChatLine {
  /** The speaker's player id. */
  id: number;
  name: string;
  hue: number;
  text: string;
}

/** A tidy chat line, or null when nothing readable is left. Lines are shown with textContent, never as HTML. */
export function sanitizeChat(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw
    // Line breaks and tabs become spaces; invisible and direction-flipping marks go, but the joiner inside emoji stays.
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/[\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const clipped = Array.from(cleaned).slice(0, CHAT_MAX).join("").trim();
  return clipped.length > 0 ? clipped : null;
}

/** The Dance button plays one of these at random; every player sees the same move and its name. */
export const DANCE_MOVES = ["Robot groove", "Spin", "Moonwalk", "Head bang", "Shuffle", "Disco punch", "Pogo"] as const;
/** About as long as the shorter moves, so pressing again soon switches to a new move without flooding. */
export const DANCE_COOLDOWN_MS = 1200;

/** A valid dance move index, or null for anything else a client sends. */
export function danceMove(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < DANCE_MOVES.length ? raw : null;
}

/** The hair styles a player can pick on the join card; the last one leaves the robot's dome bare. */
export const HAIR_STYLES = ["Short", "Spiky", "Mohawk", "Afro", "Ponytail", "Long", "Bun", "None"] as const;

/** A valid hair style index, or `fallback` for anything else a client sends. */
export function hairStyle(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 && raw < HAIR_STYLES.length ? raw : fallback;
}

export type ServerMessage =
  | { t: "welcome"; id: number; token: string; players: PlayerState[]; chat: ChatLine[] }
  | ({ t: "chat" } & ChatLine)
  | { t: "state"; players: PlayerState[]; arena?: ArenaSummary; party?: PartySummary }
  | { t: "entered"; team: "blue" | "orange" }
  | { t: "left"; x: number; z: number; full?: boolean }
  | ArenaSnapshot
  | ArenaEvent
  /** Draw it: a new ink piece for round `n`, an empty piece to wipe the board, or the whole round's ink in `all`. */
  | { t: "ink"; n: number; s?: number[]; all?: number[][] }
  /** Draw it: the secret word, sent only to the player drawing it. */
  | { t: "word"; word: string }
  | { t: "full" }
  | { t: "replaced" };

/** Names are drawn on canvas and shown with textContent, so this only has to keep them tidy. */
export function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const clipped = Array.from(cleaned).slice(0, NAME_MAX).join("");
  return clipped.length > 0 ? clipped : fallback;
}
