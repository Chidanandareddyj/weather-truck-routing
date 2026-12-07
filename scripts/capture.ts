/**
 * Screenshot + GIF capture for the README / Loom (spec B8.12).
 *
 * Usage:
 *   1. Start the backend (with or without an ORS key):
 *        cd backend && python manage.py runserver 127.0.0.1:8000
 *      For the synthetic No Travel shots, also set DEBUG_SCENARIOS=1.
 *   2. Start the frontend:  cd frontend && npm run dev   (port 5173)
 *      with VITE_DEBUG_SCENARIOS=1 for the demo-scenario picker.
 *   3. From the repo root:  npm run capture
 *      (installs nothing itself; see root package.json: playwright + tsx.
 *       One-time browser download: npx playwright install chromium)
 *
 * Env: BASE_URL (default http://localhost:5173)
 * Outputs: docs/screens/*.png, docs/screens/perf-measurements.json,
 *          docs/slider-play.gif, docs/card-hover.gif (ffmpeg required for GIFs)
 */
import { chromium, type Page } from 'playwright';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// SCREEN_DIR lets one script produce docs/screens/before and docs/screens/after.
const outDir = process.env.SCREEN_DIR
  ? resolve(root, process.env.SCREEN_DIR)
  : resolve(root, 'docs', 'screens');
const videoDir = resolve(root, 'docs', '.capture-video');
mkdirSync(outDir, { recursive: true });
mkdirSync(videoDir, { recursive: true });

const BASE = process.env.BASE_URL ?? 'http://localhost:5173';
const measurements: Record<string, unknown> = {};

async function shot(page: Page, name: string) {
  const path = resolve(outDir, `${name}.png`);
  try {
    await page.screenshot({ path, timeout: 45_000 });
  } catch {
    // SwiftShader + video recording can stall Playwright's screenshot path;
    // fall back to a raw CDP capture, and never let one shot kill the run.
    try {
      const cdp = await page.context().newCDPSession(page);
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      writeFileSync(path, Buffer.from(data, 'base64'));
      await cdp.detach();
    } catch (err) {
      console.warn(`shot ${name} FAILED:`, String(err).slice(0, 200));
      return;
    }
  }
  console.log(`shot ${path}`);
}

function saveMeasurements() {
  writeFileSync(resolve(outDir, 'perf-measurements.json'), JSON.stringify(measurements, null, 2));
}

async function setSlider(page: Page, hour: number) {
  await page.evaluate((h: number) => {
    const el = document.querySelector<HTMLInputElement>('input.fc-slider');
    if (!el) throw new Error('slider not found');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    setter?.call(el, String(h));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, hour);
}

async function fillExampleAndSubmit(page: Page) {
  // Old UI: "Try example trip — Chicago → Denver" button. New UI: example chip
  // "Chicago → Denver (1,005 mi)". Accept either.
  const chip = page.getByRole('button', { name: /Chicago.*Denver/i }).first();
  if (await chip.count()) await chip.click();
  else await page.getByRole('button', { name: /Try example trip/i }).first().click();
  await page.getByRole('button', { name: /Find safest route/i }).click();
  await page.locator('.route-card').first().waitFor({ state: 'visible', timeout: 180_000 });
  // heatmap frames load after scoring; wait for the slider to enable
  await page.locator('input.fc-slider:not([disabled])').first().waitFor({ timeout: 120_000 });
}

/**
 * Encode a trimmed GIF segment (spec: <=10s, <4MB). Tries progressively
 * smaller encodes until the size budget is met.
 */
async function webmToGif(webm: string, gif: string, tailSec = 8) {
  if (!existsSync(webm)) return;
  const { statSync } = await import('node:fs');
  // Tail-based trim: interactions happen at the end of each recording, and
  // screencast timestamps don't map reliably to wall-clock marks.
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', webm], { encoding: 'utf8' });
  const duration = parseFloat((probe.stdout ?? '').trim());
  const trimStartSec = Number.isFinite(duration) ? Math.max(0, duration - tailSec) : 0;
  const trimDurSec = tailSec;
  const attempts: Array<[number, number]> = [[10, 720], [8, 560], [6, 440]];
  for (const [fps, width] of attempts) {
    // Single-pass palette filtergraph with in-filter trim (no temp palette
    // file, no input seeking — both proved fragile on Playwright WebMs).
    const trim = `trim=start=${trimStartSec.toFixed(2)}:duration=${trimDurSec.toFixed(2)},setpts=PTS-STARTPTS,`;
    const graph =
      `[0:v]fps=${fps},${trim}scale=${width}:-1:flags=lanczos,split[a][b];` +
      `[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer[out]`;
    const conv = spawnSync('ffmpeg', ['-y', '-i', webm, '-filter_complex', graph, '-map', '[out]', gif], { encoding: 'utf8' });
    if (conv.status !== 0) { console.warn('gif convert failed', conv.stderr?.slice(-800)); return; }
    const bytes = statSync(gif).size;
    console.log(`gif ${gif} ${(bytes / 1024 / 1024).toFixed(2)} MB (fps=${fps}, w=${width}, trim=${trimStartSec.toFixed(1)}s+${(trimDurSec ?? 0).toFixed(1)}s)`);
    if (bytes <= 4 * 1024 * 1024) return;
  }
}

async function main() {
  const browser = await chromium.launch({
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

  // ---- desktop: empty, form, loading, result, heatmap, popup, hover, perf
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: resolve(videoDir, 'hover'), width: 1440, height: 900 },
  });
  const page = await ctx.newPage();
  const apiRequestsAfterHeatmap: string[] = [];
  let heatmapLoaded = false;
  page.on('request', (req) => {
    if (heatmapLoaded && req.url().includes('/api/')) apiRequestsAfterHeatmap.push(req.url());
  });

  await page.goto(`${BASE}/?perf=1`, { waitUntil: 'domcontentloaded' });
  await page.locator('.map-canvas').waitFor({ state: 'visible', timeout: 60_000 });
  await page.waitForTimeout(2500); // let basemap tiles paint
  await shot(page, '01-empty-state');

  // validation-error shot: submit with empty fields first (before example)
  await page.getByRole('button', { name: /Find safest route/i }).click();
  await page.waitForTimeout(600);
  await shot(page, '08-error-validation');

  await page.getByRole('button', { name: /Try example trip/i }).first().click();
  await page.waitForTimeout(400);
  await shot(page, '02-form-filled');

  const t0 = Date.now();
  await page.getByRole('button', { name: /Find safest route/i }).click();
  await page.waitForTimeout(500);
  await shot(page, '03-loading').catch(() => undefined); // best effort; may already be scored (warm cache)
  await page.locator('.route-card').first().waitFor({ timeout: 180_000 });
  await page.locator('input.fc-slider:not([disabled])').first().waitFor({ timeout: 120_000 });
  measurements.clickToScoredMs = Date.now() - t0;
  heatmapLoaded = true;
  await page.waitForTimeout(2500);
  await shot(page, '04-result');

  // card hover -> route highlight (recorded for GIF)
  const cards = page.locator('.route-card');
  const n = await cards.count();
  for (let i = 0; i < n; i++) {
    await cards.nth(i).hover();
    await page.waitForTimeout(1100);
  }
  await cards.first().hover();
  await page.waitForTimeout(600);
  await shot(page, '06-card-hover');

  // heatmap at 0h / 24h / 48h + slider focus ring, and scrub perf measurement
  await setSlider(page, 0);
  await page.waitForTimeout(500);
  await shot(page, '07-slider-00h');
  await setSlider(page, 24);
  await page.waitForTimeout(500);
  await shot(page, '07-slider-24h');
  await setSlider(page, 48);
  await page.waitForTimeout(500);
  await shot(page, '07-slider-48h');
  await setSlider(page, 12);
  await page.waitForTimeout(700);
  await shot(page, '07-heatmap-hour12');
  await page.locator('input.fc-slider').focus();
  await shot(page, '07b-slider-focus');
  await setSlider(page, 0);
  await page.waitForTimeout(300);
  const sliderStart = Date.now();
  // Step slowly enough that each hour actually paints (fast dispatching
  // coalesces through the rAF-throttled handler into a single sample).
  for (let h = 1; h <= 48; h++) {
    await setSlider(page, h);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(600);
  measurements.scrub48HoursMs = Date.now() - sliderStart;
  const perfBox = await page.locator('.perf-box').innerText().catch(() => '');
  measurements.perfBoxAfterScrub = perfBox;
  // Split measurements (review fix, 7 Dec 2026): paint-call p95 is the JS
  // cost of the two setPaintProperty calls (timed inside the effect, so
  // excluding input->effect latency); frame p95 is hour-change -> next
  // map render and includes rasterisation (under SwiftShader that is CPU
  // software raster). The brief's "input -> paint call" budget sits
  // between the two numbers. A legacy single-p95 readout is recorded as
  // paint-call only for backward compatibility.
  const paintP95 = /paint-call p95 ([\d.]+) ms/.exec(perfBox) ?? /p95 ([\d.]+) ms/.exec(perfBox);
  const frameP95 = /frame p95 ([\d.]+) ms/.exec(perfBox);
  if (paintP95) measurements.paintCallP95Ms = parseFloat(paintP95[1]);
  if (frameP95) measurements.frameP95Ms = parseFloat(frameP95[1]);
  measurements.apiRequestsDuringScrub = apiRequestsAfterHeatmap.length;
  console.log('perf box:', perfBox.replace(/\n/g, ' | '));
  console.log('api requests during scrub:', apiRequestsAfterHeatmap.length);
  await shot(page, '13-perf-readout');
  saveMeasurements();

  // checkpoint popup: scan hovers along the A->B marker line (the fitted
  // route runs roughly between them), then a finer grid fallback.
  // Zoom in first: below zoom 6 only High+ / worst checkpoints render, so
  // hover targets are near-invisible at country zoom.
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: /Zoom in/i }).first().click().catch(() => undefined);
    await page.waitForTimeout(500);
  }
  const canvas = page.locator('.map-canvas');
  const box = await canvas.boundingBox();
  let popupFound = false;
  const markers = page.locator('.map-pin, .ab-marker');
  if ((await markers.count()) >= 2 && box) {
    const a = await markers.nth(0).boundingBox();
    const b = await markers.nth(1).boundingBox();
    if (a && b) {
      const ax = a.x + a.width / 2, ay = a.y + a.height / 2;
      const bx = b.x + b.width / 2, by = b.y + b.height / 2;
      scan: for (let i = 4; i <= 56; i++) {
        for (const off of [0, -14, 14, -30, 30]) {
          await page.mouse.move(ax + ((bx - ax) * i) / 60, ay + ((by - ay) * i) / 60 + off);
          await page.waitForTimeout(180); // popup has an 80ms hover delay
          if (await page.locator('.maplibregl-popup').count()) { popupFound = true; break scan; }
        }
      }
    }
  }
  if (!popupFound && box) {
    outer: for (let fy = 0.3; fy <= 0.7; fy += 0.03) {
      for (let fx = 0.25; fx <= 0.78; fx += 0.03) {
        await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
        await page.waitForTimeout(150);
        if (await page.locator('.maplibregl-popup').count()) { popupFound = true; break outer; }
      }
    }
  }
  measurements.checkpointPopupFound = popupFound;
  if (popupFound) {
    await page.waitForTimeout(400);
    await shot(page, '05-checkpoint-popup');
  } else {
    console.warn('checkpoint popup not found by grid search (see README note)');
  }
  await ctx.close();

  // GIF 1: slider Play — trimmed to just the playback window (<=10s, <4MB)
  const runId = String(Date.now());
  const ctxPlay = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: resolve(videoDir, `play-${runId}`), width: 1440, height: 900 },
  });
  const pagePlay = await ctxPlay.newPage();
  await pagePlay.goto(BASE, { waitUntil: 'domcontentloaded' });
  await pagePlay.locator('.map-canvas').waitFor({ timeout: 60_000 });
  await fillExampleAndSubmit(pagePlay);
  await pagePlay.waitForTimeout(1500);
  await pagePlay.getByRole('button', { name: /Play forecast/i }).click();
  await pagePlay.waitForTimeout(6000);
  await pagePlay.getByRole('button', { name: /Pause forecast/i }).click().catch(() => undefined);
  const video1 = pagePlay.video();
  await ctxPlay.close();
  if (video1) await webmToGif(await video1.path(), resolve(root, 'docs', 'slider-play.gif'), 8.5);

  // GIF 2: card hover <-> map highlight (dedicated short recording, trimmed)
  const ctxHover = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    recordVideo: { dir: resolve(videoDir, `hover-${runId}`), width: 1440, height: 900 },
  });
  const pageHover = await ctxHover.newPage();
  await pageHover.goto(BASE, { waitUntil: 'domcontentloaded' });
  await pageHover.locator('.map-canvas').waitFor({ timeout: 60_000 });
  await fillExampleAndSubmit(pageHover);
  await pageHover.waitForTimeout(2000);
  const hoverCards = pageHover.locator('.route-card');
  const nh = await hoverCards.count();
  for (let i = 0; i < nh; i++) {
    await hoverCards.nth(i).hover();
    await pageHover.waitForTimeout(1300);
  }
  const video2 = pageHover.video();
  await ctxHover.close();
  if (video2) await webmToGif(await video2.path(), resolve(root, 'docs', 'card-hover.gif'), 8);

  // ---- synthetic blizzard: No Travel banner (needs DEBUG_SCENARIOS=1 backend)
  try {
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageB = await ctxB.newPage();
    await pageB.goto(`${BASE}/?demo=blizzard`, { waitUntil: 'domcontentloaded' });
    await pageB.locator('.map-canvas').waitFor({ timeout: 60_000 });
    await pageB.waitForTimeout(1500);
    const banner = await pageB.locator('text=SYNTHETIC DEMO WEATHER').count();
    measurements.syntheticBannerVisible = banner > 0;
    await fillExampleAndSubmit(pageB);
    await pageB.waitForTimeout(2500);
    await shot(pageB, '09-notravel-blizzard');
    measurements.noTravelBannerVisible = await pageB.locator('text=No route is clear').count() > 0;
    await ctxB.close();
  } catch (err) {
    console.warn('blizzard section failed:', String(err).slice(0, 300));
    measurements.blizzardSectionError = String(err).slice(0, 300);
  }
  saveMeasurements();

  // ---- API error state (abort /api/trips/**, expect inline error card)
  try {
    const ctxE = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageE = await ctxE.newPage();
    await pageE.route('**/api/trips/**', (r) => r.abort('failed'));
    await pageE.goto(BASE, { waitUntil: 'domcontentloaded' });
    await pageE.locator('.map-canvas').waitFor({ timeout: 60_000 }).catch(() => undefined);
    await pageE.waitForTimeout(1500);
    const chipE = pageE.getByRole('button', { name: /Chicago.*Denver/i }).first();
    if (await chipE.count()) await chipE.click();
    else await pageE.getByRole('button', { name: /Try example trip/i }).first().click();
    await pageE.getByRole('button', { name: /Find safest route/i }).click();
    await pageE.waitForTimeout(2500);
    await shot(pageE, '11-api-error');
    measurements.apiErrorSectionDone = true;
    await ctxE.close();
  } catch (err) {
    console.warn('api-error section failed:', String(err).slice(0, 300));
    measurements.apiErrorSectionError = String(err).slice(0, 300);
  }

  // ---- storm demo (needs DEBUG_SCENARIOS=1 backend): slower route should win
  try {
    const ctxS = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageS = await ctxS.newPage();
    await pageS.goto(`${BASE}/?demo=storm`, { waitUntil: 'domcontentloaded' });
    await pageS.locator('.map-canvas').waitFor({ timeout: 60_000 });
    await pageS.waitForTimeout(1200);
    await fillExampleAndSubmit(pageS);
    await pageS.waitForTimeout(2500);
    await shot(pageS, '12-storm-result');
    await ctxS.close();
  } catch (err) {
    console.warn('storm section failed:', String(err).slice(0, 300));
    measurements.stormSectionError = String(err).slice(0, 300);
  }

  // ---- mobile (390x844, DPR 2 per upgrade brief): empty, validation,
  // result, and the forecast dock inside the bottom sheet. The empty and
  // validation shots are best-effort so a sheet-layout change cannot kill
  // the previously working mobile result shot.
  try {
    const ctxM = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const pageM = await ctxM.newPage();
    await pageM.goto(BASE, { waitUntil: 'domcontentloaded' });
    await pageM.locator('.map-canvas').waitFor({ timeout: 60_000 });
    await pageM.waitForTimeout(1500);
    await shot(pageM, '14-mobile-empty').catch(() => undefined);
    try {
      await pageM.getByRole('button', { name: /Find safest route/i }).click({ timeout: 10_000 });
      await pageM.waitForTimeout(600);
      await shot(pageM, '15-mobile-validation');
    } catch (err) {
      console.warn('mobile validation shot failed:', String(err).slice(0, 200));
      measurements.mobileValidationError = String(err).slice(0, 200);
    }
    await fillExampleAndSubmit(pageM);
    await pageM.waitForTimeout(2500);
    await shot(pageM, '10-mobile-result');
    try {
      await setSlider(pageM, 24);
      await pageM.waitForTimeout(700);
      await pageM.locator('input.fc-slider').focus({ timeout: 10_000 });
      await shot(pageM, '16-mobile-dock');
    } catch (err) {
      console.warn('mobile dock shot failed:', String(err).slice(0, 200));
      measurements.mobileDockError = String(err).slice(0, 200);
    }
    await ctxM.close();
  } catch (err) {
    console.warn('mobile section failed:', String(err).slice(0, 300));
    measurements.mobileSectionError = String(err).slice(0, 300);
  }

  await browser.close();
  saveMeasurements();
  console.log('measurements:', JSON.stringify(measurements, null, 2));
  console.log('done ->', outDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
