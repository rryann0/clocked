// The real thing in a real browser: open the drawn test clip, tap the ball,
// measure, and check the speeds against the ones it was drawn with.
import { expect, Page, test } from '@playwright/test';
import { ballImage, DEFAULTS, toImage, TRUTH } from '../test/synth';

const o = DEFAULTS;

async function tapAt(page: Page, x: number, y: number) {
  const box = (await page.locator('#overlay').boundingBox())!;
  const k = box.width / o.width;
  await page.mouse.click(box.x + x * k, box.y + y * k);
}

async function openSample(page: Page) {
  await page.goto('/');
  await expect(page.locator('#drop')).toBeVisible();
  await page.setInputFiles('#file', 'public/sample.mp4');
  await expect(page.locator('main')).toHaveClass(/phase-scale/);
  // the background read finishes: the camera card settles
  await expect(page.locator('#cards')).toContainText('camera moves', { timeout: 60_000 });
  await expect(page.locator('#cards')).toContainText('1 camera cut');
}

async function shotValues(page: Page) {
  const rows = page.locator('.shot');
  const n = await rows.count();
  const out: Array<{ v: number; rough: boolean }> = [];
  for (let i = 0; i < n; i++) {
    const text = (await rows.nth(i).locator('.v').innerText()).replace(/[^\d.]/g, ' ').trim().split(/\s+/)[0];
    out.push({ v: Number(text), rough: (await rows.nth(i).getAttribute('class'))!.includes('is-rough') });
  }
  return out;
}

test('measures the drawn clip', async ({ page }) => {
  await openSample(page);
  // go to frame 11 (ball still) and tap it
  await page.evaluate(() => {
    const v = document.querySelector('video')!;
    v.currentTime = 10.3 / 50;
  });
  await page.waitForTimeout(300);
  const b = ballImage(10 / o.fps, o);
  await tapAt(page, b.x + 1, b.y - 1);
  await expect(page.locator('#cards')).toContainText('found the ball');
  await expect(page.locator('#cards')).toContainText(/8\.\d px wide/);
  await page.getByRole('button', { name: 'measure' }).click();
  await expect(page.locator('main')).toHaveClass(/phase-result/, { timeout: 90_000 });
  const shots = await shotValues(page);
  expect(shots.length).toBe(3);
  expect(Math.abs(shots[0].v - 43.2)).toBeLessThan(2.5);
  expect(Math.abs(shots[1].v - 113)).toBeLessThan(5);
  expect(shots[1].rough).toBe(false);
  expect(shots[2].rough).toBe(true);
  // the big number is the fastest good read
  await expect(page.locator('.big .num')).toHaveText(/^1(0|1)\d$/);
  await expect(page.locator('.verdict')).toContainText('good read');
  // units switch
  await page.getByRole('radio', { name: 'mph' }).click();
  await expect(page.locator('.big .unit')).toHaveText(/mph/i);
  // the graph is the timeline: dragging moves the frame
  const g = (await page.locator('#graph').boundingBox())!;
  await page.mouse.click(g.x + g.width * 0.1, g.y + g.height * 0.7);
  await expect(page.locator('#badgeFrame')).toContainText(/frame 1[0-9] \//);
  await page.mouse.click(g.x + g.width * 0.6, g.y + g.height * 0.7);
  await expect(page.locator('#badgeFrame')).toContainText(/frame 1[7-9][0-9] \//);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#badgeFrame')).toContainText(/frame 1[7-9][0-9] \//);
  // spreadsheet
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'speeds as csv' }).click();
  expect((await dl).suggestedFilename()).toMatch(/speeds\.csv$/);
  // the marked-up video, encoded in the page
  const vid = page.waitForEvent('download', { timeout: 90_000 });
  await page.getByRole('button', { name: 'save marked-up video' }).click();
  const saved = await vid;
  expect(saved.suggestedFilename()).toMatch(/-clocked\.(mp4|webm)$/);
  const path = await saved.path();
  const { statSync } = await import('node:fs');
  expect(statSync(path!).size).toBeGreaterThan(50_000);
  if (process.env.KEEP_VIDEO) await saved.saveAs(process.env.KEEP_VIDEO);
});

test('checks a marked distance against the ball', async ({ page }) => {
  await openSample(page);
  await page.evaluate(() => {
    const v = document.querySelector('video')!;
    v.currentTime = 10.3 / 50;
  });
  await page.waitForTimeout(300);
  const b = ballImage(10 / o.fps, o);
  await tapAt(page, b.x, b.y);
  // box edge to goal line, both on screen at 3 s
  await page.evaluate((t) => {
    document.querySelector('video')!.currentTime = t;
  }, TRUTH.mark.t + 0.006);
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /box depth/ }).click();
  const a = toImage(TRUTH.mark.t, TRUTH.mark.x1, TRUTH.mark.y + 3, o);
  const c = toImage(TRUTH.mark.t, TRUTH.mark.x2, TRUTH.mark.y + 3, o);
  await tapAt(page, a[0], a[1]);
  await tapAt(page, c[0], c[1]);
  await expect(page.locator('.agree')).toContainText('ball and mark agree');
  await page.getByRole('button', { name: 'measure' }).click();
  await expect(page.locator('main')).toHaveClass(/phase-result/, { timeout: 90_000 });
  await expect(page.locator('.verdict')).toContainText('both scales agree');
  const shots = await shotValues(page);
  expect(Math.abs(shots[1].v - 113)).toBeLessThan(4);
});

test('shows a clear message for a file that is not a video', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file', { name: 'notes.mp4', mimeType: 'video/mp4', buffer: Buffer.from('not really a video') });
  await expect(page.locator('#dropError')).toContainText("couldn't open that clip");
});
