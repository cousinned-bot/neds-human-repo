// Shared by tests/run.mjs and tests/render.mjs: starts the static server and a
// headless Chrome on the editor, and cleans both up (only our own processes).
//
// Browser resource controls
//  - The browser renders on the graphics card by default (CC_GL=d3d11). Software
//    rendering cost about one CPU core per browser and far more while drawing;
//    CC_GL=swiftshader restores it. Chrome still falls back to software rendering
//    by itself on a machine without a usable graphics card.
//  - At most CC_MAX_BROWSERS (default 6) test browsers run at once on this
//    machine, across all checkouts. A further one waits for a free slot.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from '../tools/serve.mjs';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH, process.env.CC_CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

// One file per slot in a folder every job on this machine shares (the home
// folder, because jobs are started with different TEMP folders). The file holds
// the process id of its owner; a slot whose owner is gone is taken over.
const SLOT_DIR = process.env.CC_SLOT_DIR || path.join(os.homedir(), '.cc-test-browser-slots');
const SLOT_STALE_MS = 3 * 3600 * 1000;   // nothing legitimate holds a browser this long
const SLOT_WAIT_MAX_MS = 45 * 60 * 1000; // then start anyway rather than hang a job
const held = new Set();

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function releaseSlot(file) {
  if (!file || !held.has(file)) return;
  held.delete(file);
  try { fs.unlinkSync(file); } catch { /* already gone */ }
}
process.on('exit', () => { for (const f of [...held]) releaseSlot(f); });

async function acquireSlot() {
  const max = Math.max(1, parseInt(process.env.CC_MAX_BROWSERS || '6', 10) || 6);
  fs.mkdirSync(SLOT_DIR, { recursive: true });
  const t0 = Date.now();
  let told = false;
  for (;;) {
    for (let i = 0; i < max; i++) {
      const file = path.join(SLOT_DIR, `slot-${i}`);
      try {
        const fd = fs.openSync(file, 'wx');
        fs.writeSync(fd, String(process.pid));
        fs.closeSync(fd);
        held.add(file);
        return file;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        let pid = NaN, age = 0;
        try { pid = parseInt(fs.readFileSync(file, 'utf8'), 10); } catch { /* being written */ }
        try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { /* just removed */ }
        const stale = Number.isFinite(pid) ? (!alive(pid) || age > SLOT_STALE_MS) : age > 60000;
        if (stale) { try { fs.unlinkSync(file); } catch { /* someone else took it over */ } }
      }
    }
    if (Date.now() - t0 > SLOT_WAIT_MAX_MS) {
      console.error('[harness] no free test-browser slot after 45 minutes; starting anyway');
      return null;
    }
    if (!told) { console.error(`[harness] waiting for a free test-browser slot (at most ${max} at once)`); told = true; }
    await new Promise((r) => setTimeout(r, 2000 + Math.floor(Math.random() * 1000)));
  }
}

export async function openEditor({ width = 1280, height = 900, query = '' } = {}) {
  const { chromium } = createRequire(process.env.CC_DEPS ? path.resolve(process.env.CC_DEPS, 'package.json') : import.meta.url)('playwright-core');
  const exe = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
  if (!exe) throw new Error('Chrome not found; set CHROME_PATH');
  const slot = await acquireSlot();
  let server, url, browser;
  try {
    ({ server, url } = await startServer(0));
    const gl = process.env.CC_GL || 'd3d11';
    browser = await chromium.launch({
      executablePath: exe, headless: true,
      args: [`--use-angle=${gl}`, '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
    });
  } catch (e) {
    releaseSlot(slot);
    if (server) server.close();
    throw e;
  }
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e && e.stack || e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(url + (query ? `?${query}` : ''));
  await page.evaluate(() => window.ccReady);
  const close = async () => {
    try { await browser.close(); await new Promise((r) => server.close(r)); } finally { releaseSlot(slot); }
  };
  return { page, browser, url, errors, close };
}
