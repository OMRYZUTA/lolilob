import {
  CRATES,
  PILLARS,
  PITS,
  inPit,
  T,
  TEAMS,
  homeOf,
  otherTeam,
  resolveArenaMove,
  sideOf,
  type ArenaEvent,
  type ArenaPlayer,
  type ArenaResult,
  type ArenaSnapshot,
  type ArenaSummary,
  type Team,
} from "../shared/arena.ts";
import { HAIR_STYLES, type PlayerState } from "../shared/protocol.ts";

const TOLERANCE = 1.2;
const MAX_BUDGET = T.player.speed * TOLERANCE * 2;
const MAX_STEP_S = 0.1;

interface Stats {
  captures: number;
  pickups: number;
  nets: number;
  slipsCaused: number;
  slipsTaken: number;
}

interface Member {
  p: ArenaPlayer;
  send(data: string): void;
  budget: number;
  budgetAt: number;
  netStart: number;
  netUntil: number;
  taps: number;
  dashUntil: number;
  dashReadyAt: number;
  slipStart: number;
  slipUntil: number;
  slipFromX: number;
  slipFromZ: number;
  slipDx: number;
  slipDz: number;
  bananaAt: number;
  jumpUntil: number;
  jumpReadyAt: number;
  fallUntil: number;
  bot: boolean;
  stats: Stats;
}

interface FlagState {
  team: Team;
  x: number;
  z: number;
  carrier: number;
  away: boolean;
  returnAt: number;
}

interface Net {
  id: number;
  owner: number;
  x: number;
  z: number;
  dx: number;
  dz: number;
  travelled: number;
  /** Jumpers this net already flew under, so each dodge is announced once. */
  dodged: Set<number>;
  /** Bots that already decided whether to jump this net. */
  seenBy: Set<number>;
}
interface Lob {
  id: number;
  owner: number;
  sx: number;
  sz: number;
  x: number;
  z: number;
  start: number;
  total: number;
}
interface Peel {
  id: number;
  owner: number;
  x: number;
  z: number;
  placedAt: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const wrapAngle = (a: number) => round2(((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));

const airborne = (m: Member, now: number) => now < m.jumpUntil;

/**
 * The flags arena: two auto-balanced teams, one cloth flag each, nets and bananas (only from crates) that hit
 * everyone, pits to fall into, and a jump that sails over nets, bananas, peels and pits.
 * The server decides every hit, pickup and score; clients only send where they walk and what they throw.
 */
export class Arena {
  private members = new Map<number, Member>();
  private phase: ArenaSnapshot["phase"] = "waiting";
  private phaseEndsAt = 0;
  private matchEndsAt = 0;
  private score: Record<Team, number> = { blue: 0, orange: 0 };
  private flags: FlagState[] = [];
  private nets: Net[] = [];
  private lobs: Lob[] = [];
  private peels: Peel[] = [];
  private crateReadyAt: number[] = CRATES.map(() => 0);
  private result: ArenaResult | undefined;
  private events: ArenaEvent[] = [];
  private lastStep = 0;
  private nextId = 1;
  private tieTeam = 0;

  /** Bots fill each team up to T.botTeamSize; people only when false (tests). */
  constructor(private readonly withBots = true) {}

  private nextBotId = 1_000_000;

  private humans(team?: Team): Member[] {
    return [...this.members.values()].filter((m) => !m.bot && (!team || m.p.team === team));
  }

  get size(): number {
    return this.humans().length;
  }

  has(pid: number): boolean {
    return this.members.has(pid);
  }

  summary(): ArenaSummary {
    const blue = this.humans("blue").length;
    const players = this.humans().length;
    return { phase: this.phase, players, blue, orange: players - blue };
  }

  /** Test and display handle. */
  view(): ArenaSnapshot {
    return this.snapshot(0);
  }

  /** Seats a player on the smaller team; null when both teams are full. */
  add(player: PlayerState, send: (data: string) => void, now: number): Team | null {
    const counts = this.summary();
    if (counts.blue >= T.maxPerTeam && counts.orange >= T.maxPerTeam) return null;
    let team: Team;
    if (counts.blue !== counts.orange) team = counts.blue < counts.orange ? "blue" : "orange";
    else team = TEAMS[this.tieTeam++ % 2];
    if (counts[team] >= T.maxPerTeam) team = otherTeam(team);
    // A person takes a bot's place when their team is already at the bot fill size.
    const bots = [...this.members.values()].filter((o) => o.bot && o.p.team === team);
    if (bots.length > 0 && bots.length + counts[team] >= T.botTeamSize) this.remove(bots[0].p.id, now);
    return this.seat(player, send, now, team, false);
  }

  private seat(player: PlayerState, send: (data: string) => void, now: number, team: Team, bot: boolean): Team {
    const m: Member = {
      p: { id: player.id, name: player.name, hue: player.hue, hair: player.hair, team, x: 0, z: 0, ry: 0, st: 0, dash: false, flag: false, nets: 0, bananas: 0, air: false, jumps: 0, hits: 0, dance: 0, danceMove: 0 },
      send,
      budget: 0,
      budgetAt: now,
      netStart: 0,
      netUntil: 0,
      taps: 0,
      dashUntil: 0,
      dashReadyAt: 0,
      slipStart: 0,
      slipUntil: 0,
      slipFromX: 0,
      slipFromZ: 0,
      slipDx: 0,
      slipDz: 0,
      bananaAt: 0,
      jumpUntil: 0,
      jumpReadyAt: 0,
      fallUntil: 0,
      bot,
      stats: { captures: 0, pickups: 0, nets: 0, slipsCaused: 0, slipsTaken: 0 },
    };
    this.members.set(player.id, m);
    this.sendHome(m);
    if (this.lastStep === 0) this.lastStep = now;
    return team;
  }

  remove(pid: number, now: number): void {
    const m = this.members.get(pid);
    if (!m) return;
    this.dropFlag(m, now);
    this.members.delete(pid);
  }

  /** Shows a dance to everyone in the arena; the lobby has already checked the move and the cooldown. */
  dance(pid: number, move: number): void {
    const m = this.members.get(pid);
    // A netted or slipping robot is busy; the next dance after it frees up still plays.
    if (!m || m.p.st !== 0) return;
    m.p.dance = (m.p.dance + 1) % 1_000_000;
    m.p.danceMove = move;
  }

  handle(pid: number, msg: Record<string, unknown>, now: number): void {
    const m = this.members.get(pid);
    if (!m) return;
    switch (msg.t) {
      case "move":
        this.move(m, msg, now);
        break;
      case "net":
        this.throwNet(m, msg.ang, now);
        break;
      case "banana":
        this.throwBanana(m, msg.ang, msg.dist, now);
        break;
      case "dash":
        if (this.phase === "play" && m.p.st === 0 && now >= m.dashReadyAt) {
          m.dashUntil = now + T.player.dashMs;
          m.dashReadyAt = now + T.player.dashCooldownMs;
        }
        break;
      case "jump":
        this.jump(m, now);
        break;
      case "struggle":
        if (m.p.st === 1) m.taps++;
        break;
    }
  }

  /** Jumping works in every phase for fun; while playing, it is how you get over nets, bananas, peels and pits. */
  private jump(m: Member, now: number): void {
    if (m.p.st !== 0 || now < m.jumpReadyAt) return;
    m.jumpUntil = now + T.player.jumpMs;
    m.jumpReadyAt = now + T.player.jumpCooldownMs;
    m.p.air = true;
    m.p.jumps = (m.p.jumps + 1) % 1_000_000;
  }

  private spawnIndex(m: Member): number {
    let i = 0;
    for (const o of this.members.values()) {
      if (o === m) break;
      if (o.p.team === m.p.team) i++;
    }
    return i;
  }

  private sendHome(m: Member): void {
    const h = homeOf(m.p.team);
    const n = [...this.members.values()].filter((o) => o.p.team === m.p.team).length;
    const i = this.spawnIndex(m);
    const toward = m.p.team === "blue" ? 1 : -1;
    const col = i % 2;
    const row = Math.floor(i / 2);
    const rows = Math.ceil(n / 2);
    const spot = resolveArenaMove(h.x + toward * (2 + col * 1.2), (row - (rows - 1) / 2) * 1.5, []);
    m.p.x = spot.x;
    m.p.z = spot.z;
    m.p.ry = wrapAngle(toward > 0 ? Math.PI / 2 : -Math.PI / 2);
  }

  private move(m: Member, msg: Record<string, unknown>, now: number): void {
    const { x, z, ry } = msg;
    if (typeof x !== "number" || typeof z !== "number" || typeof ry !== "number") return;
    if (!Number.isFinite(x) || !Number.isFinite(z) || !Number.isFinite(ry)) return;
    const p = m.p;
    const rate = T.player.speed * TOLERANCE * (now < m.dashUntil ? T.player.dashMultiplier : 1);
    m.budget = Math.min(MAX_BUDGET, m.budget + (Math.max(0, now - m.budgetAt) / 1000) * rate);
    m.budgetAt = now;
    // A netted or slipping player is moved by the server alone.
    if (p.st !== 0) return;
    const dx = x - p.x;
    const dz = z - p.z;
    const dist = Math.hypot(dx, dz);
    const k = dist > m.budget ? m.budget / dist : 1;
    m.budget -= dist * k;
    const others = [...this.members.values()].filter((o) => o !== m).map((o) => o.p);
    const next = resolveArenaMove(p.x + dx * k, p.z + dz * k, others);
    p.x = round2(next.x);
    p.z = round2(next.z);
    p.ry = wrapAngle(ry);
  }

  private fire(ev: ArenaEvent): void {
    this.events.push(ev);
  }

  private throwNet(m: Member, ang: unknown, now: number): void {
    const p = m.p;
    if (this.phase !== "play" || p.st !== 0 || p.flag || p.nets < 1) return;
    if (typeof ang !== "number" || !Number.isFinite(ang)) return;
    p.nets--;
    const dx = Math.sin(ang);
    const dz = Math.cos(ang);
    p.ry = wrapAngle(ang);
    this.nets.push({ id: this.nextId++, owner: p.id, x: p.x + dx * 0.8, z: p.z + dz * 0.8, dx, dz, travelled: 0, dodged: new Set(), seenBy: new Set() });
    this.fire({ t: "ev", k: "throw", kind: "net", by: p.id });
  }

  private throwBanana(m: Member, ang: unknown, dist: unknown, now: number): void {
    const p = m.p;
    if (this.phase !== "play" || p.st !== 0 || p.bananas < 1 || now - m.bananaAt < T.banana.throwCooldownMs) return;
    if (typeof ang !== "number" || !Number.isFinite(ang)) return;
    m.bananaAt = now;
    p.bananas--;
    this.fire({ t: "ev", k: "throw", kind: "banana", by: p.id });
    if (p.flag) {
      // A carrier cannot lob, but can drop a peel behind them.
      const back = resolveArenaMove(p.x - Math.sin(p.ry) * T.banana.dropBehind, p.z - Math.cos(p.ry) * T.banana.dropBehind, []);
      if (inPit(back.x, back.z)) return;
      this.peels.push({ id: this.nextId++, owner: p.id, x: back.x, z: back.z, placedAt: now });
      return;
    }
    const d = typeof dist === "number" && Number.isFinite(dist) ? Math.min(T.banana.range, Math.max(T.banana.minRange, dist)) : T.banana.range;
    const land = resolveArenaMove(p.x + Math.sin(ang) * d, p.z + Math.cos(ang) * d, []);
    p.ry = wrapAngle(ang);
    const flown = Math.hypot(land.x - p.x, land.z - p.z);
    this.lobs.push({ id: this.nextId++, owner: p.id, sx: p.x, sz: p.z, x: land.x, z: land.z, start: now, total: Math.max(300, (flown / T.banana.speed) * 1000) });
  }

  private dropFlag(m: Member, now: number): void {
    if (!m.p.flag) return;
    m.p.flag = false;
    for (const f of this.flags) {
      if (f.carrier !== m.p.id) continue;
      f.carrier = -1;
      f.away = true;
      f.x = m.p.x;
      f.z = m.p.z;
      f.returnAt = now + T.flag.returnMs;
      this.fire({ t: "ev", k: "flag-dropped", team: f.team, by: m.p.id });
    }
  }

  private net(target: Member, by: Member | undefined, now: number): void {
    const p = target.p;
    this.dropFlag(target, now);
    p.st = 1;
    p.hits++;
    p.dash = false;
    target.dashUntil = 0;
    target.netStart = now;
    target.netUntil = now + T.net.holdMs;
    target.taps = 0;
    if (by) by.stats.nets++;
    this.fire({ t: "ev", k: "net", target: p.id, by: by?.p.id ?? 0 });
  }

  /** Falling into a pit: a carried flag goes straight home, and the player climbs out at their own flag. */
  private fall(target: Member, now: number): void {
    const p = target.p;
    if (p.flag) {
      p.flag = false;
      const f = this.flags.find((x) => x.carrier === p.id);
      if (f) this.returnFlag(f, 0);
    }
    p.st = 3;
    p.hits++;
    p.dash = false;
    target.dashUntil = 0;
    target.fallUntil = now + T.pits.fallMs;
    // Sink at the pit's centre so everyone sees the player drop into the hole.
    const pit = PITS.reduce((a, b) => (Math.hypot(p.x - a.x, p.z - a.z) <= Math.hypot(p.x - b.x, p.z - b.z) ? a : b));
    p.x = pit.x;
    p.z = pit.z;
    this.fire({ t: "ev", k: "fall", target: p.id });
  }

  private slip(target: Member, by: Member | undefined, now: number): void {
    const p = target.p;
    this.dropFlag(target, now);
    p.st = 2;
    p.hits++;
    p.dash = false;
    target.dashUntil = 0;
    target.slipStart = now;
    target.slipUntil = now + T.banana.slipMs;
    target.slipFromX = p.x;
    target.slipFromZ = p.z;
    target.slipDx = Math.sin(p.ry);
    target.slipDz = Math.cos(p.ry);
    target.stats.slipsTaken++;
    if (by) by.stats.slipsCaused++;
    this.fire({ t: "ev", k: "slip", target: p.id, by: by?.p.id ?? 0 });
  }

  private resetMatch(now: number): void {
    this.score = { blue: 0, orange: 0 };
    this.nets = [];
    this.lobs = [];
    this.peels = [];
    this.crateReadyAt = CRATES.map(() => 0);
    this.result = undefined;
    this.flags = TEAMS.map((team) => ({ team, ...homeOf(team), carrier: -1, away: false, returnAt: 0 }));
    // Teams are rebalanced for each match: the first half of the roster is blue.
    for (const m of [...this.members.values()]) if (m.bot) this.members.delete(m.p.id);
    const humans = this.humans();
    humans.forEach((m, i) => {
      m.p.team = i % 2 === 0 ? "blue" : "orange";
    });
    if (this.withBots) {
      for (const team of TEAMS) {
        for (let n = humans.filter((m) => m.p.team === team).length, i = 1; n < T.botTeamSize; n++, i++) {
          const id = this.nextBotId++;
          this.seat({ id, name: `Bot ${id - 999_999}`, hue: team === "blue" ? 210 : 25, hair: id % (HAIR_STYLES.length - 1), x: 0, z: 0, ry: 0, wave: 0, jump: 0, dance: 0, danceMove: 0, roof: false }, () => {}, now, team, true);
        }
      }
    }
    for (const m of this.members.values()) {
      Object.assign(m.p, { st: 0, dash: false, flag: false, nets: 0, bananas: 0, air: false });
      m.stats = { captures: 0, pickups: 0, nets: 0, slipsCaused: 0, slipsTaken: 0 };
      m.dashUntil = m.dashReadyAt = m.bananaAt = m.jumpUntil = m.jumpReadyAt = m.fallUntil = 0;
      m.budget = 0;
      m.budgetAt = now;
      this.sendHome(m);
    }
  }

  step(now: number): void {
    const dt = Math.min(MAX_STEP_S, Math.max(0, (now - this.lastStep) / 1000));
    this.lastStep = now;
    if (this.members.size === 0) {
      this.phase = "waiting";
      return;
    }
    const enough = this.humans().length >= T.minPlayers;
    if (this.phase === "waiting" && enough) {
      this.resetMatch(now);
      this.phase = "countdown";
      this.phaseEndsAt = now + T.countdownSeconds * 1000;
    } else if ((this.phase === "countdown" || this.phase === "play") && !enough) {
      this.phase = "waiting";
      this.resetMatch(now);
    } else if (this.phase === "countdown" && now >= this.phaseEndsAt) {
      this.phase = "play";
      this.matchEndsAt = now + T.matchSeconds * 1000;
    } else if (this.phase === "over" && now >= this.phaseEndsAt) {
      this.resetMatch(now);
      this.phase = "countdown";
      this.phaseEndsAt = now + T.countdownSeconds * 1000;
    }
    for (const m of this.members.values()) m.p.air = airborne(m, now);
    if (this.phase === "play") this.play(now, dt);
    this.broadcast(now);
  }

  private play(now: number, dt: number): void {
    const all = [...this.members.values()];
    for (const m of all) {
      this.tickMember(m, all, now);
      if (m.bot) this.thinkBot(m, all, now, dt);
    }

    // Nets fly straight and stop at the first player, pillar or their range.
    this.nets = this.nets.filter((n) => {
      const step = Math.min(T.net.speed * dt, T.net.range - n.travelled);
      const nx = n.x + n.dx * step;
      const nz = n.z + n.dz * step;
      n.travelled += step;
      let hit: Member | undefined;
      let best = Infinity;
      for (const m of all) {
        if (m.p.id === n.owner || m.p.st === 1 || m.p.st === 3) continue;
        const d = segDist(m.p.x, m.p.z, n.x, n.z, nx, nz);
        if (d <= T.net.hitRadius && airborne(m, now)) {
          if (!n.dodged.has(m.p.id)) this.fire({ t: "ev", k: "dodge", target: m.p.id });
          n.dodged.add(m.p.id);
          continue;
        }
        if (d <= T.net.hitRadius && d < best) {
          best = d;
          hit = m;
        }
      }
      n.x = nx;
      n.z = nz;
      if (hit) {
        this.net(hit, this.members.get(n.owner), now);
        return false;
      }
      if (PILLARS.some((q) => Math.hypot(q.x - nx, q.z - nz) < T.pillars.radius)) return false;
      if (Math.abs(nx) > T.room.halfW || Math.abs(nz) > T.room.halfD) return false;
      return n.travelled < T.net.range - 1e-6;
    });

    // A landing banana slips whoever stands in it, otherwise it leaves a peel.
    this.lobs = this.lobs.filter((l) => {
      if (now - l.start < l.total) return true;
      const under = all.filter((m) => m.p.st !== 1 && m.p.st !== 3 && Math.hypot(m.p.x - l.x, m.p.z - l.z) <= T.banana.hitRadius);
      const victims = under.filter((m) => !airborne(m, now));
      // A banana that lands on a jumper bounces away; one that lands in a pit is gone.
      for (const m of under) if (airborne(m, now)) this.fire({ t: "ev", k: "dodge", target: m.p.id });
      if (under.length === 0 && !inPit(l.x, l.z)) this.peels.push({ id: this.nextId++, owner: l.owner, x: l.x, z: l.z, placedAt: now });
      for (const v of victims) this.slip(v, this.members.get(l.owner), now);
      return false;
    });

    // Peels trip anyone who walks into them. The thrower gets a short grace so a lob at their feet is safe.
    this.peels = this.peels.filter((peel) => {
      if (now - peel.placedAt >= T.banana.peelMs) return false;
      for (const m of all) {
        if (m.p.st !== 0 || airborne(m, now)) continue;
        if (m.p.id === peel.owner && now - peel.placedAt < T.banana.ownerGraceMs) continue;
        if (Math.hypot(m.p.x - peel.x, m.p.z - peel.z) <= T.banana.peelRadius + T.player.radius * 0.5) {
          this.slip(m, this.members.get(peel.owner), now);
          return false;
        }
      }
      return true;
    });

    CRATES.forEach((c, i) => {
      if (now < this.crateReadyAt[i]) return;
      for (const m of all) {
        const full = m.p.nets >= T.net.max && m.p.bananas >= T.banana.max;
        if (full || m.p.st !== 0 || Math.hypot(m.p.x - c.x, m.p.z - c.z) > T.crates.radius) continue;
        m.p.nets = Math.min(T.net.max, m.p.nets + T.crates.nets);
        m.p.bananas = Math.min(T.banana.max, m.p.bananas + T.crates.bananas);
        this.crateReadyAt[i] = now + T.crates.cooldownMs;
        break;
      }
    });

    this.tickFlags(all, now);

    if (this.score.blue >= T.scoreToWin || this.score.orange >= T.scoreToWin || now >= this.matchEndsAt) this.finish(now);
  }

  private tickMember(m: Member, all: Member[], now: number): void {
    const p = m.p;
    p.dash = now < m.dashUntil;
    p.air = airborne(m, now);
    if (p.st === 3) {
      if (now >= m.fallUntil) {
        p.st = 0;
        this.sendHome(m);
      }
      return;
    }
    if (p.st === 1) {
      const fast = m.taps >= T.net.struggleTaps && now >= m.netStart + T.net.fastHoldMs;
      if (now >= m.netUntil || fast) {
        p.st = 0;
        // Caught on the other team's half, you go back to your own flag.
        if (sideOf(p.x) !== p.team) this.sendHome(m);
      }
    } else if (p.st === 2) {
      const f = Math.min(1, (now - m.slipStart) / T.banana.slipMs);
      const slide = T.banana.slipSlide * (1 - (1 - f) * (1 - f));
      const others = all.filter((o) => o !== m).map((o) => o.p);
      const next = resolveArenaMove(m.slipFromX + m.slipDx * slide, m.slipFromZ + m.slipDz * slide, others);
      p.x = round2(next.x);
      p.z = round2(next.z);
      if (now >= m.slipUntil) p.st = 0;
    }
    if (p.st !== 1 && !p.air && inPit(p.x, p.z)) this.fall(m, now);
  }

  /**
   * A simple bot: carry the enemy flag home, return a dropped own flag, otherwise go for the enemy flag; with empty
   * hands it detours to a nearby crate. It walks around pits, sometimes jumps an incoming net, and nets or lobs at foes.
   */
  private thinkBot(m: Member, all: Member[], now: number, dt: number): void {
    const p = m.p;
    if (p.st !== 0) return;
    const foes = all.filter((o) => o.p.team !== p.team);
    const enemyFlag = this.flags.find((f) => f.team !== p.team);
    const ownFlag = this.flags.find((f) => f.team === p.team);
    let goal: { x: number; z: number } = homeOf(p.team);
    if (!p.flag) {
      // Nets and bananas come only from crates, and only they make a carrier drop a flag: when a foe runs off with
      // the bot's own flag, an empty-handed bot fetches from any ready crate, then chases the carrier.
      const stolen = ownFlag !== undefined && ownFlag.carrier >= 0;
      if (ownFlag?.away || stolen) goal = ownFlag!;
      else if (enemyFlag) goal = enemyFlag; // free, or chase the carrier, whoever it is
      if (p.nets + p.bananas === 0) {
        const near = (c: { x: number; z: number }) => Math.hypot(c.x - p.x, c.z - p.z);
        const ready = CRATES.filter((c, i) => now >= this.crateReadyAt[i] && (stolen || near(c) < 7));
        const crate = ready.sort((a, b) => near(a) - near(b))[0];
        if (crate) goal = crate;
      }
    }
    let dx = goal.x - p.x;
    let dz = goal.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.3) {
      dx /= d;
      dz /= d;
      // Near a pit, slide around its rim instead of walking in: drop the part of the heading that points into the
      // hole (head-on, pick a side by id) and lean outward a little the closer the bot is.
      const reach = T.pits.radius + 1.6;
      for (const q of PITS) {
        const ox = p.x - q.x;
        const oz = p.z - q.z;
        const dc = Math.hypot(ox, oz);
        if (dc >= reach || dc < 1e-6) continue;
        const nx = ox / dc;
        const nz = oz / dc;
        const inward = dx * nx + dz * nz;
        if (inward < 0) {
          dx -= inward * nx;
          dz -= inward * nz;
          if (Math.hypot(dx, dz) < 0.2) {
            const s = p.id % 2 === 0 ? 1 : -1;
            dx = -nz * s;
            dz = nx * s;
          }
        }
        const push = (0.5 * (reach - dc)) / 1.6;
        dx += nx * push;
        dz += nz * push;
        const len = Math.hypot(dx, dz);
        dx /= len;
        dz /= len;
      }
      const step = Math.min(d, T.player.speed * 0.8 * dt);
      const others = all.filter((o) => o !== m).map((o) => o.p);
      // Someone standing in the way: try stepping past them at a slant before giving up this tick.
      for (const turn of [0, 0.9, -0.9, 1.6, -1.6]) {
        const tx = dx * Math.cos(turn) - dz * Math.sin(turn);
        const tz = dx * Math.sin(turn) + dz * Math.cos(turn);
        const next = resolveArenaMove(p.x + tx * step, p.z + tz * step, others);
        if (inPit(next.x, next.z) || Math.hypot(next.x - p.x, next.z - p.z) < step * 0.4) continue;
        p.x = round2(next.x);
        p.z = round2(next.z);
        p.ry = wrapAngle(Math.atan2(tx, tz));
        break;
      }
    }
    // A net flying at the bot from close by: about half the time it jumps over it.
    for (const n of this.nets) {
      if (n.owner === p.id || n.seenBy.has(p.id)) continue;
      const along = (p.x - n.x) * n.dx + (p.z - n.z) * n.dz;
      if (along > 0 && along < 2.5 && segDist(p.x, p.z, n.x, n.z, n.x + n.dx * 3, n.z + n.dz * 3) < T.net.hitRadius + 0.3) {
        n.seenBy.add(p.id);
        if (Math.random() < 0.5) this.jump(m, now);
        break;
      }
    }
    // Throw at the nearest foe in range, unless a teammate stands closer on that line (hits hit everyone).
    let near: Member | undefined;
    for (const o of foes) if (!near || Math.hypot(o.p.x - p.x, o.p.z - p.z) < Math.hypot(near.p.x - p.x, near.p.z - p.z)) near = o;
    if (!near) return;
    const nd = Math.hypot(near.p.x - p.x, near.p.z - p.z);
    const ang = Math.atan2(near.p.x - p.x, near.p.z - p.z);
    const blocked = all.some((o) => o !== m && o.p.team === p.team && segDist(o.p.x, o.p.z, p.x, p.z, near!.p.x, near!.p.z) < 1.5);
    if (blocked) return;
    if (nd < T.net.range * 0.7) this.throwNet(m, ang, now);
    else if (nd < T.banana.range) this.throwBanana(m, ang, nd, now);
  }

  private tickFlags(all: Member[], now: number): void {
    for (const f of this.flags) {
      const carrier = f.carrier >= 0 ? this.members.get(f.carrier) : undefined;
      if (f.carrier >= 0 && !carrier) {
        f.carrier = -1;
        f.away = true;
        f.returnAt = now + T.flag.returnMs;
      }
      if (carrier) {
        f.x = carrier.p.x;
        f.z = carrier.p.z;
        continue;
      }
      if (f.away && now >= f.returnAt) this.returnFlag(f, 0);
      for (const m of all) {
        if (m.p.st !== 0 || Math.hypot(m.p.x - f.x, m.p.z - f.z) > T.flag.pickupRadius) continue;
        if (m.p.team === f.team) {
          if (f.away) this.returnFlag(f, m.p.id);
        } else if (!m.p.flag) {
          f.carrier = m.p.id;
          f.away = false;
          m.p.flag = true;
          m.stats.pickups++;
          this.fire({ t: "ev", k: "flag-taken", team: f.team, by: m.p.id });
          break;
        }
      }
    }
    // A capture counts even when your own flag is away, so a stuck flag never stalls the match.
    for (const f of this.flags) {
      const c = f.carrier >= 0 ? this.members.get(f.carrier) : undefined;
      if (!c) continue;
      const h = homeOf(c.p.team);
      if (Math.hypot(c.p.x - h.x, c.p.z - h.z) <= T.home.radius) {
        this.score[c.p.team]++;
        c.stats.captures++;
        c.p.flag = false;
        this.fire({ t: "ev", k: "capture", team: c.p.team, by: c.p.id });
        this.returnFlag(f, c.p.id, false);
      }
    }
  }

  private returnFlag(f: FlagState, by: number, announce = true): void {
    const h = homeOf(f.team);
    f.x = h.x;
    f.z = h.z;
    f.carrier = -1;
    f.away = false;
    if (announce) this.fire({ t: "ev", k: "flag-returned", team: f.team, by });
  }

  private finish(now: number): void {
    this.phase = "over";
    this.phaseEndsAt = now + T.rematchSeconds * 1000;
    for (const m of this.members.values()) {
      this.dropFlag(m, now);
      if (m.p.st === 3) this.sendHome(m);
      m.p.st = 0;
    }
    this.nets = [];
    this.lobs = [];
    const winner: Team | "draw" = this.score.blue === this.score.orange ? "draw" : this.score.blue > this.score.orange ? "blue" : "orange";
    const list = [...this.members.values()];
    const best = (title: string, key: ArenaResult["awards"][number]["key"], pick: (s: Stats) => number, tie?: (s: Stats) => number) => {
      let top: Member | undefined;
      for (const m of list) {
        if (pick(m.stats) === 0) continue;
        if (!top || pick(m.stats) > pick(top.stats) || (pick(m.stats) === pick(top.stats) && (tie?.(m.stats) ?? 0) > (tie?.(top.stats) ?? 0))) top = m;
      }
      return top ? [{ key, title, player: top.p.id, name: top.p.name, count: pick(top.stats) }] : [];
    };
    this.result = {
      winner,
      awards: [
        ...best("Flag runner", "runner", (s) => s.captures, (s) => s.pickups),
        ...best("Net master", "net", (s) => s.nets),
        ...best("Banana boss", "banana", (s) => s.slipsCaused),
        ...best("Slippery feet", "slippery", (s) => s.slipsTaken),
      ],
    };
  }

  private snapshot(now: number): ArenaSnapshot {
    const left = this.phase === "play" ? this.matchEndsAt - now : this.phase === "waiting" ? 0 : this.phaseEndsAt - now;
    return {
      t: "arena",
      phase: this.phase,
      left: Math.max(0, left),
      score: { ...this.score },
      players: [...this.members.values()].map((m) => ({ ...m.p })),
      flags: this.flags.map((f) => ({ team: f.team, x: round2(f.x), z: round2(f.z), carrier: f.carrier, away: f.away })),
      nets: this.nets.map((n) => ({ id: n.id, x: round2(n.x), z: round2(n.z), ry: round2(Math.atan2(n.dx, n.dz)) })),
      lobs: this.lobs.map((l) => ({ id: l.id, sx: l.sx, sz: l.sz, x: l.x, z: l.z, age: Math.max(0, Math.round(now - l.start)), total: Math.round(l.total) })),
      peels: this.peels.map((q) => ({ id: q.id, x: q.x, z: q.z })),
      crates: this.crateReadyAt.map((t) => now >= t),
      result: this.phase === "over" ? this.result : undefined,
    };
  }

  private broadcast(now: number): void {
    const snap = JSON.stringify(this.snapshot(now));
    const evs = this.events.map((e) => JSON.stringify(e));
    this.events = [];
    for (const m of this.members.values()) {
      m.send(snap);
      for (const e of evs) m.send(e);
    }
  }
}

/** Distance from a point to the segment a-b. */
function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const vx = bx - ax;
  const vz = bz - az;
  const len2 = vx * vx + vz * vz;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2));
  return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
}
