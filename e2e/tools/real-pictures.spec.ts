// Pictures of the real-clip parts: the first page's row, the bench, and a
// real penalty measured on the page.
import { test } from '@playwright/test';
import { REAL } from '../../src/core/clips';

const OUT = process.env.PICTURES ?? 'pictures';

test('first page with real clips', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1470, height: 956 }, deviceScaleFactor: 2 });
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/real-first-page.png` });
});

test('the bench', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1470, height: 1180 }, deviceScaleFactor: 2 });
  await page.goto('/bench.html');
  await page.locator('#scoreNote', { hasText: 'pass today' }).waitFor({ timeout: 240_000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/real-bench.png` });
});

test('a real penalty, measured', async ({ browser }) => {
  const near = REAL.find((c) => c.id === 'gradel-penalty')!;
  const page = await browser.newPage({ viewport: { width: 1470, height: 956 }, deviceScaleFactor: 2 });
  await page.goto('/');
  await page.locator('.real-card', { hasText: near.title }).click();
  await page.locator('#cards').getByText('camera swung away once').waitFor({ timeout: 60_000 });
  await page.waitForTimeout(300);
  const box = (await page.locator('#overlay').boundingBox())!;
  const k = box.width / 1280;
  await page.mouse.click(box.x + near.tap.x * k, box.y + near.tap.y * k);
  await page.getByRole('button', { name: 'measure' }).click();
  await page.locator('main.phase-result').waitFor({ timeout: 90_000 });
  // the ball in the goal, its path stamped back to the spot
  await page.evaluate(() => {
    const v = document.querySelector('video')!;
    v.pause();
    v.currentTime = (110 + 0.3) / 50;
  });
  await page.waitForTimeout(800);
  await page.mouse.move(5, 5);
  await page.screenshot({ path: `${OUT}/real-penalty.png` });
});
