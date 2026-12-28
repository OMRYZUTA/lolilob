// Intent source: the approved product behavior specification.
import { devices, expect, test, type Page } from "@playwright/test";

type ChatDebug = {
  me(): { x: number; z: number } | null;
  others(): { name: string; saying: string }[];
  chat(): { open: boolean; saying: string };
};
const me = (p: Page) => p.evaluate(() => (window as unknown as { __lobbyDebug: ChatDebug }).__lobbyDebug.me()!);
const chatState = (p: Page) => p.evaluate(() => (window as unknown as { __lobbyDebug: ChatDebug }).__lobbyDebug.chat());
const saying = (p: Page, name: string) =>
  p.evaluate((n) => (window as unknown as { __lobbyDebug: ChatDebug }).__lobbyDebug.others().find((o) => o.name === n)?.saying ?? null, name);

const { defaultBrowserType: _unused, ...iphone } = devices["iPhone 14"];

test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

async function join(page: Page, name: string): Promise<void> {
  await page.goto("/");
  await page.fill("#name", name);
  await page.click("#join button[type=submit]");
  await page.waitForFunction(() => (window as unknown as { __lobbyDebug: ChatDebug }).__lobbyDebug.me() !== null);
}

test("a Mac player and a phone player chat live, and typing never walks the robot", async ({ browser }) => {
  const mac = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const phone = await browser.newContext(iphone);
  const a = await mac.newPage();
  const b = await phone.newPage();
  await join(a, "Chatty");
  await join(b, "Reader");
  await expect(b.locator("#roster [data-player]", { hasText: "Chatty" })).toHaveCount(1);

  // T opens the box without typing the T; WASD and Space inside it are text, not walking or jumping.
  // Every test shares one server that remembers recent lines, so each run says something of its own.
  const tag = Math.random().toString(36).slice(2, 7);
  const line = `wwasd see you at the gate ${tag}`;
  const reply = `on my way ${tag}`;
  const start = await me(a);
  await a.keyboard.press("t");
  await expect(a.locator("#chatInput")).toBeFocused();
  await expect(a.locator("#chatInput")).toHaveValue("");
  await a.keyboard.down("w");
  await a.waitForTimeout(400);
  await a.keyboard.up("w");
  await a.keyboard.type(line.slice(1));
  await a.waitForTimeout(300);
  const typed = await me(a);
  expect(Math.hypot(typed.x - start.x, typed.z - start.z)).toBeLessThan(0.01);
  await expect(a.locator("#chatInput")).toHaveValue(line);

  // Enter sends: the phone sees the line in its log and over the Mac player's robot.
  await a.keyboard.press("Enter");
  expect((await chatState(a)).open).toBe(false);
  await expect(b.locator("#chatLog li", { hasText: line })).toContainText("Chatty");
  await expect.poll(() => saying(b, "Chatty")).toBe(line);
  await expect(a.locator("#chatLog li", { hasText: line })).toContainText("You");

  // After sending, the keyboard walks again. West, because the next arrival stands to the east.
  await a.keyboard.down("a");
  await expect.poll(async () => typed.x - (await me(a)).x, { timeout: 8000 }).toBeGreaterThan(1);
  await a.keyboard.up("a");

  // The phone replies with the Chat and Send buttons.
  await b.locator("#chatOpen").tap();
  await expect(b.locator("#chatInput")).toBeFocused();
  await b.locator("#chatInput").fill(reply);
  await b.locator("#chatForm button[type=submit]").tap();
  await expect(a.locator("#chatLog li", { hasText: reply })).toContainText("Reader");
  await expect.poll(() => saying(a, "Reader")).toBe(reply);

  // Someone joining later sees what was just said.
  const late = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
  await join(late, "Latecomer");
  await expect(late.locator("#chatLog li", { hasText: reply })).toHaveCount(1);
});
