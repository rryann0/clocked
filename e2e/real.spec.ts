// The real clips in real Chrome: one click from the first page, a tap and a
// measure; the bench page checking all of them; and a plain word for .ogv.
import { expect, test } from '@playwright/test';
import { REAL } from '../src/core/clips';

const near = REAL.find((c) => c.id === 'gradel-penalty')!;

test('a real clip is one click from the first page, and reads the penalty inside its answer', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.real-card')).toHaveCount(4);
  await expect(page.locator('#realCredit')).toContainText('Gaillac');
  await page.locator('.real-card', { hasText: near.title }).click();
  await expect(page.locator('main')).toHaveClass(/phase-scale/, { timeout: 30_000 });
  await expect(page.locator('#hint')).toContainText('tap it');
  await expect(page.locator('#meta')).toContainText('Gaillac');
  // the phone whips round after the goal: one swing, not a dozen cuts
  await expect(page.locator('#cards')).toContainText('camera swung away once', { timeout: 60_000 });
  await page.waitForTimeout(300);
  const box = (await page.locator('#overlay').boundingBox())!;
  const k = box.width / 1280;
  await page.mouse.click(box.x + near.tap.x * k, box.y + near.tap.y * k);
  // the patterned ball read at its full size (about 15 px), not just its white panels
  await expect(page.locator('#cards')).toContainText(/found the ball/);
  const d = await page.evaluate(() => (window as any).clocked.state.pick.d as number);
  expect(d).toBeGreaterThan(14);
  await page.getByRole('button', { name: 'measure' }).click();
  await expect(page.locator('main')).toHaveClass(/phase-result/, { timeout: 90_000 });
  const shot = await page.evaluate(() => {
    const S = (window as any).clocked.state;
    const s = S.solved.speeds.shots.find((x: any) => x.n === S.selected);
    return s ? { v: s.top.v * 3.6, pm: s.plusMinus * 3.6, verdict: s.verdict, start: s.start } : null;
  });
  expect(shot).not.toBeNull();
  const a = near.answers[0];
  expect(shot!.start).toBeGreaterThanOrEqual(a.from - 3);
  expect(Math.abs(shot!.v - a.kmh)).toBeLessThan(shot!.pm + a.pm);
  // no good read on anything that isn't the ball
  const wrong = await page.evaluate(
    (moving) => (window as any).clocked.state.solved.speeds.shots.filter((s: any) => s.verdict === 'good' && !moving.some(([x, y]: number[]) => s.end >= x && s.start <= y)).length,
    near.moving,
  );
  expect(wrong).toBe(0);
});

test('the bench checks every clip and says pass or miss', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/bench.html');
  await expect(page.locator('.brow[data-clip]')).toHaveCount(5);
  await expect(page.locator('#scoreNote')).toHaveText('pass today', { timeout: 200_000 });
  await expect(page.locator('.brow[data-clip="drawn"] .pill2')).toHaveText('pass');
  const passed = await page.locator('.brow[data-clip] .pill2.pass').count();
  expect(passed).toBeGreaterThanOrEqual(3);
  await expect(page.locator('#score')).toContainText(`${passed}`);
  await expect(page.locator('#found')).toContainText('still wrong');
});

test('an .ogv file gets a plain message', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file', { name: 'free-kick.ogv', mimeType: 'video/ogg', buffer: Buffer.from('OggS not really theora') });
  await expect(page.locator('#dropError')).toContainText("chrome can't play .ogv files");
});
