import {
  BULL,
  BULL_MAX_MS,
  BULL_SILENT_MS,
  BUZZ_COOKIE,
  BUZZ_DRINK,
  COOKIE_MS,
  DRAW_WORDS,
  DRINK_MS,
  HIT_EARLY,
  HIT_LATE_MS,
  INK_COLORS,
  INK_PIECE_POINTS,
  INK_ROUND_POINTS,
  INK_SCALE,
  MIN_FLIGHT_MS,
  PARTY_SPAWN,
  SERVE_MS,
  SERVE_WAIT_MS,
  SPEEDUP,
  SWING_DECAY_MS,
  SWING_MAX,
  SWING_PUMP,
  SWING_PUMP_COOLDOWN_MS,
  WIN_SCORE,
  actSeat,
  actStep,
  resolvePartyMove,
  guessMatches,
  thingAt,
  wordBlanks,
  type Act,
  type PartySummary,
} from "../shared/party.ts";
import type { Point } from "../shared/layout.ts";
import type { PlayerState, ServerMessage } from "../shared/protocol.ts";

/** Sends a message to one player, or to everyone in the party room when `to` is null. */
export type PartyOut = (to: PlayerState | null, msg: ServerMessage) => void;

// Another drink, or another cookie, at most this often, so a held button cannot spam; switching between them is fine.
const USE_COOLDOWN_MS = 1000;
/** The robot at an empty ping pong end returns this share of balls. */
export const ROBOT_RETURNS = 0.8;
const ROBOT = "Robot";

interface Ball {
  from: 0 | 1;
  at: number;
  dur: number;
}

/**
 * The party room's rules: who sits on which swing, rides the bull or plays ping pong, and who is buzzed.
 * Players are the lobby's own PlayerState objects; this class only changes their party fields and position.
 */
export class Party {
  private seats = new Map<Act, PlayerState>();
  private buzz = new Map<number, { p: PlayerState; drink: number; cookie: number; drankAt: number; ateAt: number }>();
  private ride = { start: 0, heardAt: 0 };
  private swings = [0, 1].map(() => ({ amp: 0, at: 0, pumpAt: -Infinity }));
  /** Draw it: the round number, its secret word, its ink pieces and how many points they hold, and the last word shown. */
  private draw = { n: 0, word: "", ink: [] as number[][], points: 0, last: { n: 0, word: "", by: "", guessedBy: "" } };
  private best = { ms: 0, name: "" };
  private lastRide = { n: 0, by: 0, name: "", ms: 0 };
  private scores: [number, number] = [0, 0];
  private ball: Ball | null = null;
  private win = { n: 0, name: "" };

  constructor(
    private random: () => number = Math.random,
    private out: PartyOut = () => {},
  ) {}

  /** Puts a player in the party room by its door, clear of anyone already standing there. */
  enter(p: PlayerState, others: readonly Point[]): void {
    const spot = resolvePartyMove(PARTY_SPAWN.x, PARTY_SPAWN.z, others);
    p.party = true;
    p.act = "";
    p.x = spot.x;
    p.z = spot.z;
    p.ry = PARTY_SPAWN.ry;
  }

  /** Frees whatever the player held, as they leave the room or the game. */
  leave(p: PlayerState): void {
    if (p.act) this.getOff(p, null);
    p.party = false;
  }

  /** Lets go of the seat when a connection drops; a player who comes back finds themselves standing beside it. */
  drop(p: PlayerState): void {
    if (p.act) this.getOff(p, null);
  }

  handle(p: PlayerState, m: Record<string, unknown>, others: readonly Point[], now: number): void {
    if (m.do === "use") this.use(p, now);
    else if (m.do === "off" && p.act) this.getOff(p, others);
    else if (m.do === "hit") {
      if (p.act === "swing1" || p.act === "swing2") this.pump(p.act === "swing1" ? 0 : 1, now);
      else if (p.act === "pongA" || p.act === "pongB") this.hit(p.act === "pongA" ? 0 : 1, now);
    } else if (m.do === "lean" && p.act === "bull" && typeof m.v === "number" && Number.isFinite(m.v)) {
      p.lean = Math.round(Math.max(-1.5, Math.min(1.5, m.v)) * 100) / 100;
      this.ride.heardAt = now;
    } else if (m.do === "fell" && p.act === "bull") this.throwRider(p, others, now);
    else if (m.do === "ink" && p.act === "draw") this.ink(m.s);
    else if (m.do === "clear" && p.act === "draw") this.wipe();
    else if (m.do === "word" && p.act === "draw") this.newRound(p, "");
    else if (m.do === "sync") this.out(p, { t: "ink", n: this.draw.n, all: this.draw.ink });
  }

  /** A chat line from a player in the party room: true when it guessed the word being drawn, so it is not shown. */
  guess(p: PlayerState, text: string): boolean {
    const drawer = this.seats.get("draw");
    if (!drawer || drawer === p || !p.party || !this.draw.word || !guessMatches(text, this.draw.word)) return false;
    this.newRound(drawer, p.name);
    return true;
  }

  private use(p: PlayerState, now: number): void {
    if (p.act) return;
    const thing = thingAt(p.x, p.z);
    if (!thing) return;
    if (thing === "drink" || thing === "cookie") {
      const b = this.buzz.get(p.id) ?? { p, drink: 0, cookie: 0, drankAt: -Infinity, ateAt: -Infinity };
      if (now - (thing === "drink" ? b.drankAt : b.ateAt) < USE_COOLDOWN_MS) return;
      b.p = p;
      if (thing === "drink") {
        b.drankAt = now;
        b.drink = now + DRINK_MS;
      } else {
        b.ateAt = now;
        b.cookie = now + COOKIE_MS;
      }
      this.buzz.set(p.id, b);
      p.buzz = (b.drink > now ? BUZZ_DRINK : 0) | (b.cookie > now ? BUZZ_COOKIE : 0);
      return;
    }
    if (this.seats.has(thing)) return;
    this.seats.set(thing, p);
    p.act = thing;
    const seat = actSeat(thing);
    p.x = seat.x;
    p.z = seat.z;
    p.ry = seat.ry;
    if (thing === "bull") {
      this.ride = { start: now, heardAt: now };
      p.lean = 0;
    }
    if (thing === "draw") this.newRound(p, null);
  }

  /** Steps the player off their act; `others` null skips the crowd check (the player is leaving anyway). */
  private getOff(p: PlayerState, others: readonly Point[] | null, at?: Point): void {
    const act = p.act as Exclude<Act, "">;
    if (this.seats.get(act) === p) this.seats.delete(act);
    p.act = "";
    delete p.lean;
    if (act === "draw") this.endRound(p, "");
    const step = at ?? actStep(act);
    const spot = others ? resolvePartyMove(step.x, step.z, others) : step;
    p.x = Math.round(spot.x * 100) / 100;
    p.z = Math.round(spot.z * 100) / 100;
    if (act === "pongA" || act === "pongB") this.afterPongChange();
  }

  /** Ends the bull ride: the ride is timed, the record kept, and the rider lands clear of the bull in a random direction. */
  private throwRider(rider: PlayerState, others: readonly Point[], now: number): void {
    const ms = now - this.ride.start;
    if (ms > this.best.ms) this.best = { ms, name: rider.name };
    this.lastRide = { n: this.lastRide.n + 1, by: rider.id, name: rider.name, ms };
    const a = this.random() * Math.PI * 2;
    const d = BULL.body + 1.6;
    this.getOff(rider, others, { x: BULL.x + Math.cos(a) * d, z: BULL.z + Math.sin(a) * d });
  }

  /** How high a swing swings now, after dying down since its last pump. */
  private swingAmp(i: number, now: number): number {
    const s = this.swings[i];
    return s.amp * Math.exp(-Math.max(0, now - s.at) / SWING_DECAY_MS);
  }

  private pump(i: number, now: number): void {
    const s = this.swings[i];
    if (now - s.pumpAt < SWING_PUMP_COOLDOWN_MS) return;
    s.amp = Math.min(SWING_MAX, this.swingAmp(i, now) + SWING_PUMP);
    s.at = now;
    s.pumpAt = now;
  }

  /** Shows the round's word to everyone, saying who guessed it (empty when nobody did). */
  private endRound(drawer: PlayerState, guessedBy: string): void {
    if (!this.draw.word) return;
    this.draw.last = { n: this.draw.last.n + 1, word: this.draw.word, by: drawer.name, guessedBy };
    this.draw.word = "";
  }

  /** Starts a new round for the drawer with a fresh word and a clean board; `guessedBy` null when they just sat down. */
  private newRound(drawer: PlayerState, guessedBy: string | null): void {
    if (guessedBy !== null) this.endRound(drawer, guessedBy);
    // Never the same word twice in a row.
    let k = Math.min(DRAW_WORDS.length - 1, Math.floor(this.random() * DRAW_WORDS.length));
    if (DRAW_WORDS[k] === this.draw.last.word) k = (k + 1) % DRAW_WORDS.length;
    const word = DRAW_WORDS[k];
    this.draw.word = word;
    this.draw.n++;
    this.draw.ink = [];
    this.draw.points = 0;
    this.out(null, { t: "ink", n: this.draw.n, s: [] });
    this.out(drawer, { t: "word", word });
  }

  /** One piece of the drawer's line: a colour index, then up to INK_PIECE_POINTS x,y pairs on the board. */
  private ink(raw: unknown): void {
    if (!Array.isArray(raw) || raw.length < 3 || raw.length % 2 === 0 || raw.length > 1 + INK_PIECE_POINTS * 2) return;
    if (!raw.every((v) => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= INK_SCALE)) return;
    if (raw[0] >= INK_COLORS.length) return;
    const points = (raw.length - 1) / 2;
    if (this.draw.points + points > INK_ROUND_POINTS) return;
    const piece = raw as number[];
    this.draw.points += points;
    this.draw.ink.push(piece);
    this.out(null, { t: "ink", n: this.draw.n, s: piece });
  }

  private wipe(): void {
    this.draw.ink = [];
    this.draw.points = 0;
    this.out(null, { t: "ink", n: this.draw.n, s: [] });
  }

  private hit(side: 0 | 1, now: number): void {
    const b = this.ball;
    if (!b || b.from === side) return;
    const arrive = b.at + b.dur;
    if (now < b.at + b.dur * HIT_EARLY || now > arrive + HIT_LATE_MS) return;
    this.ball = { from: side, at: now, dur: Math.max(MIN_FLIGHT_MS, Math.round(b.dur * SPEEDUP)) };
  }

  private human(side: 0 | 1): PlayerState | undefined {
    return this.seats.get(side === 0 ? "pongA" : "pongB");
  }

  private afterPongChange(): void {
    if (!this.human(0) && !this.human(1)) {
      this.ball = null;
      this.scores = [0, 0];
    }
  }

  /** Advances the bull, the ping pong ball and buzz timers; the server calls this about 30 times a second. */
  step(now: number, crowd: (p: PlayerState) => readonly Point[]): void {
    const rider = this.seats.get("bull");
    // A rider who has not been heard from (a closed or frozen tab) is thrown, and nobody rides past the cap.
    if (rider && (now - this.ride.heardAt >= BULL_SILENT_MS || now - this.ride.start >= BULL_MAX_MS)) this.throwRider(rider, crowd(rider), now);

    if (this.human(0) || this.human(1)) this.stepPong(now);

    for (const [id, b] of this.buzz) {
      const next = (b.drink > now ? BUZZ_DRINK : 0) | (b.cookie > now ? BUZZ_COOKIE : 0);
      if (b.p.buzz !== next) b.p.buzz = next;
      if (next === 0) this.buzz.delete(id);
    }
  }

  private stepPong(now: number): void {
    if (!this.ball) {
      // The first player to pick up a paddle serves.
      this.ball = { from: this.human(0) ? 0 : 1, at: now + SERVE_WAIT_MS, dur: SERVE_MS };
      return;
    }
    const b = this.ball;
    const to: 0 | 1 = b.from === 0 ? 1 : 0;
    const arrive = b.at + b.dur;
    if (!this.human(to) && now >= arrive) {
      if (this.random() < ROBOT_RETURNS) {
        this.ball = { from: to, at: arrive, dur: Math.max(MIN_FLIGHT_MS, Math.round(b.dur * SPEEDUP)) };
        return;
      }
      this.point(b.from, now);
      return;
    }
    if (now > arrive + HIT_LATE_MS) this.point(b.from, now);
  }

  private point(side: 0 | 1, now: number): void {
    this.scores[side]++;
    const loser: 0 | 1 = side === 0 ? 1 : 0;
    if (this.scores[side] >= WIN_SCORE) {
      this.win = { n: this.win.n + 1, name: this.human(side)?.name ?? ROBOT };
      this.scores = [0, 0];
    }
    this.ball = { from: loser, at: now + SERVE_WAIT_MS, dur: SERVE_MS };
  }

  summary(now: number): PartySummary {
    const b = this.ball;
    return {
      now,
      bull: this.seats.has("bull") ? this.ride.start : 0,
      best: this.best.ms,
      bestBy: this.best.name,
      ride: { ...this.lastRide },
      pong: { a: this.scores[0], b: this.scores[1], from: b?.from ?? 0, at: b?.at ?? 0, dur: b?.dur ?? SERVE_MS, on: b !== null, win: { ...this.win } },
      swing: [0, 1].map((i) => Math.round(this.swingAmp(i, now) * 1000) / 1000) as [number, number],
      draw: { by: this.seats.get("draw")?.name ?? "", blanks: this.draw.word ? wordBlanks(this.draw.word) : "", last: { ...this.draw.last } },
    };
  }

  /** Who holds each act, for tests and the server's own checks. */
  holder(act: Act): string | undefined {
    return this.seats.get(act)?.name;
  }
}
