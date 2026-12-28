// Intent source: the approved product behavior specification.
import { devices, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { writeFileSync, mkdirSync } from "node:fs";
import { HAIR_STYLES } from "../../shared/protocol.ts";

interface Debug {
  me(): { id: number; x: number; z: number; dancing: number } | null;
  others(): { id: number; name: string; hair: number; x: number; z: number; wave: number; jump: number; dance: number; dancing: number; lift: number }[];
  photos(): Record<string, string>;
  fps(): number;
}
declare global {
  interface Window {
    __lobbyDebug: Debug;
  }
}

const { defaultBrowserType: _unused, ...iphone } = devices["iPhone 14"];

async function join(page: Page, name: string, how: "click" | "enter" = "click", hair?: string, url = "/"): Promise<void> {
  await page.goto(url);
  await page.fill("#name", name);
  if (hair) await page.click(`#hairs button:text-is("${hair}")`);
  if (how === "enter") await page.press("#name", "Enter");
  else await page.click("#join button[type=submit]");
  await page.waitForFunction(() => window.__lobbyDebug.me() !== null);
}

const me = (page: Page) => page.evaluate(() => window.__lobbyDebug.me()!);
const others = (page: Page) => page.evaluate(() => window.__lobbyDebug.others());
const desktop = (browser: Browser) => browser.newContext({ viewport: { width: 1280, height: 720 } });
const phoneContext = (browser: Browser) => browser.newContext(iphone);

/**
 * Holds a key until the walk has really happened, so slow software frames cannot fail the check. It reads the
 * position in a tight loop: a slower poll lets a 5 m/s walk overshoot a window or the wall.
 */
async function walkUntil(page: Page, key: string, reached: (m: { x: number; z: number }) => boolean): Promise<void> {
  await page.keyboard.down(key);
  try {
    const until = Date.now() + 15_000;
    while (!reached(await me(page))) {
      if (Date.now() > until) throw new Error(`walking with ${key} never reached the target; stopped at ${JSON.stringify(await me(page))}`);
      await page.waitForTimeout(30);
    }
  } finally {
    await page.keyboard.up(key);
  }
}

test("the hair style picked on the join card is the one other players see", async ({ browser }) => {
  const mac = await desktop(browser);
  const phone = await phoneContext(browser);
  try {
    const a = await mac.newPage();
    const b = await phone.newPage();
    await join(a, "Dana", "click", "Mohawk");
    await join(b, "Noa", "click", "Long");
    await expect.poll(async () => HAIR_STYLES[(await others(b)).find((o) => o.name === "Dana")?.hair ?? -1]).toBe("Mohawk");
    await expect.poll(async () => HAIR_STYLES[(await others(a)).find((o) => o.name === "Noa")?.hair ?? -1]).toBe("Long");
    // The pick is remembered for the next visit.
    await a.goto("/");
    await expect(a.locator('#hairs button[aria-pressed="true"]')).toHaveText("Mohawk");
  } finally {
    await mac.close();
    await phone.close();
  }
});

test("players only meet through the same link-created lobby", async ({ browser }, testInfo) => {
  const [hostA, guestA, hostB] = await Promise.all([1, 2, 3].map(() => desktop(browser)));
  try {
    // Each host makes its own link in its own browser, so neither link can come from the other. The button
    // leaves the host on the new link's join card, so the host joins there without loading the page again.
    const hostLink = async (context: BrowserContext, name: string): Promise<{ page: Page; url: string }> => {
      const page = await context.newPage();
      await page.goto("/");
      await page.click("#makeLink");
      await expect(page).toHaveURL(/\?room=[a-f0-9-]+$/);
      await page.fill("#name", name);
      await page.click("#join button[type=submit]");
      await page.waitForFunction(() => window.__lobbyDebug.me() !== null);
      return { page, url: page.url() };
    };
    const a = await hostLink(hostA, "Ana");
    await a.page.screenshot({ path: testInfo.outputPath("lolilob-link.png") });
    const b = await hostLink(hostB, "Ben");
    expect(b.url).not.toBe(a.url);
    const invited = await guestA.newPage();
    await join(invited, "Ari", "click", undefined, a.url);

    await expect.poll(async () => (await others(a.page)).map((p) => p.name)).toEqual(["Ari"]);
    await expect.poll(async () => (await others(invited)).map((p) => p.name)).toEqual(["Ana"]);
    // Everyone is in and the first pair already sees each other, so an empty list here is isolation, not a slow join.
    expect(await others(b.page)).toEqual([]);
    expect((await others(a.page)).map((p) => p.name)).toEqual(["Ari"]);
  } finally {
    await Promise.all([hostA, guestA, hostB].map((c) => c.close()));
  }
});

test("two players on separate screens see and follow each other (no password)", async ({ browser }) => {
  const mac = await desktop(browser);
  const phone = await phoneContext(browser);
  const a = await mac.newPage();
  const b = await phone.newPage();
  await join(a, "Dana", "enter");
  await join(b, "Noa");

  await expect(a.locator("#roster [data-player]")).toHaveCount(2);
  await expect(b.locator("#roster [data-player]")).toHaveCount(2);
  await expect(a.locator("#roster")).toContainText("Dana (you)");
  await expect(a.locator("#roster")).toContainText("Noa");

  // Joining with Enter must leave the keyboard free for walking. Walk west: the next arrival stands to the east.
  const before = await me(a);
  await walkUntil(a, "KeyA", (m) => before.x - m.x > 2);
  const after = await me(a);

  await expect
    .poll(async () => (await others(b)).find((o) => o.name === "Dana")?.x ?? -99, { timeout: 8000 })
    .toBeLessThan(after.x + 0.6);

  mkdirSync("test-results", { recursive: true });
  await a.screenshot({ path: "test-results/desktop.png" });
  await b.screenshot({ path: "test-results/phone.png" });
  await mac.close();
  await phone.close();
});

test("phone stick, wave, jump and dance buttons work, and opposing keys cancel on a Mac", async ({ browser, browserName }) => {
  const phone = await phoneContext(browser);
  const mac = await desktop(browser);
  const p = await phone.newPage();
  const d = await mac.newPage();
  await join(p, "Noa");
  await join(d, "Avi");
  await expect(p.locator("#stick")).toBeVisible();
  await expect(d.locator("#stick")).toBeHidden();
  for (const page of [p, d]) {
    await expect(page.getByRole("button", { name: /Wave hello/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Jump/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Dance/ })).toBeVisible();
  }

  const box = (await p.locator("#stick").boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const start = await me(p);
  // Real touch events through Chromium's protocol; WebKit has no touch-drag API, so pointer events from the mouse stand in.
  let release: () => Promise<unknown>;
  if (browserName === "chromium") {
    const cdp = await phone.newCDPSession(p);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", y: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: cx, y }] });
    await touch("touchStart", cy);
    await touch("touchMove", cy - 40);
    release = () => touch("touchEnd", cy);
  } else {
    await p.mouse.move(cx, cy);
    await p.mouse.down();
    await p.mouse.move(cx, cy - 40);
    release = () => p.mouse.up();
  }
  await expect.poll(async () => start.z - (await me(p)).z, { timeout: 15_000 }).toBeGreaterThan(2);
  await release();
  const end = await me(p);
  await expect.poll(async () => (await others(d)).find((o) => o.name === "Noa")?.z ?? 99, { timeout: 8000 }).toBeLessThan(end.z + 0.6);

  await p.tap("#wave");
  await expect.poll(async () => (await others(d)).find((o) => o.name === "Noa")?.wave, { timeout: 5000 }).toBe(1);
  await p.tap("#jump");
  await expect.poll(async () => (await others(d)).find((o) => o.name === "Noa")?.jump, { timeout: 5000 }).toBe(1);
  // The Mac sees the robot leave the ground, not only the counter change (the lift peaks at 0.7 m).
  await expect.poll(async () => (await others(d)).find((o) => o.name === "Noa")?.lift ?? 0, { timeout: 2000, intervals: [30] }).toBeGreaterThan(0.2);
  // Dance: the Mac sees the phone's robot play the same random move the phone started.
  await p.tap("#dance");
  const phoneMove = (await me(p)).dancing;
  expect(phoneMove).toBeGreaterThanOrEqual(0);
  await expect.poll(async () => (await others(d)).find((o) => o.name === "Noa")?.dancing, { timeout: 5000 }).toBe(phoneMove);
  await p.screenshot({ path: "test-results/dance-phone.png" });

  await d.keyboard.down("KeyA");
  await d.keyboard.down("KeyD");
  // The first key may have walked a frame before the second went down, so measure once both are held.
  await d.waitForTimeout(150);
  const still = await me(d);
  await d.waitForTimeout(600);
  const stillAfter = await me(d);
  await d.keyboard.up("KeyA");
  await d.keyboard.up("KeyD");
  // If one key won over the other, 600 ms would walk about 3 m.
  expect(Math.abs(stillAfter.x - still.x)).toBeLessThan(0.05);

  await d.keyboard.press("KeyF");
  await expect.poll(async () => (await others(p)).find((o) => o.name === "Avi")?.wave, { timeout: 5000 }).toBe(1);
  await d.keyboard.press("Space");
  await expect.poll(async () => (await others(p)).find((o) => o.name === "Avi")?.jump, { timeout: 5000 }).toBe(1);
  // Past the jump cooldown, the Mac's Jump button jumps again.
  await d.waitForTimeout(1000);
  await d.click("#jump");
  await expect.poll(async () => (await others(p)).find((o) => o.name === "Avi")?.jump, { timeout: 5000 }).toBe(2);
  // G dances on a Mac; a second press after the cooldown picks a different move.
  await d.keyboard.press("KeyG");
  const first = (await me(d)).dancing;
  await expect.poll(async () => (await others(p)).find((o) => o.name === "Avi")?.dancing, { timeout: 5000 }).toBe(first);
  await d.waitForTimeout(1300);
  await d.click("#dance");
  const second = (await me(d)).dancing;
  expect(second).not.toBe(first);
  await expect.poll(async () => (await others(p)).find((o) => o.name === "Avi")?.dance, { timeout: 5000 }).toBe(2);
  await d.screenshot({ path: "test-results/dance-mac.png" });
  await phone.close();
  await mac.close();
});

test("a third player leaves, and a reloading player returns to the same place with no ghost", async ({ browser }) => {
  const ctxs = await Promise.all([1, 2, 3].map(() => browser.newContext()));
  const pages = await Promise.all(ctxs.map((c) => c.newPage()));
  await join(pages[0], "One");
  await join(pages[1], "Two");
  await join(pages[2], "Three");
  await expect(pages[0].locator("#roster [data-player]")).toHaveCount(3);
  await ctxs[2].close();
  await expect(pages[0].locator("#roster [data-player]")).toHaveCount(2);

  const before = await me(pages[1]);
  await walkUntil(pages[1], "KeyD", (m) => m.x - before.x > 1);
  const placed = await me(pages[1]);
  await expect.poll(async () => (await others(pages[0])).find((o) => o.id === placed.id)?.x ?? -99).toBeGreaterThan(placed.x - 0.3);

  await pages[1].reload();
  await join(pages[1], "Two");
  const back = await me(pages[1]);
  expect(back.id).toBe(placed.id);
  expect(Math.hypot(back.x - placed.x, back.z - placed.z)).toBeLessThan(0.3);
  await expect(pages[0].locator(`#roster [data-player="${placed.id}"]`)).toHaveCount(1);
  await expect(pages[0].locator("#roster [data-player]")).toHaveCount(2);
  await ctxs[0].close();
  await ctxs[1].close();
});

test("all five city views load in the windows; a missing image falls back to a labelled placeholder", async ({ browser }) => {
  const ctx = await desktop(browser);
  const page = await ctx.newPage();
  const ok: string[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/photos/") && r.url().endsWith(".jpg") && r.status() === 200) ok.push(r.url());
  });
  await join(page, "Viewer");
  await page.waitForFunction(() => Object.values(window.__lobbyDebug.photos()).every((s) => s === "loaded"));
  expect(ok.length).toBe(5);
  const states = await page.evaluate(() => window.__lobbyDebug.photos());
  expect(Object.keys(states).sort()).toEqual(["bnei-brak", "kiryat-ono", "lisbon", "porto", "tel-aviv"]);
  mkdirSync("test-results", { recursive: true });
  await page.screenshot({ path: "test-results/photo-wall.png" });
  await ctx.close();

  const ctx2 = await browser.newContext();
  const p2 = await ctx2.newPage();
  await p2.route("**/photos/lisbon.jpg", (r) => r.abort());
  await join(p2, "Viewer");
  await p2.waitForFunction(() => window.__lobbyDebug.photos().lisbon === "placeholder");
  expect((await p2.evaluate(() => window.__lobbyDebug.photos())).porto).toBe("loaded");
  await ctx2.close();
});

test("the in-game frame-rate counter shows a reading", async ({ browser }, info) => {
  const ctx = await desktop(browser);
  const page = await ctx.newPage();
  await join(page, "Counter");
  await expect(page.locator("#fps")).toHaveText(/^\d+ fps$/, { timeout: 10_000 });
  await page.waitForTimeout(2000);
  const reading = await page.locator("#fps").innerText();
  mkdirSync("test-results", { recursive: true });
  writeFileSync(`test-results/fps-${info.project.name}.txt`, `${reading} (Mac-size window, software or GPU rendering of this machine)\n`);
  expect(await page.evaluate(() => window.__lobbyDebug.fps())).toBeGreaterThan(0);
  await ctx.close();
});

test("a duplicated tab takes the seat once and the first tab stays out instead of trading it back", async ({ browser }) => {
  const ctx1 = await desktop(browser);
  const first = await ctx1.newPage();
  let firstSockets = 0;
  first.on("websocket", () => firstSockets++);
  await join(first, "Twin");
  const token = await first.evaluate(() => sessionStorage.getItem("lobby.resume.main"));
  expect(token).toBeTruthy();

  // A duplicated tab starts with a copy of the original's sessionStorage.
  const ctx2 = await desktop(browser);
  await ctx2.addInitScript((t) => sessionStorage.setItem("lobby.resume.main", t!), token);
  const second = await ctx2.newPage();
  await join(second, "Twin");

  await expect(first.locator("#status")).toContainText("another tab");
  // A resumed seat keeps its player id, so flapping shows only as the first tab reconnecting (a new
  // socket) and the second tab being told it was replaced. Hold long enough to see several swaps.
  await second.waitForTimeout(2500);
  expect(firstSockets).toBe(1);
  await expect(second.locator("#status")).toBeHidden();
  await expect(second.locator("#roster [data-player]")).toHaveCount(1);
  await expect(first.locator("#status")).toContainText("another tab");
  await ctx1.close();
  await ctx2.close();
});

// Intent source: the approved product behavior specification.
interface RoomDebug {
  room(): { city: string; status: string; yaw: number; pitch: number } | null;
  ride(): { city: string; stage: "leap" | "slide"; progress: number } | null;
}
const roomState = (page: Page) => page.evaluate(() => (window.__lobbyDebug as unknown as RoomDebug).room());
const rideState = (page: Page) => page.evaluate(() => (window.__lobbyDebug as unknown as RoomDebug).ride());

/** Records each stage of the window jump until the city room opens, so a skipped leap or slide shows up. */
async function rideIntoRoom(page: Page): Promise<string[]> {
  const stages: string[] = [];
  const until = Date.now() + 20_000;
  while (!(await roomState(page))) {
    if (Date.now() > until) throw new Error(`no room opened; stages seen ${stages.join(",")}`);
    const r = await rideState(page);
    if (r && stages.at(-1) !== `${r.stage}:${r.city}`) stages.push(`${r.stage}:${r.city}`);
    await page.waitForTimeout(30);
  }
  return stages;
}

test("jump into a city window, ride the water slide into its 360 room, look around, and leave with Q, then the exit button", async ({ browser }) => {
  const ctx = await desktop(browser);
  const page = await ctx.newPage();
  await join(page, "Visitor");
  await expect(page.locator("#enter")).toBeHidden();
  // The windows are in the north wall (negative z); Lisbon is the far-west one.
  // West first: a plant stands by the wall at x -1 and would stop a walk along it.
  await walkUntil(page, "KeyA", (m) => m.x < -12);
  await walkUntil(page, "KeyW", (m) => m.z < -7.5);
  await expect(page.locator("#enter")).toHaveText("Jump into Lisbon (Space)");
  await page.keyboard.press("Space");
  expect(await rideIntoRoom(page)).toEqual(["leap:lisbon", "slide:lisbon"]);
  await expect.poll(() => roomState(page).then((r) => r?.status)).toBe("loaded");
  await expect(page.locator("#room")).toBeVisible();
  await expect(page.locator("#roomTitle")).toHaveText("Lisbon");
  await expect(page.locator("#roomCredit")).toContainText("360 photo");
  await expect(page.locator("#roster")).toBeHidden();

  await page.mouse.move(640, 360);
  await page.mouse.down();
  await page.mouse.move(840, 360, { steps: 5 });
  await page.mouse.up();
  expect((await roomState(page))!.yaw).toBeGreaterThan(0.5);
  mkdirSync("test-results", { recursive: true });
  await page.waitForTimeout(500);
  await page.screenshot({ path: "test-results/room-lisbon.png" });
  // Dance works inside a room too: the robot at the photo dances for the lobby, and the room says so.
  await page.click("#roomDance");
  await expect(page.locator("#toast")).toContainText("You danced");
  await page.screenshot({ path: "test-results/room-dance.png" });

  await page.keyboard.press("KeyQ");
  await expect.poll(() => roomState(page)).toBeNull();
  await expect(page.locator("#room")).toBeHidden();
  await expect(page.locator("#roster")).toBeVisible();
  expect((await me(page)).x).toBeLessThan(-12); // back in front of the window

  // The Enter key jumps in again (the phone test taps the on-screen button), and the on-screen Exit leaves.
  await page.keyboard.press("Enter");
  expect(await rideIntoRoom(page)).toEqual(["leap:lisbon", "slide:lisbon"]);
  await expect.poll(() => roomState(page).then((r) => r?.city)).toBe("lisbon");
  await page.click("#exit");
  await expect.poll(() => roomState(page)).toBeNull();
  await ctx.close();
});

test("on a phone, tap the window's Jump button to slide in, drag to look, and tap Exit; an Israel room opens too", async ({ browser, browserName }) => {
  const ctx = await phoneContext(browser);
  const page = await ctx.newPage();
  await join(page, "Noa");
  // Real touch stick is covered elsewhere; keys stand in for walking to Tel Aviv's window.
  await walkUntil(page, "KeyD", (m) => m.x > 2.5);
  await walkUntil(page, "KeyW", (m) => m.z < -7.5);
  await expect(page.locator("#enter")).toHaveText("Jump into Tel Aviv");
  await page.locator("#enter").tap();
  expect(await rideIntoRoom(page)).toEqual(["leap:tel-aviv", "slide:tel-aviv"]);
  await expect.poll(() => roomState(page).then((r) => r?.status)).toBe("loaded");
  await expect(page.locator("#roomTitle")).toHaveText("Tel Aviv");
  await expect(page.locator("#roomHint")).toContainText("Drag");
  const exit = (await page.locator("#exit").boundingBox())!;
  expect(exit.height).toBeGreaterThanOrEqual(44);
  expect(exit.x + exit.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  if (browserName === "chromium") {
    const cdp = await ctx.newCDPSession(page);
    const t = (type: "touchStart" | "touchMove" | "touchEnd", x: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: 400 }] });
    await t("touchStart", 100);
    await t("touchMove", 220);
    await t("touchEnd", 220);
    expect((await roomState(page))!.yaw).toBeGreaterThan(0.3);
  }
  await page.screenshot({ path: "test-results/room-telaviv-phone.png" });
  await page.locator("#exit").tap();
  await expect.poll(() => roomState(page)).toBeNull();
  await ctx.close();
});
