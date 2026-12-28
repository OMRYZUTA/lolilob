import * as THREE from "three";
import { FRAME, PLAYER_SPEED, ROOM, SPAWN, doorAt, resolveMove, type CityFrame } from "../../shared/layout.ts";
import { ELEVATOR, ROOF_Y } from "../../shared/elevator.ts";
import { DANCE_COOLDOWN_MS, DANCE_MOVES, HAIR_STYLES, hairStyle, type PlayerState } from "../../shared/protocol.ts";
import { loadAvatarModel, makeAvatar, type Avatar } from "./avatar.ts";
import { ArenaClient } from "./arena.ts";
import { Input } from "./input.ts";
import { Net } from "./net.ts";
import { sfx } from "./sfx.ts";
import { setListener, setMuted } from "./audio.ts";
import { Voice, voiceSupported } from "./voice.ts";
import { RoomView } from "./room.ts";
import { buildScene, photoStatus } from "./scene.ts";
import {
  PARTY,
  PARTY_ORIGIN,
  BUZZ_COOKIE,
  BUZZ_DRINK,
  FALL_AT,
  INK_COLORS,
  INK_PIECE_POINTS,
  INK_SCALE,
  LEAN_EVERY_MS,
  SWING,
  onDanceFloor,
  resolvePartyMove,
  stepBalance,
  thingAt,
  type Act,
  type Balance,
  type PartySummary,
  type Thing,
} from "../../shared/party.ts";
import { PartyRoom, drawInk, swayFor } from "./party.ts";
import { Trip } from "./trip.ts";
import { SlideRide } from "./slide.ts";
import { Chat } from "./chat.ts";
import { Preview } from "./preview.ts";

const HUES = [4, 28, 48, 150, 175, 205, 260, 320];
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
$("makeLink").addEventListener("click", () => {
  const url = new URL(location.href);
  url.searchParams.set("room", crypto.randomUUID());
  location.assign(url);
});

const canvas = $<HTMLCanvasElement>("scene");
const joinForm = $<HTMLFormElement>("join");
const nameInput = $<HTMLInputElement>("name");
const swatches = $("swatches");
const hairs = $("hairs");
const hud = $("hud");
const roster = $("roster");
const hint = $("hint");
const status = $("status");
const stickEl = $("stick");
const fpsEl = $("fps");
const actionsEl = $("actions");
const voiceEl = $("voice");
const micBtn = $<HTMLButtonElement>("mic");
const soundBtn = $<HTMLButtonElement>("sound");
const enterBtn = $<HTMLButtonElement>("enter");
const roomEl = $("room");
const placePill = $("placePill");
const roomSites = $("roomSites");
const toastEl = $("toast");
const downBtn = $<HTMLButtonElement>("down");
const useBtn = $<HTMLButtonElement>("use");
const partyOutBtn = $<HTMLButtonElement>("partyOut");
const jumpBtn = $<HTMLButtonElement>("jump");
const balanceEl = $("balance");
const balanceDot = $("balanceDot");
const balanceTime = $("balanceTime");
const splashEl = $("splash");
const rideEl = $("ride");
const roomId = new URLSearchParams(location.search).get("room") ?? "main";

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing may refuse storage; the lobby works without remembering the name.
  }
}

let hue = Number(stored("lobby.hue")) || HUES[Math.floor(Math.random() * HUES.length)];
nameInput.value = stored("lobby.name") ?? "";
for (const h of HUES) {
  const b = document.createElement("button");
  b.type = "button";
  b.style.background = `hsl(${h} 70% 55%)`;
  b.setAttribute("aria-label", `Colour ${h}`);
  b.setAttribute("aria-pressed", String(h === hue));
  b.addEventListener("click", () => {
    hue = h;
    for (const o of swatches.children) o.setAttribute("aria-pressed", String(o === b));
    preview.show(hue, hair);
  });
  swatches.append(b);
}
if (!HUES.includes(hue)) hue = HUES[0];
// A first visit gets a random style with hair; the bare dome ("None") is there to pick, never handed out.
let hair = hairStyle(Number(stored("lobby.hair") ?? NaN), Math.floor(Math.random() * (HAIR_STYLES.length - 1)));
HAIR_STYLES.forEach((style, i) => {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = style;
  b.setAttribute("aria-pressed", String(i === hair));
  b.addEventListener("click", () => {
    hair = i;
    for (const o of hairs.children) o.setAttribute("aria-pressed", String(o === b));
    preview.show(hue, hair);
  });
  hairs.append(b);
});

let roomView: RoomView | null = null;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
const preview = new Preview(renderer, $<HTMLCanvasElement>("preview"));
preview.show(hue, hair);
const { scene, camera, updateGate, animateRoof, animateWindows } = buildScene();
const partyRoom = new PartyRoom(scene);
const trip = new Trip(scene);
const ride = new SlideRide();
// A portrait phone sees less sideways, so sit further back to keep neighbouring photos in view.
let camDist = 8;
function resize(): void {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  // Keep the whole group of photos in view on a narrow portrait phone.
  camera.fov = camera.aspect < 0.8 ? 70 : 60;
  camDist = camera.aspect < 0.8 ? 11 : 8;
  camera.updateProjectionMatrix();
  roomView?.resize(camera.aspect);
  ride.resize(camera.aspect);
}
addEventListener("resize", resize);
resize();

const coarse = matchMedia("(pointer: coarse)").matches;
if (coarse) {
  hud.classList.add("coarse");
  roomEl.classList.add("coarse");
}
$("roomHint").textContent = coarse ? "Drag to look around - tap a site name to turn to it" : "Drag, arrows or WASD to look around - click a site name to turn to it - Q, U or Backspace to exit";
function leaveRoom(): void {
  if (!roomView?.active) return;
  roomView.leave();
  net?.send({ t: "room", id: null });
  roomEl.hidden = true;
  hud.hidden = false;
  stickEl.hidden = !coarse;
  input.takeYaw(0); // drop any lobby camera turn dragged while inside
}
function enterRoom(city: CityFrame): void {
  if (!roomView || roomView.active || !joined || arena.active || mine?.roof) return;
  // Voices inside a city room carry only to the others in that room.
  net?.send({ t: "room", id: city.id });
  roomView.enter(city, () => {
    $("roomCredit").textContent = roomView!.status === "failed" ? "Could not load this room - press Exit" : `${city.room.kind === "sphere" ? "360 photo" : "Photo"}: ${city.room.credit}`;
  });
  $("roomTitle").textContent = city.name;
  $("roomCredit").textContent = "Loading...";
  roomSites.replaceChildren();
  city.sites.forEach((site, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = site.name;
    b.addEventListener("click", () => {
      roomView?.faceSite(i);
      b.blur();
    });
    roomSites.append(b);
  });
  roomEl.hidden = false;
  hud.hidden = true;
  stickEl.hidden = true;
  enterBtn.hidden = true;
}
let doorCity: CityFrame | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(text: string): void {
  toastEl.textContent = text;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 2800);
}
let roofCount = 0;
function updateRoofHud(up: number): void {
  roofCount = up;
  if (mine?.roof) placePill.textContent = `Rooftop party - ${up} ${up === 1 ? "player" : "players"} up here`;
}
function rideDown(): void {
  if (mine?.roof) net?.send({ t: "down" });
}
downBtn.addEventListener("click", rideDown);
addEventListener("keydown", (e) => {
  if (mine?.roof && !e.repeat && !(e.target instanceof HTMLInputElement) && ["KeyQ", "Backspace", "KeyU", "Escape"].includes(e.code)) rideDown();
});
/**
 * Jumping at a city window: the robot leaps onto the sill and out, then the camera rides the water slide down
 * into the city, which opens its room. The player's lobby spot does not change, so leaving the room puts them
 * back in front of the window.
 */
const DIVE_S = 0.7;
let dive: { city: CityFrame; t: number; x: number; z: number } | null = null;
function startDive(city: CityFrame): void {
  if (!inLobby() || mine!.roof || mine!.party) return;
  dive = { city, t: 0, x: mine!.x, z: mine!.z };
  lastJump = performance.now();
  mine!.avatar.jump();
  net?.send({ t: "jump" });
  sfx.jump();
  enterBtn.hidden = true;
  setLobbyUi(false);
}
function updateDive(dt: number): void {
  if (!dive || !mine) return;
  dive.t += dt;
  const k = Math.min(1, dive.t / DIVE_S);
  const g = mine.avatar.group;
  const toZ = -ROOM.halfD - 0.6;
  g.position.set(dive.x + (dive.city.x - dive.x) * k, FRAME.sill * k + Math.sin(Math.PI * k) * 1.4, dive.z + (toZ - dive.z) * k);
  g.rotation.y = Math.PI; // facing the wall
  if (k < 1) return;
  const city = dive.city;
  dive = null;
  hud.hidden = true;
  stickEl.hidden = true;
  rideEl.textContent = `Sliding into ${city.name}...`;
  rideEl.hidden = false;
  sfx.slide();
  ride.start(city, () => {
    rideEl.hidden = true;
    splashEl.classList.remove("show");
    void splashEl.offsetWidth; // restart the fade
    splashEl.classList.add("show");
    sfx.splash();
    hud.hidden = false;
    setLobbyUi(true);
    stickEl.hidden = !coarse;
    enterRoom(city);
  });
}
/** The window the player stands at right now, read fresh so a key pressed before the next frame still counts. */
const windowHere = () => (mine && !mine.roof && !mine.party ? doorAt(mine.x, mine.z) : null);
enterBtn.addEventListener("click", () => {
  const city = windowHere();
  if (city) startDive(city);
  enterBtn.blur();
});
$("exit").addEventListener("click", leaveRoom);
addEventListener("keydown", (e) => {
  const city = windowHere();
  if (e.code === "Enter" && !e.repeat && !(e.target instanceof HTMLInputElement) && city && joined) startDive(city);
});
const lobbyHint = coarse ? "Left stick to walk - drag to look - Wave, Jump and Dance buttons - jump at a city window to slide in" : "WASD or arrows to walk - drag or Q / E to look - F to wave, G to dance - Space to jump, or jump at a city window to slide in";
const lobbyGoals = " - Flags Arena: east gate - west wall: rooftop elevator and Party Room";
hint.textContent = lobbyHint + lobbyGoals;
// Mirror the server's cooldowns so the local robot only waves or jumps when everyone else will see it.
const WAVE_COOLDOWN_MS = 1500;
const JUMP_COOLDOWN_MS = 900;
// About when the jump animation touches down.
const LAND_MS = 600;
let lastWave = -Infinity;
let lastJump = -Infinity;
const inLobby = () => mine !== null && !arena.active && !roomView?.active && !dive && !ride.active;
const wave = () => {
  const now = performance.now();
  if (!inLobby() || now - lastWave < WAVE_COOLDOWN_MS) return;
  lastWave = now;
  mine!.avatar.wave();
  sfx.waveAt({ x: mine!.x, z: mine!.z });
  net?.send({ t: "wave" });
};
const jump = () => {
  const now = performance.now();
  // On a swing Space pumps it higher, at the ping pong table it swings the paddle, and on the bull it leaps off.
  if (inLobby() && mine!.act) {
    if (mine!.act === "bull") partySend("off");
    else if (mine!.act !== "draw") partySend("hit");
    return;
  }
  if (!inLobby() || now - lastJump < JUMP_COOLDOWN_MS) return;
  const city = windowHere();
  if (city) return startDive(city);
  lastJump = now;
  mine!.avatar.jump();
  sfx.jumpAt({ x: mine!.x, z: mine!.z });
  const spot = { x: mine!.x, z: mine!.z };
  setTimeout(() => sfx.landAt(spot), LAND_MS);
  net?.send({ t: "jump" });
};
let lastDance = -Infinity;
let lastMove = -1;
/** A random move, never the same one twice in a row, shown everywhere the player is: lobby, room or arena. */
const dance = () => {
  const now = performance.now();
  if (!mine || now - lastDance < DANCE_COOLDOWN_MS || (arena.active && !arena.canDance())) return;
  lastDance = now;
  let move = Math.floor(Math.random() * (DANCE_MOVES.length - 1));
  if (move >= lastMove && lastMove >= 0) move++;
  lastMove = move;
  if (arena.active) arena.dance(move);
  else if (roomView?.active) toast(`You danced: ${DANCE_MOVES[move]}! Your robot dances at the photo for everyone in the lobby`);
  else mine.avatar.dance(move);
  net?.send({ t: "dance", move });
};
const input = new Input(canvas, stickEl, $("knob"), wave, jump, dance);
for (const [id, act] of [["wave", wave], ["jump", jump], ["dance", dance], ["roomDance", dance]] as const) {
  const btn = $<HTMLButtonElement>(id);
  btn.addEventListener("click", () => {
    act();
    // A focused button would also take the next Space press as a click.
    btn.blur();
  });
}
const chat = new Chat((text) => net?.send({ t: "chat", text }), coarse, () => joined);
roomView = new RoomView(canvas, leaveRoom);
roomView.resize(camera.aspect);
loadAvatarModel().catch(() => {}); // Warm-up only; joining reports and retries a failure.

const voice = new Voice({
  sendMic: (on) => net?.send({ t: "mic", on }),
  sendFrame: (d) => net?.sendBinary(d),
  // Inside a city room everyone there sounds close; otherwise voices come from the speaker's robot.
  where: (id) => {
    if (roomView?.active) return mine ? { x: mine.x, z: mine.z } : { x: 0, z: 0 };
    const r = remotes.get(id);
    return r ? { x: r.tx, z: r.tz } : null;
  },
  onTalking: (me) => {
    micBtn.classList.toggle("talking", me);
    mine?.avatar.talk(me);
  },
});
function showMic(): void {
  micBtn.setAttribute("aria-pressed", String(voice.on));
  micBtn.firstChild!.textContent = voice.on ? "Mic on" : "Mic off";
}
async function toggleMic(): Promise<void> {
  if (!joined) return;
  const problem = await voice.toggle();
  showMic();
  if (problem) toast(problem);
}
if (!voiceSupported()) {
  micBtn.disabled = true;
  micBtn.title = "Voice chat needs a newer browser";
}
micBtn.addEventListener("click", () => {
  void toggleMic();
  micBtn.blur();
});
soundBtn.addEventListener("click", () => {
  const on = soundBtn.getAttribute("aria-pressed") !== "true";
  soundBtn.setAttribute("aria-pressed", String(on));
  soundBtn.textContent = on ? "Sound on" : "Sound off";
  setMuted(!on);
  soundBtn.blur();
});
addEventListener("keydown", (e) => {
  if (e.code === "KeyM" && !e.repeat && !(e.target instanceof HTMLInputElement) && !micBtn.disabled) void toggleMic();
});
setInterval(() => {
  for (const row of roster.querySelectorAll<HTMLElement>("[data-player]")) row.classList.toggle("talking", voice.isTalking(Number(row.dataset.player)));
}, 150);

interface Remote {
  stepT: number;
  party: boolean;
  act: Act;
  buzz: number;
  lean: number;
  avatar: Avatar;
  name: string;
  hue: number;
  hair: number;
  tx: number;
  tz: number;
  try: number;
  moving: boolean;
  wave: number;
  jump: number;
  dance: number;
  roof: boolean;
}
const arena = new ArenaClient({
  send: (m) => net?.send(m),
  leave: () => net?.send({ t: "leave" }),
  camera,
  canvas,
  input,
  coarse,
  dance,
});
function setLobbyUi(visible: boolean): void {
  roster.hidden = !visible;
  hint.hidden = !visible;
  actionsEl.hidden = !visible;
  voiceEl.hidden = !visible;
}
const remotes = new Map<number, Remote>();
let myId = -1;
let joined = false;
let mine: { avatar: Avatar; x: number; z: number; ry: number; roof: boolean; party: boolean; act: Act; buzz: number } | null = null;
let camYaw = 0;
let mineStepT = 0;
let rosterKey = "";
let net: Net | null = null;

function ensureMine(p: PlayerState): void {
  if (mine) {
    scene.remove(mine.avatar.group);
    mine.avatar.dispose();
  }
  const avatar = makeAvatar(p.name, p.hue, true, p.hair);
  scene.add(avatar.group);
  mine = { avatar, x: p.x, z: p.z, ry: p.ry, roof: p.roof, party: !!p.party, act: p.act ?? "", buzz: p.buzz ?? 0 };
  camYaw = p.party ? Math.PI / 2 : 0;
  snapCam = true;
  if (p.party) setPartyUi(true);
}

function applyPlayers(players: PlayerState[]): void {
  const seen = new Set<number>();
  for (const p of players) {
    if (p.id === myId) {
      if (!mine) ensureMine(p);
      else if (!!p.party !== mine.party) {
        // The server moved this player through the party door: follow it into (or out of) the other hall.
        mine.party = !!p.party;
        mine.act = p.act ?? "";
        mine.x = p.x;
        mine.z = p.z;
        mine.ry = p.ry;
        // Into the hall the view looks west across it; back in the lobby it looks at the photo wall as usual.
        camYaw = mine.party ? Math.PI / 2 : 0;
        snapCam = true;
        setPartyUi(mine.party);
      } else if ((p.act ?? "") !== mine.act) {
        // Sat down, got off or was thrown: the server holds the position while seated and places the player after.
        const wasSwing = mine.act === "swing1" || mine.act === "swing2";
        mine.act = p.act ?? "";
        mine.x = p.x;
        mine.z = p.z;
        if (!mine.act) {
          mine.ry = p.ry;
          // Off the swing, turn the view square again, looking north at the swing just left.
          if (wasSwing) camYaw = 0;
        }
        // Watch the swing's arc from the side, a little to the south so the near A-frame is out of the way;
        // ride the bull and play ping pong from just behind yourself.
        else if (mine.act === "swing1" || mine.act === "swing2") camYaw = Math.PI / 2 - 0.6;
        else if (mine.act !== "draw") camYaw = p.ry + Math.PI;
        offSent = false;
        balance = { lean: 0, vel: 0 };
        fellSent = false;
        showDrawPad(mine.act === "draw");
      } else if (p.roof !== mine.roof) {
        // The server moved this player between lobby and rooftop: follow its position and level.
        mine.roof = p.roof;
        mine.x = p.x;
        mine.z = p.z;
        mine.ry = p.ry;
        setRoofUi(p.roof);
      } else if (Math.hypot(p.x - mine.x, p.z - mine.z) > 3) {
        // The server refused part of a move (too fast or out of bounds); follow its position.
        mine.x = p.x;
        mine.z = p.z;
      }
      if (mine && (p.buzz ?? 0) !== mine.buzz) onBuzz(mine.buzz, p.buzz ?? 0);
      continue;
    }
    seen.add(p.id);
    let r = remotes.get(p.id);
    if (r && (r.name !== p.name || r.hue !== p.hue || r.hair !== p.hair)) {
      scene.remove(r.avatar.group);
      r.avatar.dispose();
      remotes.delete(p.id);
      r = undefined;
    }
    if (!r) {
      const avatar = makeAvatar(p.name, p.hue, false, p.hair);
      avatar.group.position.set(p.x, 0, p.z);
      avatar.group.rotation.y = p.ry;
      scene.add(avatar.group);
      r = { avatar, name: p.name, hue: p.hue, hair: p.hair, tx: p.x, tz: p.z, try: p.ry, stepT: 0, moving: false, wave: p.wave, jump: p.jump, dance: p.dance, roof: p.roof, party: !!p.party, act: p.act ?? "", buzz: p.buzz ?? 0, lean: p.lean ?? 0 };
      remotes.set(p.id, r);
    }
    r.tx = p.x;
    r.tz = p.z;
    r.try = p.ry;
    if (!!p.party !== r.party) {
      // Through the party door: appear at the new spot rather than gliding across the world.
      avatarSnap(r, p);
    }
    const wasRoof = r.roof;
    r.roof = p.roof;
    r.party = !!p.party;
    r.act = p.act ?? "";
    r.buzz = p.buzz ?? 0;
    r.lean = p.lean ?? 0;
    // Sounds play in the listener's own floor's metres, so only those on the same floor are heard.
    const sameLevel = !mine || (p.roof === mine.roof && r.party === mine.party);
    if (p.roof !== wasRoof && !mine?.roof && !mine?.party && joined) sfx.dingAt({ x: ELEVATOR.x, z: ELEVATOR.z });
    if (p.wave !== r.wave) {
      r.wave = p.wave;
      r.avatar.wave();
      if (sameLevel) sfx.waveAt({ x: p.x, z: p.z });
    }
    if (p.jump !== r.jump) {
      r.jump = p.jump;
      r.avatar.jump();
      if (sameLevel) {
        sfx.jumpAt({ x: p.x, z: p.z });
        const spot = { x: p.x, z: p.z };
        setTimeout(() => sfx.landAt(spot), LAND_MS);
      }
    }
    if (p.dance !== r.dance) {
      r.dance = p.dance;
      r.avatar.dance(p.danceMove);
    }
  }
  for (const [id, r] of remotes) {
    if (!seen.has(id)) {
      scene.remove(r.avatar.group);
      r.avatar.dispose();
      remotes.delete(id);
      voice.forget(id);
    }
  }
  partyRoom.occupied = new Set(players.filter((p) => p.party && p.act).map((p) => p.act as Act));
  partyRoom.pongNames = [players.find((p) => p.party && p.act === "pongA")?.name ?? "", players.find((p) => p.party && p.act === "pongB")?.name ?? ""];
  partyCount = players.filter((p) => p.party).length;
  if (mine?.party) showPartyStatus();
  const key = players.map((p) => `${p.id}:${p.name}:${p.hue}`).join("|");
  if (key !== rosterKey) {
    rosterKey = key;
    renderRoster(players);
  }
}

let snapCam = false;
let offSent = false;
/** Riding the bull: this screen runs the rider's balance and tells the server when they fall. */
let balance: Balance = { lean: 0, vel: 0 };
let fellSent = false;
let leanSentAt = 0;
let partyCount = 0;
let partyRide = -1;
let partyWin = -1;
let drawShown = -1;
let bestShown = 0;
function partySend(what: "use" | "off" | "hit" | "leave" | "fell" | "sync" | "clear" | "word" | "lean" | "ink", extra: Record<string, unknown> = {}): void {
  if (mine?.party) net?.send({ t: "party", do: what, ...extra });
}
function avatarSnap(r: Remote, p: PlayerState): void {
  const o = p.party ? PARTY_ORIGIN : { x: 0, z: 0 };
  r.avatar.group.position.set(o.x + p.x, 0, o.z + p.z);
}
const THING_LABEL: Record<Thing, string> = {
  swing1: "Ride the swing",
  swing2: "Ride the swing",
  bull: "Ride the bull",
  pongA: "Play ping pong",
  pongB: "Play ping pong",
  draw: "Draw it",
  drink: "Have a drink",
  cookie: "Eat a magic cookie",
};
const SWING_HINT = coarse ? "Tap Pump again and again to swing higher" : "Press Space again and again to pump the swing higher - Enter gets off";
const ACT_HINT: Record<Exclude<Act, "">, string> = {
  swing1: SWING_HINT,
  swing2: SWING_HINT,
  bull: coarse ? "Stay on! Push the stick left and right to keep your balance" : "Stay on! Lean with A and D or the arrow keys to keep your balance",
  pongA: "Hit the ball when it comes to your end",
  pongB: "Hit the ball when it comes to your end",
  draw: "Draw your word - the others guess it in the chat",
};
let useLabel = "";
function showUse(): void {
  const thing = mine?.party && !mine.act ? thingAt(mine.x, mine.z) : null;
  const label = mine?.party && mine.act ? "Get off" : thing ? THING_LABEL[thing] : "";
  if (label === useLabel) return;
  useLabel = label;
  useBtn.hidden = !label;
  useBtn.textContent = coarse ? label : `${label} (Enter)`;
  const act = mine?.act;
  const jumpLabel = act === "bull" ? "Leap off" : act === "pongA" || act === "pongB" ? "Hit" : act === "swing1" || act === "swing2" ? "Pump" : "Jump";
  jumpBtn.firstChild!.textContent = jumpLabel;
  if (mine?.party) hint.textContent = act ? ACT_HINT[act] : partyHintNow();
}
const partyHint = coarse
  ? "Party room! Walk up to things to use them"
  : "Party room! Walk up to the swing, bull, draw-it table, ping pong table or bar and press Enter - G dances";
/** While someone else draws, the hint tells everyone else what to do. */
function partyHintNow(): string {
  const d = partyRoom.state?.draw;
  return d?.by && mine?.act !== "draw" ? `${d.by} is drawing at the draw-it table - guess the word in the chat: ${d.blanks}` : partyHint;
}
let hintDraw = "";
function useThing(): void {
  if (!mine?.party) return;
  if (mine.act) partySend("off");
  else if (thingAt(mine.x, mine.z)) partySend("use");
}
useBtn.addEventListener("click", () => {
  useThing();
  useBtn.blur();
});
partyOutBtn.addEventListener("click", () => {
  partySend("leave");
  partyOutBtn.blur();
});

// Draw it: the one drawing gets a pad over the screen; each stroke goes out in short pieces as it is drawn.
const drawPad = $("drawPad");
const drawWordEl = $("drawWord");
const padCanvas = $<HTMLCanvasElement>("drawCanvas");
const padCtx = padCanvas.getContext("2d")!;
let padRound = -1;
let inkColor = 0;
let stroke: number[] | null = null;
let strokeAt = 0;
let strokePointer: number | null = null;
let strokeSent = false;
function clearPad(): void {
  padCtx.fillStyle = "#ffffff";
  padCtx.fillRect(0, 0, padCanvas.width, padCanvas.height);
}
function showDrawPad(on: boolean): void {
  drawPad.hidden = !on;
  hud.classList.toggle("drawing", on);
  if (!on) {
    stroke = null;
    drawWordEl.textContent = "";
    return;
  }
  clearPad();
}
INK_COLORS.forEach((col, i) => {
  const b = document.createElement("button");
  b.type = "button";
  b.style.background = col;
  b.setAttribute("aria-label", i === INK_COLORS.length - 1 ? "Eraser" : `Colour ${i + 1}`);
  if (i === INK_COLORS.length - 1) b.textContent = "Eraser";
  b.setAttribute("aria-pressed", String(i === inkColor));
  b.addEventListener("click", () => {
    inkColor = i;
    for (const o of $("drawColors").children) o.setAttribute("aria-pressed", String(o === b));
    b.blur();
  });
  $("drawColors").append(b);
});
function padPoint(e: PointerEvent): [number, number] {
  const r = padCanvas.getBoundingClientRect();
  const k = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * INK_SCALE);
  return [k((e.clientX - r.left) / r.width), k((e.clientY - r.top) / r.height)];
}
/** Sends the stroke so far and keeps its last point to start the next piece, so the pieces join up. */
function flushStroke(): void {
  if (!stroke || stroke.length < 3) return;
  partySend("ink", { s: stroke });
  stroke = [inkColor, stroke[stroke.length - 2], stroke[stroke.length - 1]];
  strokeAt = performance.now();
  strokeSent = true;
}
padCanvas.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  strokePointer = e.pointerId;
  padCanvas.setPointerCapture(e.pointerId);
  stroke = [inkColor, ...padPoint(e)];
  strokeAt = performance.now();
  strokeSent = false;
  drawInk(padCtx, stroke, padCanvas.width, padCanvas.height);
});
padCanvas.addEventListener("pointermove", (e) => {
  if (e.pointerId !== strokePointer || !stroke) return;
  const [x, y] = padPoint(e);
  const lx = stroke[stroke.length - 2];
  const ly = stroke[stroke.length - 1];
  if (Math.hypot(x - lx, y - ly) < 4) return;
  drawInk(padCtx, [inkColor, lx, ly, x, y], padCanvas.width, padCanvas.height);
  stroke.push(x, y);
  if ((stroke.length - 1) / 2 >= INK_PIECE_POINTS || performance.now() - strokeAt > 80) flushStroke();
});
const endStroke = (e: PointerEvent) => {
  if (e.pointerId !== strokePointer) return;
  strokePointer = null;
  // A tap with no movement still leaves a dot; a piece that only repeats the last sent point adds nothing.
  if (stroke && (stroke.length > 3 || !strokeSent)) partySend("ink", { s: stroke });
  stroke = null;
};
padCanvas.addEventListener("pointerup", endStroke);
padCanvas.addEventListener("pointercancel", endStroke);
for (const [id, what] of [["drawClear", "clear"], ["drawNew", "word"], ["drawDone", "off"]] as const) {
  const b = $<HTMLButtonElement>(id);
  b.addEventListener("click", () => {
    partySend(what);
    b.blur();
  });
}
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLInputElement || e.repeat || !mine?.party) return;
  if (e.code === "Enter") useThing();
  else if (mine.act && ["Escape", "Backspace", "KeyU"].includes(e.code)) partySend("off");
});
function showPartyStatus(): void {
  const best = partyRoom.state && partyRoom.state.best > 0 ? ` - bull record ${partyRoom.state.bestBy} ${(partyRoom.state.best / 1000).toFixed(1)} s` : "";
  placePill.textContent = `Party room - ${partyCount} ${partyCount === 1 ? "player" : "players"} here${best}`;
}
function setPartyUi(inside: boolean): void {
  partyOutBtn.hidden = !inside;
  hud.classList.toggle("party", inside);
  useLabel = "?";
  showUse();
  if (inside) {
    enterBtn.hidden = true;
    doorCity = null;
    hint.textContent = partyHint;
    toast("Welcome to the party room!");
    showPartyStatus();
    // The board's drawing so far, in case someone is already drawing.
    partySend("sync");
  } else {
    hint.textContent = lobbyHint + lobbyGoals;
  }
  placePill.hidden = !inside;
}
function onBuzz(before: number, after: number): void {
  if (!mine) return;
  mine.buzz = after;
  const added = after & ~before;
  if (added & BUZZ_COOKIE) toast("Uh oh... here come the bunnies and dodos");
  else if (added & BUZZ_DRINK) toast("Whoa, the room is spinning");
  else if (before && !after) toast("Feeling normal again");
  if (added) sfx.banana();
}
function onParty(s: PartySummary | undefined): void {
  if (!s) return;
  partyRoom.onSummary(s);
  const first = partyRide < 0;
  if (s.ride.n !== partyRide) {
    if (!first && mine?.party) {
      const secs = (s.ride.ms / 1000).toFixed(1);
      if (s.ride.by === myId) {
        sfx.slip();
        toast(s.best === s.ride.ms ? `Bucked off after ${secs} s - a new record!` : `Bucked off after ${secs} s!`);
      } else toast(`${s.ride.name} lasted ${secs} s on the bull`);
    }
    partyRide = s.ride.n;
  }
  if (s.pong.win.n !== partyWin) {
    if (partyWin >= 0 && mine?.party) {
      sfx.ding();
      toast(`${s.pong.win.name} wins the ping pong game!`);
    }
    partyWin = s.pong.win.n;
  }
  const drawKey = `${s.draw.by}:${s.draw.blanks}`;
  if (drawKey !== hintDraw) {
    hintDraw = drawKey;
    if (mine?.party && !mine.act) hint.textContent = partyHintNow();
  }
  if (s.draw.last.n !== drawShown) {
    if (drawShown >= 0 && mine?.party) {
      const l = s.draw.last;
      if (l.guessedBy) sfx.ding();
      toast(l.guessedBy ? `${l.guessedBy} guessed ${l.by}'s drawing: ${l.word}!` : `${l.by}'s word was: ${l.word}`);
    }
    drawShown = s.draw.last.n;
  }
  if (s.best !== bestShown) {
    bestShown = s.best;
    if (mine?.party) showPartyStatus();
  }
}

function setRoofUi(up: boolean): void {
  downBtn.hidden = !up;
  placePill.hidden = !up;
  if (up) {
    enterBtn.hidden = true;
    doorCity = null;
    hint.textContent = coarse ? "Rooftop party! Walk around, wave and dance - Ride down to leave" : "Rooftop party! Walk, wave with F, dance with G - Q or Ride down to leave";
    toast("Welcome to the rooftop party!");
    updateRoofHud(roofCount);
  } else {
    hint.textContent = lobbyHint + lobbyGoals;
  }
}

function renderRoster(players: PlayerState[]): void {
  roster.replaceChildren();
  const title = document.createElement("b");
  title.textContent = `In the lobby (${players.length})`;
  roster.append(title);
  for (const p of players) {
    const row = document.createElement("span");
    const dot = document.createElement("i");
    dot.style.background = `hsl(${p.hue} 70% 55%)`;
    const label = document.createElement("em");
    label.style.fontStyle = "normal";
    label.textContent = p.id === myId ? `${p.name} (you)` : p.name;
    row.append(dot, label);
    row.dataset.player = String(p.id);
    roster.append(row);
  }
}

function setStatus(state: "connected" | "reconnecting" | "full" | "replaced" | "arena-full"): void {
  status.hidden = state === "connected";
  status.textContent =
    state === "full" ? "The lobby is full - try again soon" : state === "arena-full" ? "The arena is full (8 v 8) - try again soon" : state === "replaced" ? "This game opened in another tab - close that tab or reload here" : "Reconnecting...";
}

joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) return;
  store("lobby.name", name);
  store("lobby.hue", String(hue));
  store("lobby.hair", String(hair));
  // Leaving focus on the hidden name field would make the keyboard handler ignore WASD.
  nameInput.blur();
  const submit = joinForm.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = "Loading...";
  try {
    await loadAvatarModel();
  } catch {
    submit.disabled = false;
    submit.textContent = "Could not load the robot - try again";
    return;
  }
  submit.disabled = false;
  submit.textContent = label;
  joinForm.hidden = true;
  preview.dispose();
  hud.hidden = false;
  stickEl.hidden = !coarse;
  actionsEl.hidden = false;
  voiceEl.hidden = false;
  chat.show(true);
  joined = true;
  net = new Net(
    { name, hue, hair },
    {
      onWelcome(id, players, lines) {
        // A reconnect puts a player back at the lobby gate; the server already took them out of the match.
        if (arena.active) {
          arena.exit();
          setLobbyUi(true);
        }
        const resumed = id === myId && mine !== null;
        myId = id;
        for (const [rid, r] of remotes) {
          scene.remove(r.avatar.group);
          r.avatar.dispose();
          remotes.delete(rid);
        }
        const me = players.find((p) => p.id === id);
        // A resumed connection keeps the avatar and camera as they are; only a new player starts afresh.
        if (me && !resumed) ensureMine(me);
        applyPlayers(players);
        chat.reset(lines, id);
        if (voice.on) net?.send({ t: "mic", on: true });
        if (roomView?.city) net?.send({ t: "room", id: roomView.city.id });
      },
      onState(players, summary, party) {
        applyPlayers(players);
        updateGate(summary);
        updateRoofHud(players.filter((p) => p.roof).length);
        onParty(party);
      },
      onVoice: (d) => voice.receive(d),
      onChat(line) {
        chat.add(line, myId);
        // The line also floats over the speaker's robot for everyone who can see it.
        const avatar = line.id === myId ? mine?.avatar : remotes.get(line.id)?.avatar;
        avatar?.say(line.text);
      },
      onInk(n, piece, all) {
        partyRoom.onInk(n, piece, all);
        // A new round or a wipe clears the drawer's own pad too.
        if (n !== padRound || (piece && piece.length === 0)) {
          padRound = n;
          clearPad();
        }
      },
      onWord(word) {
        drawWordEl.textContent = `Draw: ${word}`;
      },
      onEntered(team) {
        const me = mine;
        if (!me) return;
        arena.enter({ id: myId, name, hue, x: me.x, z: me.z }, team);
        setLobbyUi(false);
      },
      onLeft(x, z, full) {
        if (mine) {
          mine.x = x;
          mine.z = z;
        }
        if (full) {
          setStatus("arena-full");
          setTimeout(() => setStatus("connected"), 3000);
          return;
        }
        arena.exit();
        setLobbyUi(true);
      },
      onArena: (s) => arena.onSnapshot(s),
      onArenaEvent: (e) => arena.onEvent(e),
      onStatus: setStatus,
    },
    roomId,
  );
  net.start();
});

// Read-only handle for automated end-to-end checks.
(window as unknown as Record<string, unknown>).__lobbyDebug = {
  me: () => (mine ? { id: myId, x: mine.x, z: mine.z, dancing: mine.avatar.dancing() } : null),
  others: () => [...remotes].map(([id, r]) => ({ id, name: r.name, hair: r.hair, wave: r.wave, jump: r.jump, dance: r.dance, dancing: r.avatar.dancing(), saying: r.avatar.saying(), lift: r.avatar.lift(), x: r.avatar.group.position.x, z: r.avatar.group.position.z })),
  voice: () => ({ on: voice.on, played: voice.played }),
  chat: () => ({ open: chat.isOpen, saying: mine?.avatar.saying() ?? "" }),
  photos: () => ({ ...photoStatus }),
  fps: () => fps,
  arena: () => arena.debug(),
  roof: () => mine?.roof ?? false,
  ride: () => (dive ? { city: dive.city.id, stage: "leap", progress: dive.t / DIVE_S } : ride.active ? { city: ride.city!.id, stage: "slide", progress: ride.progress() } : null),
  party: () => ({
    balance: { ...balance },
    swing: partyRoom.state?.swing ?? [0, 0],
    draw: partyRoom.state?.draw ?? null,
    ink: partyRoom.inkPieces,
    pad: !drawPad.hidden,
    balanceShown: !balanceEl.hidden,
    word: drawWordEl.textContent,
    inside: mine?.party ?? false,
    yaw: camYaw,
    act: mine?.act ?? "",
    buzz: mine?.buzz ?? 0,
    thing: mine?.party && !mine.act ? thingAt(mine.x, mine.z) : null,
    critters: trip.count,
    ball: partyRoom.ballAt(),
    pong: partyRoom.state ? { a: partyRoom.state.pong.a, b: partyRoom.state.pong.b } : null,
    best: partyRoom.state?.best ?? 0,
    use: useBtn.hidden ? "" : useBtn.textContent,
    others: [...remotes.values()].map((r) => ({ name: r.name, party: r.party, act: r.act, buzz: r.buzz, lean: r.lean })),
  }),
  room: () => (roomView?.city ? { city: roomView.city.id, status: roomView.status, yaw: roomView.yaw, pitch: roomView.pitch, sites: roomView.sites() } : null),
};

const clock = new THREE.Clock();
let fps = 0;
let fpsFrames = 0;
let fpsAt = 0;
let sendAt = 0;
let lastSent = { x: NaN, z: NaN, ry: NaN };
const camTarget = new THREE.Vector3();

/** Puts a robot where it stands, or on its swing, bull or table end, with a dizzy sway and a dance on the floor. */
function placeAvatar(a: Avatar, p: { party: boolean; act: Act; buzz: number; roof: boolean; lean: number }, x: number, z: number, ry: number, moving: boolean, t: number, phase: number): void {
  const g = a.group;
  g.rotation.set(0, ry, 0);
  if (p.party && p.act) {
    const s = partyRoom.seatPose(p.act, p.lean);
    g.position.set(s.x, s.y, s.z);
    g.quaternion.copy(s.q);
    a.pose(s.sit ? "sit" : null);
  } else {
    const o = p.party ? PARTY_ORIGIN : { x: 0, z: 0 };
    g.position.set(o.x + x, p.roof ? ROOF_Y : 0, o.z + z);
    a.pose(p.party && !moving && onDanceFloor(x, z) ? "dance" : null);
  }
  g.rotation.z += swayFor(p.buzz, t, phase);
}

function frame(): void {
  // Capped so a backgrounded tab does not jump, but high enough that slow frames still walk at full speed.
  const dt = Math.min(0.25, clock.getDelta());
  const t = clock.elapsedTime;
  fpsFrames++;
  if (t - fpsAt >= 0.5) {
    fps = Math.round(fpsFrames / (t - fpsAt));
    fpsEl.textContent = `${fps} fps`;
    fpsFrames = 0;
    fpsAt = t;
  }

  // A magic cookie tints the whole view through shifting colours.
  const tripping = !!mine && (mine.buzz & BUZZ_COOKIE) !== 0 && !arena.active && !roomView?.active;
  const filter = tripping ? `hue-rotate(${Math.round((t * 40) % 360)}deg) saturate(1.6)` : "";
  if (canvas.style.filter !== filter) canvas.style.filter = filter;

  if (joined && mine && arena.active) {
    arena.update(dt, t);
    renderer.render(arena.scene, camera);
    requestAnimationFrame(frame);
    return;
  }

  if (ride.active) {
    ride.update(dt);
    // The ride can end inside update and open the room; draw whichever is showing now.
    if (roomView?.active) renderer.render(roomView.scene, roomView.camera);
    else renderer.render(ride.scene, ride.camera);
    requestAnimationFrame(frame);
    return;
  }

  if (roomView?.active) {
    roomView.update(dt);
    renderer.render(roomView.scene, roomView.camera);
    requestAnimationFrame(frame);
    return;
  }

  partyRoom.group.visible = !!mine?.party;
  if (mine?.party) partyRoom.update(dt, t);
  else partyRoom.updateDoor(t);

  if (joined && mine) {
    camYaw += input.takeYaw(dt);
    let m = dive ? { x: 0, y: 0 } : input.move();
    if (mine.act === "bull") {
      // On the bull left and right lean against its shaking; this screen keeps the balance and reports it.
      const rideNow = partyRoom.bullRide();
      if (rideNow && !fellSent) {
        balance = stepBalance(balance, m.x, rideNow.sec, rideNow.seed, dt);
        if (Math.abs(balance.lean) >= FALL_AT) {
          fellSent = true;
          partySend("fell");
        }
      }
      balanceEl.hidden = false;
      balanceDot.style.left = `${50 + Math.max(-1, Math.min(1, balance.lean)) * 50}%`;
      balanceTime.textContent = `${(rideNow?.sec ?? 0).toFixed(1)} s`;
      if (performance.now() - leanSentAt >= LEAN_EVERY_MS && !fellSent) {
        leanSentAt = performance.now();
        partySend("lean", { v: Math.round(balance.lean * 100) / 100 });
      }
      m = { x: 0, y: 0 };
    } else if (mine.act) {
      balanceEl.hidden = true;
      // Seated: pushing the stick or a walking key gets off once (the one drawing uses the pad instead).
      if (mine.act !== "draw" && Math.hypot(m.x, m.y) > 0.5 && !offSent) {
        offSent = true;
        partySend("off");
      }
      m = { x: 0, y: 0 };
    } else balanceEl.hidden = true;
    if (mine.buzz & BUZZ_DRINK) {
      // Dizzy: walking veers from side to side.
      const veer = Math.sin(t * 1.1) * 0.6;
      m = { x: m.x * Math.cos(veer) - m.y * Math.sin(veer), y: m.x * Math.sin(veer) + m.y * Math.cos(veer) };
    }
    const moving = Math.hypot(m.x, m.y) > 0.05;
    if (moving) {
      // Stick up walks away from the camera: forward is (-sin, -cos) and right is (cos, -sin) in x/z.
      const vx = -Math.sin(camYaw) * m.y + Math.cos(camYaw) * m.x;
      const vz = -Math.cos(camYaw) * m.y - Math.sin(camYaw) * m.x;
      const others = [...remotes.values()].filter((r) => r.party === mine!.party && r.roof === mine!.roof).map((r) => ({ x: r.tx, z: r.tz }));
      const nx = mine.x + vx * PLAYER_SPEED * dt;
      const nz = mine.z + vz * PLAYER_SPEED * dt;
      const p = mine.party ? resolvePartyMove(nx, nz, others) : resolveMove(nx, nz, others);
      mine.x = p.x;
      mine.z = p.z;
      mine.ry = Math.atan2(vx, vz);
    }
    const g = mine.avatar.group;
    const base = mine.roof ? ROOF_Y : 0;
    placeAvatar(mine.avatar, { ...mine, lean: balance.lean }, mine.x, mine.z, mine.ry, moving, t, 0);
    mine.avatar.update(dt, moving);
    setListener(mine.x, mine.z, camYaw);
    if (moving && (mineStepT += dt) > 0.4) {
      mineStepT = 0;
      sfx.step({ x: mine.x, z: mine.z });
    }
    updateDive(dt);
    if (!mine.roof && !mine.party) animateWindows(t);

    if (t - sendAt > 0.066 && (mine.x !== lastSent.x || mine.z !== lastSent.z || mine.ry !== lastSent.ry)) {
      sendAt = t;
      lastSent = { x: mine.x, z: mine.z, ry: mine.ry };
      net?.sendMove(mine.x, mine.z, mine.ry);
    }

    if (mine.roof) animateRoof(t);
    showUse();
    const door = mine.roof || mine.party || dive || ride.active ? null : doorAt(mine.x, mine.z);
    if (door !== doorCity) {
      doorCity = door;
      enterBtn.hidden = !door;
      // On a phone the Jump-in button takes the hint's corner while the player stands at a window.
      hud.classList.toggle("at-window", !!door);
      if (door) enterBtn.textContent = coarse ? `Jump into ${door.name}` : `Jump into ${door.name} (Space)`;
    }

    const swinging = mine.act === "swing1" || mine.act === "swing2";
    // On a swing the camera holds still on the whole arc; on the bull it follows the rider up on its back.
    if (swinging) camTarget.set(PARTY_ORIGIN.x + (mine.act === "swing1" ? SWING.seats[0] : SWING.seats[1]), 3.6, PARTY_ORIGIN.z + SWING.z);
    else camTarget.set(g.position.x, base + 1.2 + (dive ? g.position.y * 0.5 : 0) + (mine.act === "bull" ? g.position.y : 0), g.position.z);
    const dist = swinging ? camDist + 5 : camDist;
    const camAt = new THREE.Vector3(camTarget.x + Math.sin(camYaw) * dist, base + 5.2 + (dist - 8) * 0.4 + (mine.act === "bull" ? 1.5 : 0), camTarget.z + Math.cos(camYaw) * dist);
    if (snapCam) camera.position.copy(camAt);
    else camera.position.lerp(camAt, 1 - Math.exp(-dt * 6));
    snapCam = false;
    camera.lookAt(camTarget);
    // Dizzy: the view rolls and sways.
    if (mine.buzz & BUZZ_DRINK) camera.rotateZ(Math.sin(t * 1.3) * 0.13 + Math.sin(t * 3.1) * 0.04);
    const o = mine.party ? PARTY_ORIGIN : { x: 0, z: 0 };
    const half = mine.party ? PARTY : ROOM;
    trip.update(t, g.position, mine.buzz, { x0: o.x - half.halfW + 0.5, x1: o.x + half.halfW - 0.5, z0: o.z - half.halfD + 0.5, z1: o.z + half.halfD - 0.5 });
  } else {
    // Before joining, show the photo wall from the spawn side.
    camera.position.set(SPAWN.x, 5, ROOM.halfD + 2);
    camera.lookAt(0, 2.6, -ROOM.halfD);
  }

  for (const [id, r] of remotes) {
    const g = r.avatar.group;
    r.avatar.talk(voice.isTalking(id));
    const o = r.party ? PARTY_ORIGIN : { x: 0, z: 0 };
    const dx = o.x + r.tx - g.position.x;
    const dz = o.z + r.tz - g.position.z;
    const k = 1 - Math.exp(-dt * 12);
    r.moving = !r.act && Math.hypot(dx, dz) > 0.03;
    let da = r.try - g.rotation.y;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    placeAvatar(r.avatar, r, g.position.x - o.x + dx * k, g.position.z - o.z + dz * k, g.rotation.y + da * k, r.moving, t, id);
    if (!r.act) g.position.y = r.roof ? ROOF_Y : 0;
    // Only the people on your level are in view.
    g.visible = !mine || (r.roof === mine.roof && r.party === mine.party);
    r.avatar.update(dt, r.moving);
    if (r.moving && g.visible && (r.stepT += dt) > 0.4) {
      r.stepT = 0;
      sfx.step({ x: g.position.x - o.x, z: g.position.z - o.z });
    }
  }

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
frame();
