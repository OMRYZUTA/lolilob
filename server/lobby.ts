import { randomUUID } from "node:crypto";
import { CITIES, GATE_EXIT, MAX_PLAYERS, PLAYER_SPEED, findSpawn, inGateZone, resolveMove } from "../shared/layout.ts";
import { ELEVATOR_EXIT, ROOF_SPAWN, inElevatorZone } from "../shared/elevator.ts";
import { VOICE_FRAME, voiceGain } from "../shared/voice.ts";
import { Arena } from "./arena.ts";
import { Party } from "./party.ts";
import { PARTY_DOOR_EXIT, inPartyDoor, inPartyExit, resolvePartyMove } from "../shared/party.ts";
import { CHAT_BURST, CHAT_HISTORY, CHAT_REFILL_PER_SEC, DANCE_COOLDOWN_MS, HAIR_STYLES, danceMove, hairStyle, sanitizeChat, sanitizeName, type ChatLine, type PlayerState, type ServerMessage } from "../shared/protocol.ts";

export interface Client {
  send(data: string): void;
  sendBinary?(data: Uint8Array): void;
  /** "replaced" tells the old tab its seat moved to a newer connection, so it must not reconnect. */
  close(reason?: "replaced"): void;
}

interface Slot {
  client: Client;
  player: PlayerState | null;
  token: string;
  /** Metres of walking the player may still claim; refills with real time, spent by accepted moves. */
  budget: number;
  budgetAt: number;
  lastWaveAt: number;
  lastJumpAt: number;
  lastDanceAt: number;
  tokens: number;
  tokenAt: number;
  dropped: number;
  /** Playing in the flags arena; the lobby neither shows nor moves this player. */
  inArena: boolean;
  /** The player has their mic on; voice frames from anyone else are dropped. */
  mic: boolean;
  voiceTokens: number;
  voiceAt: number;
  chatTokens: number;
  chatAt: number;
}

interface Held {
  player: PlayerState;
  expiresAt: number;
}

// A genuine client sends about 15 moves a second; this leaves room for bursts after a tab stall.
const BUCKET_SIZE = 60;
const REFILL_PER_SEC = 40;
// Slack covers clock jitter between phone and server without allowing speed hacks.
const SPEED_TOLERANCE = 1.2;
// Cap on saved-up walking, so a stalled phone can catch up but nobody can bank a long teleport.
const MAX_BUDGET = PLAYER_SPEED * SPEED_TOLERANCE * 2;
// 50 frames a second while talking, with room for bursts.
const VOICE_BUCKET = 100;
const VOICE_REFILL_PER_SEC = 60;
const MAX_DROPPED_BEFORE_KICK = 300;
const WAVE_COOLDOWN_MS = 1500;
// About the length of the jump animation, so a held button cannot queue jumps faster than they play.
export const JUMP_COOLDOWN_MS = 900;
export const HOLD_MS = 20_000;
// Sockets are admitted before they join so a held player can reconnect into a full lobby; the player cap is enforced at join.
const MAX_SOCKETS = MAX_PLAYERS * 4;

/** Pure room logic: the transport lives in app.ts so tests can drive this directly. */
export class Lobby {
  private slots = new Map<number, Slot>();
  /** Players whose connection dropped, keyed by resume token; their seat and place wait for HOLD_MS. */
  private held = new Map<string, Held>();
  private nextConn = 1;
  private nextPlayer = 1;
  readonly arena = new Arena();
  readonly party = new Party(Math.random, (to, msg) => this.sendParty(to, msg));
  /** player id -> the city room they are looking around in, so voice stays inside that room. */
  private rooms = new Map<number, string>();
  /** The latest chat lines, kept in memory only, so someone joining can see what was just said. */
  private chatLog: ChatLine[] = [];

  constructor(private holdMs: number = HOLD_MS) {}

  prune(now: number): boolean {
    for (const [token, held] of this.held) if (held.expiresAt <= now) this.held.delete(token);
    return this.slots.size === 0 && this.held.size === 0;
  }

  /** Connections currently open, joined or not. */
  get size(): number {
    return this.slots.size;
  }

  /** Players other people can see. */
  get visible(): number {
    let n = 0;
    for (const s of this.slots.values()) if (s.player) n++;
    return n;
  }

  /** Returns the new connection id, or null (after telling the client) when far too many sockets are open. */
  connect(client: Client, now: number): number | null {
    if (this.slots.size >= MAX_SOCKETS) return this.turnAway(client);
    const id = this.nextConn++;
    this.slots.set(id, { client, player: null, token: "", budget: 0, budgetAt: now, lastWaveAt: 0, lastJumpAt: 0, lastDanceAt: 0, tokens: BUCKET_SIZE, tokenAt: now, dropped: 0, inArena: false, mic: false, voiceTokens: VOICE_BUCKET, voiceAt: now, chatTokens: CHAT_BURST, chatAt: now });
    return id;
  }

  isJoined(id: number): boolean {
    return this.slots.get(id)?.player != null;
  }

  disconnect(id: number, now: number): void {
    const slot = this.slots.get(id);
    this.slots.delete(id);
    if (slot?.inArena) this.leaveArena(slot, now);
    if (slot?.player) this.rooms.delete(slot.player.id);
    if (slot?.player) this.party.drop(slot.player);
    if (slot?.player) this.held.set(slot.token, { player: slot.player, expiresAt: now + this.holdMs });
  }

  /**
   * Forwards one Opus frame from a talking player to everyone who can hear them, prefixed with the speaker's
   * id (two bytes). Listeners must be on the same level; in a city room that is everyone in the room,
   * otherwise those within voice range. Nothing is stored.
   */
  voice(id: number, data: Uint8Array, now: number): void {
    const slot = this.slots.get(id);
    const from = slot?.player;
    if (!slot || !from || !slot.mic || slot.inArena || data.length < 2 || data[0] !== VOICE_FRAME) return;
    slot.voiceTokens = Math.min(VOICE_BUCKET, slot.voiceTokens + ((now - slot.voiceAt) / 1000) * VOICE_REFILL_PER_SEC);
    slot.voiceAt = now;
    if (slot.voiceTokens < 1) return;
    slot.voiceTokens -= 1;
    const room = this.rooms.get(from.id);
    const out = new Uint8Array(data.length + 1);
    out[0] = from.id >> 8;
    out[1] = from.id & 255;
    out.set(data.subarray(1), 2);
    for (const s of this.slots.values()) {
      const to = s.player;
      if (!to || to === from || s.inArena || to.roof !== from.roof || !!to.party !== !!from.party || !s.client.sendBinary) continue;
      const there = this.rooms.get(to.id);
      const heard = room !== undefined || there !== undefined ? there === room : voiceGain(Math.hypot(to.x - from.x, to.z - from.z)) > 0;
      if (heard) s.client.sendBinary(out);
    }
  }

  message(id: number, raw: string, now: number): void {
    const slot = this.slots.get(id);
    if (!slot) return;
    if (!this.takeToken(slot, now)) {
      if (++slot.dropped > MAX_DROPPED_BEFORE_KICK) slot.client.close();
      return;
    }
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof msg !== "object" || msg === null) return;
    const m = msg as Record<string, unknown>;
    if (m.t === "join") this.join(id, slot, m, now);
    else if (m.t === "dance" && slot.player) this.dance(slot, slot.player, m.move, now);
    else if (m.t === "chat" && slot.player) this.chat(slot, slot.player, m.text, now);
    else if (slot.player && slot.inArena) {
      if (m.t === "leave") this.leaveArena(slot, now, true);
      else this.arena.handle(slot.player.id, m, now);
    } else if (m.t === "move" && slot.player) this.move(slot, slot.player, m, now);
    else if (m.t === "room" && slot.player && !slot.player.roof) {
      if (typeof m.id === "string" && CITIES.some((c) => c.id === m.id)) this.rooms.set(slot.player.id, m.id);
      else this.rooms.delete(slot.player.id);
    } else if (m.t === "down" && slot.player?.roof) this.rideDown(slot.player);
    else if (m.t === "mic") slot.mic = m.on === true;
    else if (m.t === "party" && slot.player?.party) {
      if (m.do === "leave") this.leaveParty(slot.player);
      else this.party.handle(slot.player, m, this.crowd(slot.player), now);
    }
    else if (m.t === "wave" && slot.player && now - slot.lastWaveAt >= WAVE_COOLDOWN_MS) {
      slot.lastWaveAt = now;
      slot.player.wave = (slot.player.wave + 1) % 1_000_000;
    } else if (m.t === "jump" && slot.player && now - slot.lastJumpAt >= JUMP_COOLDOWN_MS) {
      slot.lastJumpAt = now;
      slot.player.jump = (slot.player.jump + 1) % 1_000_000;
    }
  }

  snapshot(): PlayerState[] {
    const players: PlayerState[] = [];
    for (const s of this.slots.values()) if (s.player && !s.inArena) players.push(s.player);
    return players;
  }

  broadcast(now: number): void {
    for (const [token, h] of this.held) if (h.expiresAt <= now) this.held.delete(token);
    if (this.slots.size === 0) return;
    const data = JSON.stringify({ t: "state", players: this.snapshot(), arena: this.arena.summary(), party: this.party.summary(now) } satisfies ServerMessage);
    for (const s of this.slots.values()) if (s.player && !s.inArena) s.client.send(data);
  }

  /** Advances the arena match; the server calls this about 30 times a second. */
  stepArena(now: number): void {
    this.arena.step(now);
    this.party.step(now, (p) => this.crowd(p));
  }

  /** Draw it: ink for everyone in the party room, or the secret word for the one drawing. */
  private sendParty(to: PlayerState | null, msg: ServerMessage): void {
    const data = JSON.stringify(msg);
    for (const s of this.slots.values()) if (s.player && !s.inArena && (to ? s.player === to : s.player.party)) s.client.send(data);
  }

  /** Everyone standing on the same floor as the player, for collisions. */
  private crowd(p: PlayerState): PlayerState[] {
    return this.snapshot().filter((o) => o !== p && o.roof === p.roof && !!o.party === !!p.party);
  }

  private leaveParty(p: PlayerState): void {
    this.party.leave(p);
    p.x = PARTY_DOOR_EXIT.x;
    p.z = PARTY_DOOR_EXIT.z;
    p.ry = PARTY_DOOR_EXIT.ry;
  }

  private enterArena(slot: Slot, player: PlayerState, now: number): void {
    const team = this.arena.add(player, (d) => slot.client.send(d), now);
    if (team === null) {
      // Both teams are full: step back from the gate and say why.
      player.x = GATE_EXIT.x;
      player.z = GATE_EXIT.z;
      slot.client.send(JSON.stringify({ t: "left", x: player.x, z: player.z, full: true } satisfies ServerMessage));
      return;
    }
    slot.inArena = true;
    slot.client.send(JSON.stringify({ t: "entered", team } satisfies ServerMessage));
  }

  private leaveArena(slot: Slot, now: number, tell = false): void {
    const p = slot.player;
    if (!p) return;
    this.arena.remove(p.id, now);
    slot.inArena = false;
    p.x = GATE_EXIT.x;
    p.z = GATE_EXIT.z;
    p.ry = GATE_EXIT.ry;
    if (tell) slot.client.send(JSON.stringify({ t: "left", x: p.x, z: p.z } satisfies ServerMessage));
  }

  private rideDown(p: PlayerState): void {
    p.roof = false;
    p.x = ELEVATOR_EXIT.x;
    p.z = ELEVATOR_EXIT.z;
    p.ry = ELEVATOR_EXIT.ry;
  }

  private turnAway(client: Client): null {
    client.send(JSON.stringify({ t: "full" } satisfies ServerMessage));
    client.close();
    return null;
  }

  private takeToken(slot: Slot, now: number): boolean {
    slot.tokens = Math.min(BUCKET_SIZE, slot.tokens + ((now - slot.tokenAt) / 1000) * REFILL_PER_SEC);
    slot.tokenAt = now;
    if (slot.tokens < 1) return false;
    slot.tokens -= 1;
    return true;
  }

  /** Finds the player a resume token belongs to, whether its old connection is gone or only not yet noticed dead. */
  private reclaim(token: string, except: Slot, now: number): { player: PlayerState } | null {
    const held = this.held.get(token);
    if (held) {
      this.held.delete(token);
      return held;
    }
    for (const [oldId, old] of this.slots) {
      if (old !== except && old.player && old.token === token) {
        const player = old.player;
        // Forget the old connection first so its close does not park the player in held again.
        this.slots.delete(oldId);
        if (old.inArena) this.leaveArena(old, now);
        this.rooms.delete(player.id);
        this.party.drop(player);
        old.client.send(JSON.stringify({ t: "replaced" } satisfies ServerMessage));
        old.client.close("replaced");
        return { player };
      }
    }
    return null;
  }

  private join(id: number, slot: Slot, m: Record<string, unknown>, now: number): void {
    if (slot.player) return;
    const resumed = typeof m.resume === "string" && m.resume.length > 0 ? this.reclaim(m.resume, slot, now) : null;
    if (resumed) {
      slot.player = resumed.player;
      slot.token = m.resume as string;
    } else {
      if (this.visible + this.held.size >= MAX_PLAYERS) {
        this.turnAway(slot.client);
        return;
      }
      const others = this.snapshot().filter((o) => !o.roof && !o.party);
      const hue =
        typeof m.hue === "number" && Number.isFinite(m.hue) ? ((Math.round(m.hue) % 360) + 360) % 360 : (id * 47) % 360;
      const spot = findSpawn(others);
      const pid = this.nextPlayer++;
      // A client that sends no style (or a broken one) still gets hair, never the bare "None".
      const hair = hairStyle(m.hair, pid % (HAIR_STYLES.length - 1));
      slot.player = { id: pid, name: sanitizeName(m.name, `Guest ${pid}`), hue, hair, x: spot.x, z: spot.z, ry: Math.PI, wave: 0, jump: 0, dance: 0, danceMove: 0, roof: false };
      slot.token = randomUUID();
    }
    slot.budget = 0;
    slot.budgetAt = now;
    slot.client.send(
      JSON.stringify({ t: "welcome", id: slot.player.id, token: slot.token, players: this.snapshot(), chat: this.chatLog } satisfies ServerMessage),
    );
  }

  /** Chat reaches every player wherever they are: the lobby, a photo room, the rooftop, the party room and the arena. */
  private chat(slot: Slot, p: PlayerState, raw: unknown, now: number): void {
    const text = sanitizeChat(raw);
    if (text === null) return;
    slot.chatTokens = Math.min(CHAT_BURST, slot.chatTokens + ((now - slot.chatAt) / 1000) * CHAT_REFILL_PER_SEC);
    slot.chatAt = now;
    if (slot.chatTokens < 1) return;
    slot.chatTokens -= 1;
    // In the party room a line that names the word being drawn is a right guess: it wins the round instead of being shown.
    if (p.party && this.party.guess(p, text)) return;
    const line: ChatLine = { id: p.id, name: p.name, hue: p.hue, text };
    this.chatLog.push(line);
    if (this.chatLog.length > CHAT_HISTORY) this.chatLog.shift();
    const data = JSON.stringify({ t: "chat", ...line } satisfies ServerMessage);
    for (const s of this.slots.values()) if (s.player) s.client.send(data);
  }

  /** Dancing works everywhere: the lobby, a photo room, the rooftop and the flags arena. */
  private dance(slot: Slot, p: PlayerState, raw: unknown, now: number): void {
    const move = danceMove(raw);
    if (move === null || now - slot.lastDanceAt < DANCE_COOLDOWN_MS) return;
    slot.lastDanceAt = now;
    if (slot.inArena) {
      this.arena.dance(p.id, move);
      return;
    }
    p.dance = (p.dance + 1) % 1_000_000;
    p.danceMove = move;
  }

  private move(slot: Slot, p: PlayerState, m: Record<string, unknown>, now: number): void {
    const { x, z, ry } = m;
    if (typeof x !== "number" || typeof z !== "number" || typeof ry !== "number") return;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(ry)) return;
    // Seated on a swing or the bull, or at the table: the seat holds the player until they get off.
    if (p.act) return;
    slot.budget = Math.min(MAX_BUDGET, slot.budget + (Math.max(0, now - slot.budgetAt) / 1000) * PLAYER_SPEED * SPEED_TOLERANCE);
    slot.budgetAt = now;
    const dx = x - p.x;
    const dz = z - p.z;
    const dist = Math.hypot(dx, dz);
    const k = dist > slot.budget ? slot.budget / dist : 1;
    slot.budget -= dist * k;
    const others = this.crowd(p);
    const next = p.party ? resolvePartyMove(p.x + dx * k, p.z + dz * k, others) : resolveMove(p.x + dx * k, p.z + dz * k, others);
    p.x = Math.round(next.x * 100) / 100;
    p.z = Math.round(next.z * 100) / 100;
    p.ry = Math.round((((ry % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) * 100) / 100;
    if (p.party) {
      if (inPartyExit(p.x, p.z)) this.leaveParty(p);
    } else if (!p.roof && inPartyDoor(p.x, p.z)) {
      this.rooms.delete(p.id);
      this.party.enter(p, this.snapshot().filter((o) => o !== p && o.party));
    } else if (!p.roof && inGateZone(p.x, p.z)) this.enterArena(slot, p, now);
    else if (!p.roof && inElevatorZone(p.x, p.z)) {
      this.rooms.delete(p.id);
      p.roof = true;
      p.x = ROOF_SPAWN.x;
      p.z = ROOF_SPAWN.z;
      p.ry = Math.PI;
    }
  }
}
