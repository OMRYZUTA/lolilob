// Intent source: the approved product behavior specification.
import { devices, expect, test, type Browser, type Page } from "@playwright/test";

interface ArenaDebug {
  active: boolean;
  team: string;
  phase?: string;
  me: { id: number; x: number; z: number; nets: number; bananas: number; st: number; jumps: number } | null;
  players: { id: number; team: string; dance: number; danceMove: number }[];
  dancing: Record<number, number>;
}
type Dbg = { me(): { x: number; z: number } | null; arena(): ArenaDebug };
const { defaultBrowserType: _unused, ...iphone } = devices["iPhone 14"];

const arena = (p: Page) => p.evaluate(() => (window as unknown as { __lobbyDebug: Dbg }).__lobbyDebug.arena());

async function joinAndEnter(page: Page, name: string): Promise<void> {
  await page.goto("/");
  await page.fill("#name", name);
  await page.click("#join button[type=submit]");
  await page.waitForFunction(() => (window as unknown as { __lobbyDebug: Dbg }).__lobbyDebug.me() !== null);
  // The gate stands in the east wall: line up with its row, then walk east into it. Holding the key until the
  // robot is in the row, polled often, keeps a slow or busy machine from walking past the 3.2 m opening.
  const z = async () => (await page.evaluate(() => (window as unknown as { __lobbyDebug: Dbg }).__lobbyDebug.me()!)).z;
  for (let i = 0; i < 6 && Math.abs(await z()) >= 0.7; i++) {
    const north = (await z()) > 0;
    await page.keyboard.down(north ? "KeyW" : "KeyS");
    try {
      await expect.poll(async () => (north ? (await z()) < 0.7 : (await z()) > -0.7), { timeout: 15_000, intervals: [30] }).toBe(true);
    } finally {
      await page.keyboard.up(north ? "KeyW" : "KeyS");
    }
  }
  await page.keyboard.down("KeyD");
  try {
    await expect.poll(async () => (await arena(page)).active, { timeout: 30_000 }).toBe(true);
  } finally {
    await page.keyboard.up("KeyD");
  }
}

async function twoPlayers(browser: Browser, phoneSecond = false) {
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = phoneSecond ? await browser.newContext({ ...iphone, viewport: { width: 844, height: 390 }, hasTouch: true }) : await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  await joinAndEnter(a, "Dana");
  await joinAndEnter(b, "Noa");
  return { a, b };
}

// Every test shares one server: close each player's window so a robot left standing (often right at the arena
// gate) does not block or crowd the next test.
test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

/** Holds a key until `done` holds for the player's arena state, checking often so a fast walk does not overshoot. */
async function walkArena(page: Page, key: string, done: (m: NonNullable<ArenaDebug["me"]>) => boolean): Promise<void> {
  await page.keyboard.down(key);
  try {
    const until = Date.now() + 15_000;
    while (!done((await arena(page)).me!)) {
      if (Date.now() > until) throw new Error(`walking with ${key} never arrived`);
      await page.waitForTimeout(30);
    }
  } finally {
    await page.keyboard.up(key);
  }
}

test("two players land on opposite teams, start empty-handed, fill up at a crate, then throw with K and J and jump with Space", async ({ browser }) => {
  const { a, b } = await twoPlayers(browser);
  const [sa, sb] = [await arena(a), await arena(b)];
  expect(new Set([sa.team, sb.team]).size).toBe(2);
  await expect(a.locator("#arena-hud .arena-score")).toContainText("Blue 0");
  await expect.poll(async () => (await arena(a)).phase, { timeout: 15_000 }).toBe("play");
  await expect(a.locator("#arena-ammo")).toContainText("Nets 0/1  |  Bananas 0/2  |  Grab a crate");
  // The Mac controls stay on screen.
  await expect(a.locator("#arena-keys")).toContainText("Net click or J Banana right-click or K Jump Space Dash Shift");
  await a.screenshot({ path: "test-results/arena-mac.png" });

  // Walk north, then along to the crate on this player's half, keeping clear of the pit in the middle row.
  const side = Math.sign((await arena(a)).me!.x);
  await walkArena(a, "KeyW", (m) => m.z < -7.6);
  await walkArena(a, side < 0 ? "KeyD" : "KeyA", (m) => Math.abs(m.x - side * 9) < 0.8);
  // A bot may have emptied this crate first; it refills within 15 s and the player standing on it gets it.
  // Bots also net or trip a player waiting there, which can carry the robot off the crate, and only a free robot
  // on it gets one. So each walk stops when the robot is caught, and the poll walks it back once it is free.
  const crate = { x: side * 9, z: -8 };
  await expect
    .poll(
      async () => {
        const me = (await arena(a)).me!;
        if (me.st === 0 && Math.hypot(me.x - crate.x, me.z - crate.z) > 0.9) {
          if (Math.abs(me.z - crate.z) > 0.6) await walkArena(a, me.z > crate.z ? "KeyW" : "KeyS", (m) => m.st !== 0 || Math.abs(m.z - crate.z) < 0.6);
          if (Math.abs(me.x - crate.x) > 0.6) await walkArena(a, me.x < crate.x ? "KeyD" : "KeyA", (m) => m.st !== 0 || Math.abs(m.x - crate.x) < 0.6);
        }
        return me.bananas;
      },
      { timeout: 40_000 },
    )
    .toBe(1);
  expect((await arena(a)).me?.nets).toBe(1);

  await a.keyboard.press("KeyK");
  await expect.poll(async () => (await arena(a)).me?.bananas).toBe(0);
  await a.keyboard.press("KeyJ");
  await expect.poll(async () => (await arena(a)).me?.nets).toBe(0);
  await a.keyboard.press("Space");
  await expect.poll(async () => (await arena(a)).me?.jumps).toBe(1);
  await b.screenshot({ path: "test-results/arena-mac-b.png" });
});

test("holding Q leaves the arena and the lobby shows the gate again", async ({ browser }) => {
  const { a } = await twoPlayers(browser);
  await a.keyboard.down("KeyQ");
  try {
    await expect.poll(async () => (await arena(a)).active, { timeout: 10_000 }).toBe(false);
  } finally {
    await a.keyboard.up("KeyQ");
  }
  await expect(a.locator("#roster")).toBeVisible();
});

test("a phone shows Net, Banana, Dash, Jump and Dance buttons, a tap on Jump hops, and both players see each other dance", async ({ browser }) => {
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 844, height: 390 }, hasTouch: true });
  const p = await ctx.newPage();
  const other = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await joinAndEnter(other, "Dana");
  await p.goto("/");
  await p.fill("#name", "Noa");
  await p.click("#join button[type=submit]");
  await p.waitForFunction(() => (window as unknown as { __lobbyDebug: Dbg }).__lobbyDebug.me() !== null);
  // The phone stick is drag-driven; a keyboard cannot reach it, so walk with the stick the way a thumb does.
  const stick = await p.locator("#stick").boundingBox();
  const cx = stick!.x + stick!.width / 2;
  const cy = stick!.y + stick!.height / 2;
  // Checked in a tight loop: a slower poll lets the 5 m/s walk overshoot the gate's row.
  const drag = async (dx: number, dy: number, done: () => Promise<boolean>) => {
    await p.evaluate(
      ({ cx, cy, dx, dy }) => {
        const el = document.getElementById("stick")!;
        const ev = (type: string, x: number, y: number) =>
          el.dispatchEvent(new PointerEvent(type, { pointerId: 7, clientX: x, clientY: y, bubbles: true, pointerType: "touch" }));
        ev("pointerdown", cx, cy);
        ev("pointermove", cx + dx, cy + dy);
      },
      { cx, cy, dx, dy },
    );
    try {
      const until = Date.now() + 30_000;
      while (!(await done())) {
        if (Date.now() > until) throw new Error("the stick walk never arrived");
        await p.waitForTimeout(30);
      }
    } finally {
      await p.evaluate(() => document.getElementById("stick")!.dispatchEvent(new PointerEvent("pointerup", { pointerId: 7, bubbles: true })));
    }
  };
  const z = async () => (await p.evaluate(() => (window as unknown as { __lobbyDebug: Dbg }).__lobbyDebug.me()!)).z;
  // Full stick most of the way north, then a light push (about 1 m/s) onto the gate's row, so a slow frame
  // cannot carry the walk past the gate posts.
  await drag(0, -46, async () => (await z()) < 2.5);
  for (let i = 0; i < 4 && Math.abs(await z()) > 0.8; i++) {
    const north = (await z()) > 0;
    await drag(0, north ? -10 : 10, async () => (north ? (await z()) < 0.6 : (await z()) > -0.6));
  }
  await drag(46, 0, async () => (await arena(p)).active);
  await expect(p.locator("#arena-net")).toBeVisible();
  await expect(p.locator("#arena-banana")).toBeVisible();
  await expect(p.locator("#arena-dash")).toBeVisible();
  await expect(p.locator("#arena-jump")).toBeVisible();
  await expect(p.locator("#arena-keys")).toBeHidden();
  await expect.poll(async () => (await arena(p)).phase, { timeout: 15_000 }).toBe("play");
  // Empty hands until a crate: both throw buttons are greyed out.
  await expect(p.locator("#arena-banana")).toHaveClass(/off/);
  await p.locator("#arena-jump").tap();
  await expect.poll(async () => (await arena(p)).me?.jumps).toBe(1);
  await p.screenshot({ path: "test-results/arena-phone.png" });

  // The phone's Dance button: the Mac sees the same move on the phone player's robot.
  // A netted or slipping robot cannot dance, so wait until each dancer is free.
  await expect.poll(async () => (await arena(p)).me?.st, { timeout: 10_000 }).toBe(0);
  const pid = (await arena(p)).me!.id;
  await p.locator("#arena-dance").tap();
  const move = (await arena(p)).dancing[pid];
  expect(move).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => (await arena(other)).dancing[pid], { timeout: 5000 }).toBe(move);
  await p.screenshot({ path: "test-results/arena-dance-phone.png" });
  // G on the Mac: the phone sees it.
  await expect.poll(async () => (await arena(other)).me?.st, { timeout: 10_000 }).toBe(0);
  const oid = (await arena(other)).me!.id;
  await other.keyboard.press("KeyG");
  await expect.poll(async () => (await arena(p)).players.find((q) => q.id === oid)?.dance, { timeout: 5000 }).toBe(1);
  await expect(other.locator("#arena-dance")).toBeVisible();
  await other.screenshot({ path: "test-results/arena-dance-mac.png" });
});
