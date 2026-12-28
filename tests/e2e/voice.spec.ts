// Intent source: the approved product behavior specification.
import { expect, test, type Page } from "@playwright/test";

// A local view of the debug hook: lobby.spec.ts already declares window.__lobbyDebug globally with its own type.
type VoiceDebug = { me(): unknown; voice(): { on: boolean; played: number } };
const played = (p: Page) => p.evaluate(() => (window as unknown as { __lobbyDebug: VoiceDebug }).__lobbyDebug.voice().played);

// Every test shares one server: close each player's window so a robot left standing (often right at the arena
// gate) does not block or crowd the next test.
test.afterEach(async ({ browser }) => {
  for (const c of browser.contexts()) await c.close();
});

test("a neighbour hears you only after you tap Mic, and not after you tap it off", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "the fake microphone is a Chromium flag");
  const ctxA = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctxA.grantPermissions(["microphone"]);
  const [a, b] = [await ctxA.newPage(), await ctxB.newPage()];
  for (const [page, name] of [[a, "Talker"], [b, "Listener"]] as const) {
    await page.goto("/");
    await page.fill("#name", name);
    await page.click("#join button[type=submit]");
    await page.waitForFunction(() => (window as unknown as { __lobbyDebug: VoiceDebug }).__lobbyDebug.me() !== null);
  }
  // Players from earlier tests can still hold a seat for a few seconds, so look for the talker by name, not a head count.
  await expect(b.locator("#roster [data-player]", { hasText: "Talker" })).toHaveCount(1);
  await expect(a.locator("#mic")).toHaveAttribute("aria-pressed", "false");
  await a.waitForTimeout(1500);
  expect(await played(b)).toBe(0);

  await a.click("#mic");
  await expect(a.locator("#mic")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => played(b), { timeout: 15_000 }).toBeGreaterThan(5);

  await a.keyboard.press("m");
  await expect(a.locator("#mic")).toHaveAttribute("aria-pressed", "false");
  await a.waitForTimeout(500);
  const stopped = await played(b);
  await a.waitForTimeout(1500);
  expect(await played(b)).toBe(stopped);
});
