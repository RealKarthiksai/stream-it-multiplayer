// Renders the look boards in design/look to design/look/out: 12 frames plus sheet.png.
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import QRCode from 'qrcode';
import { JOIN_URL } from '../design/look/common.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const lookDir = join(root, 'design', 'look');
const modulesDir = join(root, 'node_modules');
const outDir = join(lookDir, 'out');

const BOARDS = ['a', 'b', 'c'];
const FRAMES = {
  lobby: { width: 1366, height: 768 },
  brawl: { width: 1366, height: 768 },
  phone: { width: 390, height: 844 },
  secret: { width: 390, height: 844 },
};
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.glb': 'model/gltf-binary',
};

function resolveFile(pathname) {
  const [base, rel] = pathname.startsWith('/nm/')
    ? [modulesDir, pathname.slice('/nm/'.length)]
    : [lookDir, pathname.slice(1)];
  const file = normalize(join(base, rel));
  return file.startsWith(base + sep) ? file : null;
}

async function handle(req, res) {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/qr.svg') {
      const svg = await QRCode.toString(JOIN_URL, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
      res.writeHead(200, { 'content-type': MIME['.svg'] });
      res.end(svg);
      return;
    }
    const file = resolveFile(pathname);
    if (!file) throw new Error(`outside served folders: ${pathname}`);
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch (err) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(err.message);
  }
}

async function open(browser, url, viewport, deviceScaleFactor = 1) {
  const page = await browser.newPage({ viewport, deviceScaleFactor });
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) problems.push(`${r.status()} ${r.url()}`);
  });
  await page.goto(url);
  await page
    .waitForFunction(() => window.__ready === true, null, { timeout: 60_000 })
    .catch((e) => problems.push(e.message));
  await page.evaluate(() => document.fonts.ready);
  if (problems.length) throw new Error(`${url}\n${problems.join('\n')}`);
  return page;
}

// Runs in the page: text cut by its own box, or leaving its frame, or overlapping other text, fails the run.
function findTextProblems(frameId) {
  const frame = document.getElementById(frameId);
  const bounds = frame.getBoundingClientRect();
  const labels = [...frame.querySelectorAll('*')]
    .filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.data.trim()))
    .map((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return { el, text: el.textContent.trim().slice(0, 40), r: range.getBoundingClientRect() };
    });
  const problems = [];
  for (const { el, text, r } of labels) {
    const left = r.left < bounds.left || r.top < bounds.top;
    const right = r.right > bounds.right + 0.5 || r.bottom > bounds.bottom + 0.5;
    if (left || right) problems.push(`outside frame: ${text}`);
    const sized = el instanceof HTMLElement && getComputedStyle(el).display !== 'inline';
    if (sized && el.scrollWidth > el.clientWidth + 1) problems.push(`cut: ${text}`);
  }
  for (const [i, a] of labels.entries()) {
    for (const b of labels.slice(i + 1)) {
      if (a.el.contains(b.el)) continue;
      const x = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
      const y = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
      // Line boxes are taller than their glyphs, so a few px of vertical contact is not an overlap.
      if (x > 2 && y > 10) problems.push(`overlap: ${a.text} / ${b.text}`);
    }
  }
  return problems;
}

const server = createServer(handle);
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  await mkdir(outDir, { recursive: true });
  browser = await chromium.launch({ channel: 'chrome' });
  for (const board of BOARDS) {
    const page = await open(browser, `${origin}/${board}.html`, FRAMES.lobby);
    for (const [frame, size] of Object.entries(FRAMES)) {
      await page.setViewportSize(size);
      const problems = await page.evaluate(findTextProblems, frame);
      await page.locator(`#${frame}`).screenshot({ path: join(outDir, `${board}-${frame}.png`) });
      for (const problem of problems) {
        console.error(`${board}-${frame}: ${problem}`);
        process.exitCode = 1;
      }
      console.log(`${board}-${frame}.png`);
    }
    await page.close();
  }
  const sheet = await open(browser, `${origin}/index.html`, { width: 2240, height: 1200 }, 2);
  await sheet.screenshot({ path: join(outDir, 'sheet.png'), fullPage: true });
  console.log('sheet.png');
} finally {
  await browser?.close();
  server.close();
}
