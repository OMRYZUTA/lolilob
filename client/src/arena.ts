import * as THREE from "three";
import { EXIT_KEYS } from "../../shared/layout.ts";
import { T, TEAMS, otherTeam, resolveArenaMove, type ArenaEvent, type ArenaPlayer, type ArenaSnapshot, type Team } from "../../shared/arena.ts";
import type { ClientMessage } from "../../shared/protocol.ts";
import { makeAvatar, type Avatar } from "./avatar.ts";
import { buildArenaScene, Fireworks, floatingText, makeBanana, makeCrate, makeFlag, makeNetBall, makeNetCage, makePeel, TEAM_COLOR, TEAM_HUE, TEAM_NAME, waveCloth, type FlagMesh } from "./arenaScene.ts";
import type { Input } from "./input.ts";
import { sfx } from "./sfx.ts";

interface Ent {
  avatar: Avatar;
  ring: THREE.Mesh;
  cage: THREE.Mesh;
  carried: THREE.Group;
  p: ArenaPlayer;
  tx: number;
  tz: number;
  try: number;
  spin: number;
  hits: number;
  dance: number;
  jumps: number;
  /** Seconds since this player fell into a pit, or -1. */
  fallT: number;
  moving: boolean;
}

interface Host {
  send(msg: ClientMessage): void;
  leave(): void;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  input: Input;
  coarse: boolean;
  /** The shared Dance action: picks a random move, plays it here and tells the server. */
  dance(): void;
}

const HOLD_TO_LEAVE_MS = 800;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, id?: string, cls?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (id) e.id = id;
  if (cls) e.className = cls;
  return e;
};

/** Everything the player sees and does while in the flags arena. */
export class ArenaClient {
  readonly scene = buildArenaScene();
  active = false;
  private team: Team = "blue";
  private myId = -1;
  private myName = "";
  private ents = new Map<number, Ent>();
  private me = { x: 0, z: 0, ry: 0 };
  private snap: ArenaSnapshot | null = null;
  private flagMeshes = new Map<Team, FlagMesh>();
  private crateMeshes: ReturnType<typeof makeCrate>[] = [];
  private nets = new Map<number, THREE.Mesh>();
  private lobs = new Map<number, THREE.Group>();
  private peels = new Map<number, THREE.Group>();
  private pops: { s: THREE.Sprite; age: number; vy: number }[] = [];
  private mouse = { x: 0, y: 0, seen: false };
  private aim = { ang: 0, dist: T.banana.range };
  private drag: { ang: number; dist: number } | null = null;
  private reticle: THREE.Mesh;
  private ray = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private dashUntil = 0;
  private dashReadyAt = 0;
  private jumpReadyAt = 0;
  private fireworks: Fireworks;
  private bigTimer = 0;
  private sendAt = 0;
  private strugAt = 0;
  private lastSent = { x: NaN, z: NaN, ry: NaN };
  private leaveHeldAt = 0;
  private shake = 0;
  private lastTick = -1;
  private lastPhase = "";
  private camPos = new THREE.Vector3(0, 14, 10);
  private hud: { root: HTMLElement; score: HTMLElement; clock: HTMLElement; banner: HTMLElement; ammo: HTMLElement; keys: HTMLElement; big: HTMLElement; cheer: HTMLElement; over: HTMLElement; leave: HTMLElement; dance: HTMLButtonElement; net?: HTMLElement; banana?: HTMLElement; dash?: HTMLElement; jump?: HTMLElement };

  constructor(private host: Host) {
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.42, 24), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false }));
    this.reticle.rotation.x = -Math.PI / 2;
    this.reticle.position.y = 0.05;
    this.reticle.renderOrder = 5;
    this.reticle.visible = false;
    this.scene.add(this.reticle);
    for (const team of TEAMS) {
      const f = makeFlag(team);
      this.flagMeshes.set(team, f);
      this.scene.add(f.group);
    }
    this.crateMeshes = T.crates.spots.map(([x, z]) => {
      const c = makeCrate();
      c.group.position.set(x, 0, z);
      this.scene.add(c.group);
      return c;
    });
    this.fireworks = new Fireworks(this.scene);
    this.hud = this.buildHud();
    this.bindInput();
  }

  // ---- HUD and input wiring ----

  private buildHud() {
    const root = el("div", "arena-hud");
    root.hidden = true;
    if (this.host.coarse) root.classList.add("coarse");
    const top = el("div", undefined, "arena-top");
    const score = el("div", undefined, "arena-score");
    const clock = el("div", undefined, "arena-clock");
    top.append(score, clock);
    const banner = el("div", "arena-banner");
    const ammo = el("div", "arena-ammo");
    // The controls, always on screen on a Mac so nobody has to guess how to throw.
    const keys = el("div", "arena-keys");
    keys.innerHTML = "<b>Net</b> click or <kbd>J</kbd> <b>Banana</b> right-click or <kbd>K</kbd> <b>Jump</b> <kbd>Space</kbd> <b>Dash</b> <kbd>Shift</kbd> <b>Aim</b> mouse <b>Move</b> <kbd>WASD</kbd>";
    keys.hidden = this.host.coarse;
    const big = el("div", "arena-big");
    const cheer = el("div", "arena-cheer");
    const over = el("div", "arena-over");
    over.hidden = true;
    const leave = el("button", "arena-leave");
    leave.type = "button";
    leave.textContent = this.host.coarse ? "Leave" : "Hold Q, U or Backspace to leave";
    // Dancing works in every phase, so a team can celebrate a capture or the final score.
    const dance = el("button", "arena-dance", "dance");
    dance.type = "button";
    dance.textContent = "Dance";
    if (!this.host.coarse) dance.append(Object.assign(el("kbd"), { textContent: "G" }));
    root.append(top, banner, ammo, keys, big, cheer, over, leave, dance);
    const h: ArenaClient["hud"] = { root, score, clock, banner, ammo, keys, big, cheer, over, leave, dance };
    if (this.host.coarse) {
      const pad = el("div", undefined, "arena-pad");
      const mk = (id: string, label: string) => {
        const b = el("button", id, "arena-throw");
        b.type = "button";
        b.textContent = label;
        pad.append(b);
        return b;
      };
      h.net = mk("arena-net", "Net");
      h.banana = mk("arena-banana", "Banana");
      h.dash = mk("arena-dash", "Dash");
      h.jump = mk("arena-jump", "Jump");
      root.append(pad);
    }
    document.body.append(root);
    return h;
  }

  private bindInput(): void {
    const { canvas, coarse } = this.host;
    addEventListener("keydown", (e) => {
      if (!this.active || e.repeat || e.target instanceof HTMLInputElement) return;
      if (e.code === "KeyJ") this.throwNet(false);
      else if (e.code === "KeyK") this.throwBanana(false);
      else if (e.code === "Space") {
        e.preventDefault();
        this.jump();
      } else if (e.code === "ShiftLeft" || e.code === "ShiftRight") this.dash();
      else if (EXIT_KEYS.includes(e.code)) this.leaveHeldAt = performance.now();
      this.struggle();
    });
    addEventListener("keyup", (e) => {
      if (EXIT_KEYS.includes(e.code)) this.leaveHeldAt = 0;
    });
    this.hud.dance.addEventListener("click", () => {
      this.host.dance();
      // A focused button would also take the next Space press (dash) as a click.
      this.hud.dance.blur();
    });
    canvas.addEventListener("contextmenu", (e) => {
      if (this.active) e.preventDefault();
    });
    canvas.addEventListener("pointermove", (e) => {
      if (e.pointerType !== "mouse") return;
      this.mouse = { x: (e.clientX / innerWidth) * 2 - 1, y: -(e.clientY / innerHeight) * 2 + 1, seen: true };
    });
    canvas.addEventListener("pointerdown", (e) => {
      if (!this.active || e.pointerType !== "mouse") return;
      this.mouse = { x: (e.clientX / innerWidth) * 2 - 1, y: -(e.clientY / innerHeight) * 2 + 1, seen: true };
      this.updateAim();
      if (e.button === 0) this.throwNet(false);
      else if (e.button === 2) this.throwBanana(false);
    });
    if (!coarse) {
      this.hud.leave.addEventListener("pointerdown", () => (this.leaveHeldAt = performance.now()));
      this.hud.leave.addEventListener("pointerup", () => (this.leaveHeldAt = 0));
    } else {
      this.hud.leave.addEventListener("pointerdown", () => (this.leaveHeldAt = performance.now()));
      this.hud.leave.addEventListener("pointerup", () => (this.leaveHeldAt = 0));
      this.hud.leave.addEventListener("pointercancel", () => (this.leaveHeldAt = 0));
      this.bindThrowButton(this.hud.net!, (aimed) => this.throwNet(aimed));
      this.bindThrowButton(this.hud.banana!, (aimed) => this.throwBanana(aimed));
      this.hud.dash!.addEventListener("pointerdown", () => {
        this.dash();
        this.struggle();
      });
      this.hud.jump!.addEventListener("pointerdown", () => {
        this.jump();
        this.struggle();
      });
    }
  }

  /** Tap to aim at the nearest opponent, or drag away from the button to aim by hand. */
  private bindThrowButton(btn: HTMLElement, fire: (aimed: boolean) => void): void {
    let id: number | null = null;
    let sx = 0;
    let sy = 0;
    btn.addEventListener("pointerdown", (e) => {
      id = e.pointerId;
      sx = e.clientX;
      sy = e.clientY;
      btn.setPointerCapture(e.pointerId);
      this.struggle();
    });
    btn.addEventListener("pointermove", (e) => {
      if (e.pointerId !== id) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      const len = Math.hypot(dx, dy);
      if (len < 14) {
        this.drag = null;
        return;
      }
      this.drag = { ang: Math.atan2(dx, dy), dist: Math.min(T.banana.range, Math.max(T.banana.minRange, (len / 110) * T.banana.range)) };
    });
    const end = (e: PointerEvent, cancelled: boolean) => {
      if (e.pointerId !== id) return;
      id = null;
      if (!cancelled) {
        if (this.drag) this.aim = { ...this.drag };
        fire(this.drag !== null);
      }
      this.drag = null;
    };
    btn.addEventListener("pointerup", (e) => end(e, false));
    btn.addEventListener("pointercancel", (e) => end(e, true));
  }

  // ---- Entering and leaving ----

  enter(self: { id: number; name: string; hue: number; x: number; z: number }, team: Team): void {
    this.active = true;
    this.team = team;
    this.myId = self.id;
    this.myName = self.name;
    this.snap = null;
    this.lastPhase = "";
    this.hud.root.hidden = false;
    this.hud.over.hidden = true;
    this.hud.banner.textContent = "";
    this.me = { x: homeX(team), z: 0, ry: team === "blue" ? Math.PI / 2 : -Math.PI / 2 };
    this.camPos.set(this.me.x, 17, this.me.z + 12.5);
  }

  exit(): void {
    this.active = false;
    this.hud.root.hidden = true;
    for (const e of this.ents.values()) this.removeEnt(e);
    this.ents.clear();
    this.snap = null;
    // The lobby's resize handler puts the lobby field of view back.
    window.dispatchEvent(new Event("resize"));
  }

  private removeEnt(e: Ent): void {
    this.scene.remove(e.avatar.group);
    e.avatar.dispose();
  }

  setPosition(x: number, z: number): void {
    this.me.x = x;
    this.me.z = z;
  }

  // ---- Actions ----

  private myPlayer(): ArenaPlayer | undefined {
    return this.snap?.players.find((p) => p.id === this.myId);
  }

  private updateAim(): void {
    if (this.drag) {
      this.aim = { ...this.drag };
      return;
    }
    if (this.host.coarse || !this.mouse.seen) return;
    this.ray.setFromCamera(new THREE.Vector2(this.mouse.x, this.mouse.y), this.host.camera);
    const pt = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(this.ground, pt)) return;
    const dx = pt.x - this.me.x;
    const dz = pt.z - this.me.z;
    if (Math.hypot(dx, dz) < 0.2) return;
    this.aim = { ang: Math.atan2(dx, dz), dist: Math.hypot(dx, dz) };
  }

  private nearestOpponent(): ArenaPlayer | undefined {
    let best: ArenaPlayer | undefined;
    let bd = Infinity;
    for (const p of this.snap?.players ?? []) {
      if (p.team === this.team) continue;
      const d = Math.hypot(p.x - this.me.x, p.z - this.me.z);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  }

  /** Aim for a throw: by hand when aimed, otherwise at the mouse, or on a phone at the nearest opponent. */
  private aimFor(aimed: boolean): { ang: number; dist: number } {
    if (aimed || !this.host.coarse) return this.aim;
    const o = this.nearestOpponent();
    if (!o) return { ang: this.me.ry, dist: T.banana.range };
    const dx = o.x - this.me.x;
    const dz = o.z - this.me.z;
    return { ang: Math.atan2(dx, dz), dist: Math.hypot(dx, dz) };
  }

  private throwNet(aimed: boolean): void {
    const p = this.myPlayer();
    if (!this.active || !p || this.snap?.phase !== "play" || p.st !== 0 || p.flag || p.nets < 1) return;
    const a = this.aimFor(aimed);
    this.me.ry = a.ang;
    this.host.send({ t: "net", ang: a.ang });
  }

  private throwBanana(aimed: boolean): void {
    const p = this.myPlayer();
    if (!this.active || !p || this.snap?.phase !== "play" || p.st !== 0 || p.bananas < 1) return;
    const a = this.aimFor(aimed);
    if (!p.flag) this.me.ry = a.ang;
    this.host.send({ t: "banana", ang: a.ang, dist: a.dist });
  }

  private dash(): void {
    const p = this.myPlayer();
    const now = performance.now();
    if (!this.active || !p || this.snap?.phase !== "play" || p.st !== 0 || now < this.dashReadyAt) return;
    this.dashReadyAt = now + T.player.dashCooldownMs;
    this.dashUntil = now + T.player.dashMs;
    this.host.send({ t: "dash" });
    sfx.dash();
  }

  /** A netted or slipping robot cannot dance; the server checks the same. */
  canDance(): boolean {
    return this.active && this.myPlayer()?.st === 0;
  }

  dance(move: number): void {
    this.ents.get(this.myId)?.avatar.dance(move);
  }

  /** Hops at once on this screen; the server decides what the jump sails over. */
  private jump(): void {
    const p = this.myPlayer();
    const now = performance.now();
    if (!this.active || !p || p.st !== 0 || now < this.jumpReadyAt) return;
    this.jumpReadyAt = now + T.player.jumpCooldownMs;
    this.ents.get(this.myId)?.avatar.jump();
    this.host.send({ t: "jump" });
    sfx.jump();
  }

  private struggle(): void {
    const now = performance.now();
    if (this.myPlayer()?.st !== 1 || now - this.strugAt < 80) return;
    this.strugAt = now;
    this.host.send({ t: "struggle" });
  }

  // ---- Server messages ----

  onSnapshot(s: ArenaSnapshot): void {
    this.snap = s;
    const seen = new Set<number>();
    for (const p of s.players) {
      seen.add(p.id);
      if (p.id === this.myId) {
        if (p.st !== 0) {
          this.me.x = p.x;
          this.me.z = p.z;
        } else if (Math.hypot(p.x - this.me.x, p.z - this.me.z) > 2.5) {
          this.me.x = p.x;
          this.me.z = p.z;
        }
      }
      let e = this.ents.get(p.id);
      if (e && e.p.team !== p.team) {
        this.removeEnt(e);
        this.ents.delete(p.id);
        e = undefined;
      }
      if (!e) {
        const avatar = makeAvatar(p.name, TEAM_HUE[p.team], p.id === this.myId, p.hair);
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 0.95, 32), new THREE.MeshBasicMaterial({ color: TEAM_COLOR[p.team] }));
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = 0.025;
        const cage = makeNetCage();
        cage.visible = false;
        const carried = makeFlag(otherTeam(p.team));
        carried.group.scale.setScalar(0.45);
        carried.group.position.set(0, 0.9, -0.5);
        carried.beacon.visible = false;
        carried.group.visible = false;
        avatar.group.add(ring, cage, carried.group);
        this.scene.add(avatar.group);
        avatar.group.position.set(p.x, 0, p.z);
        e = { avatar, ring, cage, carried: carried.group, p, tx: p.x, tz: p.z, try: p.ry, spin: 0, hits: p.hits, dance: p.dance, jumps: p.jumps, fallT: -1, moving: false };
        this.ents.set(p.id, e);
      }
      if (p.dance !== e.dance) {
        e.dance = p.dance;
        // This player's own robot already started the move when the button was pressed.
        if (p.id !== this.myId) e.avatar.dance(p.danceMove);
      }
      if (p.hits !== e.hits) {
        e.hits = p.hits;
        if (p.st === 2) e.spin = T.banana.slipMs / 1000;
      }
      // Your own hop already played when you pressed jump.
      if (p.jumps !== e.jumps) {
        e.jumps = p.jumps;
        if (p.id !== this.myId) e.avatar.jump();
      }
      if (p.st === 3 && e.fallT < 0) e.fallT = 0;
      // Climbing out of a pit puts the player straight back at their flag, without gliding across the pitch.
      if (e.p.st === 3 && p.st !== 3) e.avatar.group.position.set(p.x, 0, p.z);
      if (p.st !== 3) e.fallT = -1;
      e.p = p;
      e.tx = p.x;
      e.tz = p.z;
      e.try = p.ry;
      e.cage.visible = p.st === 1;
      e.carried.visible = p.flag;
    }
    for (const [id, e] of this.ents) {
      if (!seen.has(id)) {
        this.removeEnt(e);
        this.ents.delete(id);
      }
    }
    this.syncProjectiles(s);
    s.crates.forEach((on, i) => {
      const c = this.crateMeshes[i];
      c.fruit.visible = on;
    });
    this.updatePhase(s);
  }

  private syncProjectiles(s: ArenaSnapshot): void {
    const sync = <M extends THREE.Object3D>(map: Map<number, M>, ids: number[], make: () => M) => {
      const live = new Set(ids);
      for (const [id, m] of map) {
        if (!live.has(id)) {
          this.scene.remove(m);
          map.delete(id);
        }
      }
      for (const id of ids) {
        if (!map.has(id)) {
          const m = make();
          map.set(id, m);
          this.scene.add(m);
        }
      }
    };
    sync(this.nets, s.nets.map((n) => n.id), makeNetBall);
    sync(this.lobs, s.lobs.map((l) => l.id), makeBanana);
    sync(this.peels, s.peels.map((q) => q.id), makePeel);
    for (const n of s.nets) this.nets.get(n.id)!.position.set(n.x, 1.1, n.z);
    for (const q of s.peels) this.peels.get(q.id)!.position.set(q.x, 0, q.z);
    for (const l of s.lobs) {
      const f = Math.min(1, l.age / l.total);
      const m = this.lobs.get(l.id)!;
      m.userData = { sx: l.sx, sz: l.sz, x: l.x, z: l.z, f, at: performance.now(), total: l.total };
    }
  }

  private updatePhase(s: ArenaSnapshot): void {
    const h = this.hud;
    h.score.replaceChildren();
    for (const team of TEAMS) {
      const b = el("span", undefined, `arena-team ${team}`);
      b.textContent = `${TEAM_NAME[team]} ${s.score[team]}`;
      h.score.append(b);
    }
    const secs = Math.ceil(s.left / 1000);
    h.clock.textContent = s.phase === "play" ? `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}` : "";
    h.big.textContent = s.phase === "countdown" ? String(Math.max(1, secs)) : "";
    if (s.phase === "countdown" && secs !== this.lastTick) sfx.tick();
    this.lastTick = secs;
    if (s.phase === "waiting") h.banner.textContent = "Waiting for another player to join the arena...";
    else if (this.lastPhase === "waiting" || this.lastPhase === "") h.banner.textContent = "";
    if (s.phase === "play" && this.lastPhase === "countdown") {
      sfx.go();
      this.say("Go! Steal their flag!");
    }
    if (s.phase === "over" && this.lastPhase !== "over" && this.lastPhase !== "") {
      const w = s.result?.winner;
      if (w && w !== "draw") {
        sfx.win();
        this.celebrate(w, `${TEAM_NAME[w]} wins!`, 12);
        window.setTimeout(() => this.active && this.snap?.phase === "over" && this.celebrate(w, `${TEAM_NAME[w]} wins!`, 10), 3800);
      }
    }
    if (s.phase === "over") this.showOver(s, secs);
    else h.over.hidden = true;
    this.lastPhase = s.phase;

    const me = this.myPlayer();
    if (me) {
      const net = me.flag ? "No nets while carrying" : `Nets ${me.nets}/${T.net.max}`;
      const empty = me.nets + me.bananas === 0 ? "  |  Grab a crate for a net and a banana" : "";
      const state = me.st === 1 ? "  |  Mash any key to wriggle free!" : me.st === 3 ? "  |  You fell in a pit - back to your flag" : "";
      h.ammo.textContent = `${net}  |  Bananas ${me.bananas}/${T.banana.max}${state || empty}`;
      if (h.net) h.net.classList.toggle("off", !me.nets || me.flag);
      if (h.banana) {
        h.banana.textContent = me.flag ? "Peel" : "Banana";
        h.banana.classList.toggle("off", !me.bananas);
      }
    }
  }

  private showOver(s: ArenaSnapshot, secs: number): void {
    const o = this.hud.over;
    o.hidden = false;
    o.replaceChildren();
    const r = s.result;
    const title = el("h2");
    title.textContent = !r || r.winner === "draw" ? "Draw!" : `${TEAM_NAME[r.winner]} wins!`;
    o.append(title);
    const list = el("ul");
    for (const a of r?.awards ?? []) {
      const li = el("li");
      li.textContent = `${a.title}: ${a.name} (${a.count})`;
      list.append(li);
    }
    o.append(list);
    const next = el("p");
    next.textContent = `Next match in ${secs}s`;
    o.append(next);
  }

  private bannerTimer = 0;
  private say(text: string): void {
    this.hud.banner.textContent = text;
    clearTimeout(this.bannerTimer);
    this.bannerTimer = window.setTimeout(() => {
      if (this.hud.banner.textContent === text) this.hud.banner.textContent = "";
    }, 3500);
  }

  private nameOf(id: number): string {
    return this.snap?.players.find((p) => p.id === id)?.name ?? "Someone";
  }

  private pop(x: number, z: number, text: string, color: string): void {
    const s = floatingText(text, color);
    s.position.set(x, 2.8, z);
    this.scene.add(s);
    this.pops.push({ s, age: 0, vy: 1.6 });
  }

  onEvent(e: ArenaEvent): void {
    const ent = (id: number) => this.ents.get(id);
    switch (e.k) {
      case "throw":
        if (e.kind === "net") sfx.net();
        else sfx.banana();
        break;
      case "net": {
        const t = ent(e.target);
        if (t) this.pop(t.p.x, t.p.z, "NET!", "#f4f1de");
        sfx.netHit();
        this.say(e.by ? `${this.nameOf(e.by)} netted ${this.nameOf(e.target)}` : `${this.nameOf(e.target)} got netted`);
        if (e.target === this.myId) this.shake = 0.5;
        break;
      }
      case "slip": {
        const t = ent(e.target);
        if (t) this.pop(t.p.x, t.p.z, "SLIP!", "#ffe135");
        sfx.slip();
        this.say(`${this.nameOf(e.target)} slipped on a banana`);
        if (e.target === this.myId) this.shake = 0.5;
        break;
      }
      case "flag-taken":
        sfx.flag();
        this.say(`${this.nameOf(e.by)} grabbed the ${TEAM_NAME[e.team]} flag!`);
        break;
      case "flag-dropped":
        this.say(`The ${TEAM_NAME[e.team]} flag was dropped!`);
        break;
      case "flag-returned":
        this.say(`The ${TEAM_NAME[e.team]} flag is back home`);
        break;
      case "capture":
        sfx.capture();
        this.say(`${this.nameOf(e.by)} captured a flag for ${TEAM_NAME[e.team]}!`);
        this.celebrate(e.team, `${TEAM_NAME[e.team]} scores!`, 6);
        break;
      case "fall": {
        const t = ent(e.target);
        if (t) this.pop(t.p.x, t.p.z, "FELL IN!", "#ff9f9f");
        sfx.fall();
        this.say(`${this.nameOf(e.target)} fell into a pit`);
        if (e.target === this.myId) this.shake = 0.4;
        break;
      }
      case "dodge": {
        const t = ent(e.target);
        if (t) this.pop(t.p.x, t.p.z, "DODGE!", "#9ff0e6");
        if (e.target === this.myId) sfx.dodge();
        break;
      }
    }
  }

  /** Fireworks over the scoring team's home and a big cheer across the screen. */
  private celebrate(team: Team, text: string, rockets: number): void {
    const h = homeX(team);
    const colors = [TEAM_COLOR[team], 0xffd166, 0xffffff, 0xff6b6b, 0x2ec4b6];
    for (let i = 0; i < rockets; i++) {
      // Every other rocket goes up near this player so the show is on screen wherever they stand.
      const x = i % 2 === 0 ? h + (Math.random() - 0.5) * 6 : this.me.x + (Math.random() - 0.5) * 14;
      const z = i % 2 === 0 ? (Math.random() - 0.5) * 10 : this.me.z - 3 + (Math.random() - 0.5) * 6;
      this.fireworks.launch(x, z, colors[i % colors.length], 8, i * 0.28);
      sfx.boom(0.55 + i * 0.28);
    }
    const c = this.hud.cheer;
    c.textContent = text;
    c.className = `arena-cheer ${team} show`;
    clearTimeout(this.bigTimer);
    this.bigTimer = window.setTimeout(() => (c.className = "arena-cheer"), 2600);
  }

  // ---- Per frame ----

  update(dt: number, t: number): void {
    const s = this.snap;
    const me = this.myPlayer();
    this.updateAim();
    const free = !!me && me.st === 0;
    let moving = false;
    if (free) {
      const m = this.host.input.move();
      moving = Math.hypot(m.x, m.y) > 0.05;
      if (moving) {
        const dashing = performance.now() < this.dashUntil;
        const sp = T.player.speed * (dashing ? T.player.dashMultiplier : 1);
        const others = [...this.ents.values()].filter((e) => e.p.id !== this.myId).map((e) => ({ x: e.tx, z: e.tz }));
        const p = resolveArenaMove(this.me.x + m.x * sp * dt, this.me.z - m.y * sp * dt, others);
        this.me.x = p.x;
        this.me.z = p.z;
        this.me.ry = Math.atan2(m.x, -m.y);
      }
    } else if (me) {
      const k = 1 - Math.exp(-dt * 20);
      this.me.x += (me.x - this.me.x) * k;
      this.me.z += (me.z - this.me.z) * k;
    }
    if (me && t - this.sendAt > 0.05 && (this.me.x !== this.lastSent.x || this.me.z !== this.lastSent.z || this.me.ry !== this.lastSent.ry)) {
      this.sendAt = t;
      this.lastSent = { ...this.me };
      this.host.send({ t: "move", x: this.me.x, z: this.me.z, ry: this.me.ry });
    }

    if (this.leaveHeldAt && performance.now() - this.leaveHeldAt > HOLD_TO_LEAVE_MS) {
      this.leaveHeldAt = 0;
      this.host.leave();
      return;
    }
    this.hud.leave.classList.toggle("holding", this.leaveHeldAt > 0);

    for (const e of this.ents.values()) {
      const g = e.avatar.group;
      const isMe = e.p.id === this.myId;
      if (isMe) {
        g.position.set(this.me.x, 0, this.me.z);
        g.rotation.y = this.me.ry;
      } else {
        const k = 1 - Math.exp(-dt * 14);
        const dx = e.tx - g.position.x;
        const dz = e.tz - g.position.z;
        e.moving = Math.hypot(dx, dz) > 0.03;
        g.position.x += dx * k;
        g.position.z += dz * k;
        let da = e.try - g.rotation.y;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        g.rotation.y += da * k;
      }
      if (e.fallT >= 0) {
        // Dropping into the pit: shrink and sink below the floor, then wait to climb out at home.
        e.fallT += dt;
        const f = Math.min(1, e.fallT / 0.6);
        g.position.y = -f * f * 2.4;
        g.scale.setScalar(1 - f * 0.5);
        g.rotation.y += dt * 8 * (1 - f);
      } else if (e.spin > 0) {
        e.spin = Math.max(0, e.spin - dt);
        const f = 1 - e.spin / (T.banana.slipMs / 1000);
        g.rotation.y += f * 14 * dt;
        g.position.y = Math.sin(Math.min(1, f * 1.6) * Math.PI) * 0.7;
      } else g.position.y = 0;
      if (e.fallT < 0 && g.scale.x !== 1) g.scale.setScalar(1);
      e.cage.rotation.y += dt;
      e.avatar.update(dt, isMe ? moving : e.moving);
    }

    if (s) {
      for (const f of s.flags) {
        const mesh = this.flagMeshes.get(f.team)!;
        mesh.group.visible = f.carrier < 0;
        mesh.group.position.set(f.x, 0, f.z);
        mesh.beacon.visible = f.away;
        waveCloth(mesh, t);
      }
      for (const [, e] of this.ents) waveCloth({ cloth: e.carried.children[1] as THREE.Mesh } as FlagMesh, t);
      const now = performance.now();
      for (const m of this.lobs.values()) {
        const d = m.userData as { sx: number; sz: number; x: number; z: number; f: number; at: number; total: number };
        if (!d.total) continue;
        const f = Math.min(1, d.f + (now - d.at) / d.total);
        m.position.set(d.sx + (d.x - d.sx) * f, 0.4 + Math.sin(f * Math.PI) * 2.6, d.sz + (d.z - d.sz) * f);
        m.rotation.z += dt * 12;
      }
      for (const n of this.nets.values()) n.rotation.y += dt * 10;
    }
    this.crateMeshes.forEach((c) => {
      c.fruit.rotation.y += dt * 1.5;
      c.fruit.position.y = 1.4 + Math.sin(t * 2) * 0.08;
    });
    for (const q of this.peels.values()) q.rotation.y += dt * 0.2;
    this.fireworks.update(dt);
    this.pops = this.pops.filter((p) => {
      p.age += dt;
      p.s.position.y += p.vy * dt;
      (p.s.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - p.age / 1.2);
      if (p.age < 1.2) return true;
      this.scene.remove(p.s);
      (p.s.material as THREE.SpriteMaterial).map?.dispose();
      p.s.material.dispose();
      return false;
    });

    // Reticle shows where a throw will go, on a Mac or while dragging on a phone.
    const showAim = !!me && (this.drag !== null || (!this.host.coarse && this.mouse.seen));
    this.reticle.visible = showAim;
    if (showAim) {
      const d = Math.min(T.banana.range, this.aim.dist);
      this.reticle.position.set(this.me.x + Math.sin(this.aim.ang) * d, 0.05, this.me.z + Math.cos(this.aim.ang) * d);
    }

    // High three-quarter camera that follows the player.
    const cam = this.host.camera;
    if (cam.fov !== 42) {
      cam.fov = 42;
      cam.updateProjectionMatrix();
    }
    const narrow = cam.aspect < 1;
    const target = new THREE.Vector3(this.me.x, narrow ? 22 : 17, this.me.z + (narrow ? 16 : 12.5));
    this.camPos.lerp(target, 1 - Math.exp(-dt * 5));
    this.shake = Math.max(0, this.shake - dt);
    cam.position.copy(this.camPos);
    cam.position.x += (Math.random() - 0.5) * this.shake * 0.6;
    cam.position.y += (Math.random() - 0.5) * this.shake * 0.6;
    cam.lookAt(this.camPos.x, 0, this.camPos.z - (narrow ? 16 : 12.5));
  }

  /** Read-only snapshot for automated checks. */
  debug(): unknown {
    const me = this.myPlayer();
    return { active: this.active, team: this.team, name: this.myName, phase: this.snap?.phase, score: this.snap?.score, me: me ? { ...me, x: this.me.x, z: this.me.z } : null, players: this.snap?.players ?? [], dancing: Object.fromEntries([...this.ents].map(([id, e]) => [id, e.avatar.dancing()])) };
  }
}

function homeX(team: Team): number {
  return team === "blue" ? -T.home.x + 2 : T.home.x - 2;
}
