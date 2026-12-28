// Intent source: the approved product behavior specification.
import { expect, test, type Page } from "@playwright/test";

interface Dbg {
  me(): { x: number; z: number } | null;
  roof(): boolean;
  room(): { city: string; status: string; yaw: number; sites: { loaded: number; total: number } } | null;
}
const dbg = <T>(page: Page, f: (d: Dbg) => T) => page.evaluate(`(${f.toString()})(window.__lobbyDebug)`) as Promise<T>;

async function join(page: Page, name: string): Promise<void> {
  await page.goto("/");
  await page.fill("#name", name);
  await page.click("#join button[type=submit]");
  await page.waitForFunction(() => (window as unknown as { __lobbyDebug: Dbg }).__lobbyDebug.me() !== null);
}

/** Holds a key until the player passes the target, checking often so a 5 m/s walk does not overshoot. */
async function walk(page: Page, key: string, done: (m: { x: number; z: number }) => boolean): Promise<void> {
  await page.keyboard.down(key);
  try {
    const until = Date.now() + 15_000;
    while (!done((await dbg(page, (d) => d.me()))!)) {
      if (Date.now() > until) throw new Error(`walking with ${key} never arrived`);
      await page.waitForTimeout(30);
    }
  } finally {
    await page.keyboard.up(key);
  }
}

test("a lone player walks into the elevator in the west wall, rides up to the rooftop and rides back down", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await join(page, "Solo");
  await walk(page, "KeyW", (m) => m.z < 0.5);
  await page.keyboard.down("KeyA");
  try {
    await expect.poll(() => dbg(page, (d) => d.roof()), { timeout: 15_000 }).toBe(true);
  } finally {
    await page.keyboard.up("KeyA");
  }
  await expect(page.locator("#placePill")).toHaveText("Rooftop party - 1 player up here");
  await page.click("#down");
  await expect.poll(() => dbg(page, (d) => d.roof())).toBe(false);
  await expect(page.locator("#placePill")).toBeHidden();
});

test("the Lisbon room hangs three famous-site photos with no stamps, and a site name turns the view to it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await join(page, "Dana");
  await walk(page, "KeyA", (m) => m.x < -12);
  await walk(page, "KeyW", (m) => m.z < -7.5);
  await page.click("#enter");
  // The jump and the water slide take about four seconds before the room opens, longer on a slow software renderer.
  await expect(page.locator("#roomTitle")).toHaveText("Lisbon", { timeout: 20_000 });
  await expect(page.locator("#roomSites button")).toHaveText(["Belém Tower", "Jerónimos Monastery", "São Jorge Castle"]);
  await expect.poll(() => dbg(page, (d) => d.room()?.sites)).toEqual({ loaded: 3, total: 3 });
  await page.click("#roomSites button >> nth=1");
  // The second site hangs straight behind the starting view.
  await expect.poll(async () => Math.abs(Math.cos((await dbg(page, (d) => d.room()!.yaw)) - Math.PI)) > 0.99).toBe(true);
});
