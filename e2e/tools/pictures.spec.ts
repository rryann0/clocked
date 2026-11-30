// Pictures of the real page on the drawn test clip, for the docs and the hand-off.
import { Page, test } from '@playwright/test';
import { ballImage, DEFAULTS, toImage, TRUTH } from '../../test/synth';

const o = DEFAULTS;
const OUT = process.env.PICTURES ?? 'pictures';

async function tapAt(page: Page, x: number, y: number) {
  await page.locator('#overlay').scrollIntoViewIfNeeded();
  const box = (await page.locator('#overlay').boundingBox())!;
  const k = box.width / o.width;
  await page.mouse.click(box.x + x * k, box.y + y * k);
}

async function toTime(page: Page, t: number) {
  await page.evaluate((tt) => {
    document.querySelector('video')!.currentTime = tt;
  }, t);
  await page.waitForTimeout(400);
}

async function scaleStep(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'try a drawn test clip' }).click();
  await page.locator('#cards').getByText('camera moves').waitFor({ timeout: 60_000 });
  const t = TRUTH.mark.t + 0.006;
  await toTime(page, t);
  const b = ballImage(TRUTH.mark.t, o);
  await tapAt(page, b.x, b.y);
  await page.getByRole('button', { name: /box depth/ }).click();
  const a = toImage(TRUTH.mark.t, TRUTH.mark.x1, TRUTH.mark.y, o);
  const c = toImage(TRUTH.mark.t, TRUTH.mark.x2, TRUTH.mark.y, o);
  await tapAt(page, a[0], a[1]);
  await tapAt(page, c[0], c[1]);
  await page.locator('.agree').waitFor({ timeout: 10_000 });
  await page.mouse.move(5, 5);
}

test('desktop', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, deviceScaleFactor: 2 });
  await scaleStep(page);
  await page.screenshot({ path: `${OUT}/clocked-scale.png` });
  await page.getByRole('button', { name: 'measure' }).click();
  await page.locator('main.phase-result').waitFor({ timeout: 90_000 });
  await page.evaluate(() => {
    const S = (window as any).clocked.state;
    const s = S.solved.speeds.shots[1];
    document.querySelector<HTMLButtonElement>(`[data-shot="${s.n}"]`)!.click();
  });
  // partway through the hard shot
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const S = (window as any).clocked.state;
    const s = S.solved.speeds.shots[1];
    const f = Math.round(s.start + 0.45 * (s.end - s.start));
    const t = S.times[f] + 0.006;
    S.frame = f;
    document.querySelector('video')!.currentTime = t;
  });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${OUT}/clocked-result.png`, fullPage: true });
});

test('phone', async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const t0 = Date.now();
  const log = (m: string) => console.log(((Date.now() - t0) / 1000).toFixed(1), m);
  await scaleStep(page);
  log('scale done');
  await page.getByRole('button', { name: 'measure' }).click();
  await page.locator('main.phase-result').waitFor({ timeout: 90_000 });
  log('result');
  await page.evaluate(() => {
    const S = (window as any).clocked.state;
    const s = S.solved.speeds.shots[1];
    const f = Math.round(s.start + 0.45 * (s.end - s.start));
    S.frame = f;
    document.querySelector('video')!.currentTime = S.times[f] + 0.006;
  });
  await page.waitForTimeout(600);
  log('seeked');
  const wide = await page.evaluate(() => document.documentElement.scrollWidth);
  if (wide > 390) throw new Error(`page is ${wide}px wide on a 390px phone`);
  await page.screenshot({ path: `${OUT}/clocked-phone.png`, fullPage: true });
  log('shot');
});
