// Intent source: the approved product behavior specification.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";

interface PartyDebug {
  inside: boolean;
  yaw: number;
  act: string;
  buzz: number;
  thing: string | null;
  critters: { bunnies: number; dodos: number };
  others: { name: string; party: boolean; act: string; buzz: number; lean: number }[];
  swing: [number, number];
  balanceShown: boolean;
  draw: { by: string; blanks: string; last: { n: number; word: string; by: string; guessedBy: string } } | null;
  word: string;
  ink: number;
  pad: boolean;
}
const me = (p: Page) => p.evaluate(() => (window as unknown as { __lobbyDebug: { me(): { x: number; z: number } } }).__lobbyDebug.me());
const party = (p: Page) => p.evaluate(() => (window as unknown as { __lobbyDebug: { party(): PartyDebug } }).__lobbyDebug.party());

async function join(page: Page, name: string): Promise<void> {
  await page.goto("/");
  await page.fill("#name", name);
  await page.click("#join button[type=submit]");
  await page.waitForFunction(() => (window as unknown as { __lobbyDebug: { me(): unknown } }).__lobbyDebug.me() !== null);
}

/** Holds the walking key that heads in a world direction (N is -z, E is +x) for the current camera, until `done`. */
async function go(page: Page, dir: "N" | "S" | "E" | "W", done: (m: { x: number; z: number }) => boolean): Promise<void> {
  const { yaw } = await party(page);
  const want = { N: [0, -1], S: [0, 1], E: [1, 0], W: [-1, 0] }[dir];
  const keys: [string, number, number][] = [
    ["KeyW", -Math.sin(yaw), -Math.cos(yaw)],
    ["KeyS", Math.sin(yaw), Math.cos(yaw)],
    ["KeyD", Math.cos(yaw), -Math.sin(yaw)],
    ["KeyA", -Math.cos(yaw), Math.sin(yaw)],
  ];
  const key = keys.sort((a, b) => b[1] * want[0] + b[2] * want[1] - (a[1] * want[0] + a[2] * want[1]))[0][0];
  await page.keyboard.down(key);
  try {
    await expect.poll(async () => done(await me(page)), { timeout: 20_000, intervals: [40] }).toBe(true);
  } finally {
    await page.keyboard.up(key);
  }
}

async function enterParty(page: Page): Promise<void> {
  await go(page, "N", (m) => m.z < -4.6);
  await page.keyboard.down("KeyA");
  try {
    await expect.poll(async () => (await party(page)).inside, { timeout: 20_000, intervals: [40] }).toBe(true);
  } finally {
    await page.keyboard.up("KeyA");
  }
  await expect(page.locator("#partyOut")).toBeVisible();
}

// Every test shares one server: close each player's window so robots left in the party room do not crowd the next test.
test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

test("players walk into the party room, pump the swing high, and a drink and a magic cookie bring hopping bunnies and dodos", async ({ browser }) => {
  const a = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const b = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await join(a, "Dana");
  await join(b, "Noa");
  await enterParty(a);
  await enterParty(b);

  // The swing: walk up, take a seat with Enter; the other player sees Dana on it.
  await go(a, "W", (m) => m.x < -15.4);
  await go(a, "N", (m) => m.z < -6);
  await expect(a.locator("#use")).toHaveText("Ride the swing (Enter)");
  await a.keyboard.press("Enter");
  await expect.poll(async () => (await party(b)).others.find((o) => o.name === "Dana")?.act).toBe("swing1");
  // The swing hangs still until pumped; each Pump press (Space) swings it higher, and everyone sees it.
  await expect(a.locator("#jump")).toContainText("Pump");
  expect((await party(b)).swing[0]).toBe(0);
  for (let k = 0; k < 8; k++) {
    await a.keyboard.press("Space");
    await a.waitForTimeout(250);
  }
  await expect.poll(async () => (await party(b)).swing[0]).toBeGreaterThan(1);
  // Enter gets off.
  await a.keyboard.press("Enter");
  await expect.poll(async () => (await party(a)).act).toBe("");

  // The bar: a magic cookie first (it brings the bunnies and dodos without the dizzy walk), then a drink.
  // Across to the dance floor's west edge, south past the bull, then along the front of the bar.
  await go(a, "E", (m) => m.x > -3);
  await go(a, "S", (m) => m.z > 9.6);
  await go(a, "E", (m) => m.x > 13.5);
  await expect(a.locator("#use")).toHaveText("Eat a magic cookie (Enter)");
  await a.keyboard.press("Enter");
  await expect(a.locator("#toast")).toContainText("bunnies and dodos");
  await expect.poll(async () => (await party(a)).critters.bunnies).toBeGreaterThan(0);
  await expect.poll(async () => (await party(a)).critters.dodos).toBeGreaterThan(0);
  await expect.poll(async () => (await party(b)).others.find((o) => o.name === "Dana")?.buzz).toBe(2);
  // Only the one who ate sees them.
  expect((await party(b)).critters).toEqual({ bunnies: 0, dodos: 0 });

  await go(a, "W", (m) => m.x < 9.5);
  await expect(a.locator("#use")).toHaveText("Have a drink (Enter)");
  await a.keyboard.press("Enter");
  await expect(a.locator("#toast")).toContainText("spinning");
  await expect.poll(async () => (await party(a)).buzz).toBe(3);
  await expect.poll(async () => {
    const c = (await party(a)).critters;
    return c.bunnies + c.dodos;
  }).toBeGreaterThan(20);

  mkdirSync("test-results", { recursive: true });
  await a.screenshot({ path: "test-results/party-cookie.png" });

  // The Back to the lobby button leaves the party room.
  await b.click("#partyOut");
  await expect.poll(async () => (await party(b)).inside).toBe(false);
});

test("the big bull: the rider balances against its shaking, everyone sees them lean, and doing nothing bucks them off", async ({ browser }) => {
  const a = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const b = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await join(a, "Dana");
  await join(b, "Noa");
  await enterParty(a);
  await enterParty(b);

  await go(a, "W", (m) => m.x < -12.5);
  await go(a, "S", (m) => m.z > 5.2);
  await expect(a.locator("#use")).toHaveText("Ride the bull (Enter)");
  await a.keyboard.press("Enter");
  await expect.poll(async () => (await party(a)).act).toBe("bull");
  await expect(a.locator("#balance")).toBeVisible();
  await expect(a.locator("#hint")).toContainText("keep your balance");
  // The bull tips the rider; Noa sees the lean.
  await expect.poll(async () => Math.abs((await party(b)).others.find((o) => o.name === "Dana")?.lean ?? 0), { timeout: 10_000 }).toBeGreaterThan(0.1);
  // Doing nothing, the rider falls within seconds and both players hear how long the ride lasted.
  await expect(a.locator("#toast")).toContainText("Bucked off after", { timeout: 20_000 });
  await expect(b.locator("#toast")).toContainText("Dana lasted");
  expect((await party(a)).act).toBe("");
  await expect(a.locator("#balance")).toBeHidden();
});

test("draw it: the one at the table draws a secret word that everyone else sees on the board and guesses in the chat", async ({ browser }) => {
  const a = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  const b = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await join(a, "Dana");
  await join(b, "Noa");
  await enterParty(a);
  await enterParty(b);

  await go(a, "W", (m) => m.x < 0.3);
  await go(a, "N", (m) => m.z < -9.3);
  await expect(a.locator("#use")).toHaveText("Draw it (Enter)");
  await a.keyboard.press("Enter");
  await expect(a.locator("#drawPad")).toBeVisible();
  await expect(a.locator("#drawWord")).toHaveText(/^Draw: [a-z ]+$/);
  const word = (await a.locator("#drawWord").textContent())!.replace("Draw: ", "");
  // Noa does not see the word, only its blanks.
  await expect(b.locator("#hint")).toContainText("Dana is drawing");
  expect((await party(b)).word).toBe("");
  expect((await party(b)).draw?.blanks.replace(/ /g, "").length).toBe(word.replace(/ /g, "").length);

  // A stroke on Dana's pad shows up on the board Noa sees.
  const box = (await a.locator("#drawCanvas").boundingBox())!;
  await a.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await a.mouse.down();
  for (let k = 1; k <= 10; k++) await a.mouse.move(box.x + box.width * (0.3 + k * 0.04), box.y + box.height * (0.5 - k * 0.02));
  await a.mouse.up();
  await expect.poll(async () => (await party(b)).ink).toBeGreaterThan(0);

  // Noa guesses it in the chat: both hear who got it, and Dana gets a new word on a clean board.
  await b.keyboard.press("KeyT");
  await b.keyboard.type(`is it ${word}?`);
  await b.keyboard.press("Enter");
  await expect(b.locator("#toast")).toContainText(`Noa guessed Dana's drawing: ${word}!`);
  await expect(a.locator("#toast")).toContainText(`Noa guessed Dana's drawing: ${word}!`);
  await expect(a.locator("#drawWord")).not.toHaveText(`Draw: ${word}`);
  await expect.poll(async () => (await party(b)).ink).toBe(0);
  const next = (await a.locator("#drawWord").textContent())!.replace("Draw: ", "");

  // Done shows the word to everyone.
  await a.click("#drawDone");
  await expect(a.locator("#drawPad")).toBeHidden();
  await expect(b.locator("#toast")).toContainText(`Dana's word was: ${next}`);
});
