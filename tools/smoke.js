#!/usr/bin/env node
/* Boots the real app in a headless browser and drives it.
 *
 * The content linter checks the decks and test-lib checks the pure logic; this
 * checks that the app still starts, that the map and every screen render, that
 * a mission can be played to the end — and that each kind of screen behaves
 * the way its kind is supposed to.
 *
 * That last one is the load-bearing check, and it is two rules rather than
 * one. The page itself never scrolls, anywhere: the strip and the dock cannot
 * be scrolled away from. A card being answered *fits* — no scrollbar and
 * nothing hidden, because hunting for the rest of a question is not a thing to
 * ask of somebody mid-retrieval. A reference screen scrolls, like the document
 * it is.
 *
 * The fit rule is the fragile one: a single overlong explanation or a slightly
 * shorter phone breaks it, and nothing else in the repo would notice.
 *
 * It serves the repo itself, so it exercises exactly what gets deployed.
 *
 * Run: npm run smoke   (needs: npx playwright install chromium)
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const REGIONS = [
  "Los Cimientos", "La Fragua", "El Oído", "Los Verbos", "El Pasado", "Los Atajos",
  "El Subjuntivo", "El o La", "La Calle", "La Plática", "La Arena",
];
const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".png": "image/png",
};

/* Viewports the layout has to survive: a desktop window, a tall phone, and a
   small phone, which is where a screen runs out of room first. */
const SIZES = [
  { name: "desktop", width: 1000, height: 1200 },
  { name: "phone", width: 390, height: 844 },
  { name: "small phone", width: 360, height: 640 },
  /* Narrower than any phone sold, which is the point: it is where a row of
     three fixed-width things starts hanging over the side, and a browser
     window can be dragged to any width at all. */
  { name: "very narrow", width: 280, height: 600 },
  { name: "phone, landscape", width: 740, height: 360 },
];

function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split("?")[0]).replace(/^\/+/, "") || "index.html";
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end("not found"); return;
    }
    res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, () => ok({ server, port: server.address().port })));
}

let failures = 0;
const fail = (msg) => { console.error("  ✗ " + msg); failures++; };
const pass = (msg) => console.log("  ✓ " + msg);

/* The webfont is blocked everywhere in this harness, so every machine measures
   the same thing.
 *
 * It is not cosmetic. Whether Plus Jakarta Sans loads changes line heights by
 * a pixel or two, and the fit checks are answered in pixels — which is how a
 * results screen that fits on a laptop came to clip 2px in CI. Blocking it
 * also measures the more conservative case: the fallback stack is what a
 * first, offline visit actually gets. */
async function noWebfont(context) {
  await context.route("**://fonts.googleapis.com/**", (r) => r.abort());
  await context.route("**://fonts.gstatic.com/**", (r) => r.abort());
}

/* A save with every region opened, so the parts of the app that live behind
   progression can be reached without playing through to them.

   Every region has its first two missions cleared, which is what opens the
   next region and opens sudden death. Only El o La also has sudden death
   cleared, so its boss is reachable — everywhere else sudden death is open and
   *not* yet cleared, which is what makes "losing does not clear it" a question
   with an answer. */
const STAGES = ["recon", "signature", "sudden", "boss"];
const cleared = (n) => ({ stages: Object.fromEntries(STAGES.slice(0, n).map((s) => [s, { cleared: true, best: 1, runs: 1 }])) });
const UNLOCKED = JSON.stringify({
  scores: {}, items: {}, reviews: {},
  game: {
    xp: 0,
    today: { key: "2000-01-01", xp: 0, due: 0, answers: 0, missions: 0, flawless: 0, boss: 0, combo: 0, ear: 0, forge: 0, goalMet: false },
    streak: { count: 0, best: 0, last: null, freezes: 1 },
    regions: Object.fromEntries(
      ["rules", "suffix", "sound", "verbs", "past", "periphrasis", "subjunctive", "gender", "mexicanismos", "connectors", "arena"]
        .map((id) => [id, cleared(id === "gender" ? 3 : 2)]),
    ),
    badges: [], intro: false, settings: { motion: "full", sound: false, haptics: false },
  },
});

function luminance(color) {
  const rgb = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(color);
  if (!rgb) throw new Error(`expected an opaque sRGB color, got ${color}`);
  const [r, g, b] = rgb.slice(1).map((value) => {
    const channel = Number(value) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(color, background) {
  const a = luminance(color), b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function onSolidBackground(el) {
  for (let layer = el; layer; layer = layer.parentElement) {
    const { backgroundColor, backgroundImage } = getComputedStyle(layer);
    if (backgroundImage !== 'none') throw new Error('the text has a non-solid background');
    if (backgroundColor !== 'rgba(0, 0, 0, 0)') return [getComputedStyle(el).color, backgroundColor];
  }
  throw new Error('the text has no opaque backing color');
}

/* Rule one, everywhere: the frame does not move. The strip and the dock are
   fixed furniture, and a page that scrolls would carry them off. */
async function assertPageFixed(page, where) {
  const bad = await page.evaluate(() => {
    const out = [];
    const doc = document.documentElement;
    if (doc.scrollHeight > doc.clientHeight + 1) out.push(`the page is ${doc.scrollHeight - doc.clientHeight}px taller than the window`);
    if (doc.scrollWidth > doc.clientWidth + 1) out.push(`the page is ${doc.scrollWidth - doc.clientWidth}px wider than the window`);
    if (document.body.scrollHeight > document.body.clientHeight + 1) out.push("the body overflows");
    return out;
  });
  for (const problem of bad) fail(`${where}: ${problem}`);
  return bad.length === 0;
}

/* Wait for the entrance animations to land before measuring anything.
 *
 * A card arrives with `transform: translateY(10px)`, and a transform counts
 * towards its parent's scrollable overflow — so a screen measured two thirds
 * of the way through its own animation reports a couple of pixels of overflow
 * that will not exist a moment later. That is how a results screen with 1000px
 * of room to spare came to "clip 2px" on a slower machine.
 *
 * Infinite animations are skipped, or this would wait forever on the pulsing
 * play button. */
async function settled(page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect && a.effect.getTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => {})),
    ),
  ).catch(() => {});
}

/* Rule two, on a card: everything the question needs is on screen at once.
   Checked as "nothing is clipped", which catches both a scrollbar and the
   quieter failure — content cut off by `overflow: hidden` with no way to
   reach it at all.

   Only elements that actually clip are asked. An element whose overflow is
   visible does not hide anything by overflowing: the blank in a fill-in
   prompt is an inline-block whose underline sits a couple of pixels below the
   line box, and it is painted in full. Flagging that reports a layout fact as
   a lost sentence. */
async function assertCardFits(page, where) {
  await settled(page);
  const bad = await page.evaluate(() => {
    const out = [];
    const card = document.querySelector(".mission");
    if (!card) return ["no card on screen"];
    for (const el of [card, ...card.querySelectorAll("*")]) {
      if (el.closest(".tablewrap")) continue; // a wide table scrolls sideways on purpose
      const style = getComputedStyle(el);
      /* Answered cards can scroll vertically when their content does not fit. */
      const answeredBody = el.classList.contains("mission-body") && card.dataset.answered === "true" && style.overflowY === "auto";
      const clipsY = style.overflowY !== "visible" && !answeredBody;
      const clipsX = style.overflowX !== "visible";
      if (clipsY && el.scrollHeight - el.clientHeight > 1 && el.clientHeight > 0) {
        out.push(`${el.className || el.tagName} clips ${el.scrollHeight - el.clientHeight}px off the bottom`);
      }
      /* An ellipsis is not an accident. A chip that says "el año pasado fu…"
         has been shortened on purpose and carries the whole string in its
         title; the failure this check is for is text that was cut off with
         nothing to say so. */
      const elided = style.textOverflow === "ellipsis";
      if (clipsX && !elided && el.scrollWidth - el.clientWidth > 1 && el.clientWidth > 0) {
        out.push(`${el.className || el.tagName} clips ${el.scrollWidth - el.clientWidth}px off the side`);
      }
    }

    /* Sideways, the clipping test is not enough. An element can hang over the
       edge of the card with `overflow: visible` all the way up, and still be
       cut off — by the app frame, which clips everything and has no scrollbar
       to get it back with. So this asks the question geometrically instead:
       is anything sticking out past the card's own edges? */
    const box = card.getBoundingClientRect();
    for (const el of card.querySelectorAll("*")) {
      if (el.closest(".tablewrap")) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.right > box.right + 1 || r.left < box.left - 1) {
        out.push(`${el.className || el.tagName} hangs ${Math.round(Math.max(r.right - box.right, box.left - r.left))}px over the side`);
      }
    }
    return out.slice(0, 3);
  });
  for (const problem of bad) fail(`${where}: ${problem}`);
  return bad.length === 0;
}

/* Rule three, on a reference screen: content longer than the screen is
   reachable by scrolling, and reaching the bottom actually gets there. */
async function assertScrolls(page, where) {
  const box = await page.$(".scroll-box");
  if (!box) { fail(`${where}: no scroller`); return false; }
  const room = await box.evaluate((e) => e.scrollHeight - e.clientHeight);
  if (room <= 2) return true; // it all fits, which is fine
  await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
  await page.waitForTimeout(180);
  const reached = await box.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop < 2);
  if (!reached) { fail(`${where}: could not scroll to the bottom of ${room}px of content`); return false; }
  await box.evaluate((e) => { e.scrollTop = 0; });
  return true;
}

(async () => {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    console.error("playwright is not installed — run: npm install && npx playwright install chromium");
    process.exit(1);
  }

  const { server, port } = await serve();
  const base = `http://127.0.0.1:${port}`;
  const launch = process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {};
  const browser = await chromium.launch(launch);
  const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
  await noWebfont(page.context());

  const errors = [];
  page.on("pageerror", (e) => errors.push("uncaught: " + e.message));
  // the font stylesheet is remote; a sandbox with no network is not a failure,
  // and the message text does not name the URL, so match on the location
  const remoteFont = (m) => /fonts\.(googleapis|gstatic)\.com/.test((m.location() || {}).url || "");
  page.on("console", (m) => {
    if (m.type() === "error" && !remoteFont(m)) errors.push("console: " + m.text());
  });

  await page.goto(base + "/index.html", { waitUntil: "load" });

  /* A first run explains itself before it shows anything else. The map is a
     grid of glyphs, so without this the app opens saying nothing at all. */
  await page.waitForSelector(".intro-screen", { timeout: 15000 });
  {
    const pitch = await page.$eval(".intro", (e) => e.textContent).catch(() => "");
    if (!/palabras/.test(pitch)) fail("the first run does not say what the app is");
    else pass("a first run explains itself");
    await assertPageFixed(page, "the intro");
    await page.click('.intro-foot button:has-text("Look around")');
    await page.waitForSelector(".map-screen .node", { timeout: 5000 });
  }

  /* The short intro must explain both routes without hiding Start here. */
  {
    const context = await browser.newContext({ viewport: { width: 568, height: 320 } });
    await noWebfont(context);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const route = tab.locator('.intro-point').first();
    const copy = await route.innerText();
    if (!/Clear two different missions in a region to open the next one\./.test(copy) ||
        !/To open La Arena, clear two missions in each of any four regions\./.test(copy)) {
      fail('the intro does not distinguish the route from La Arena');
    } else {
      await route.scrollIntoViewIfNeeded();
      const readable = await route.evaluate((el) => {
        const bounds = el.getBoundingClientRect();
        const scroll = el.closest('.scroll-box').getBoundingClientRect();
        return bounds.top >= scroll.top - 1 && bounds.bottom <= scroll.bottom + 1;
      });
      if (!readable) fail('the unlock explanation cannot be read in the short intro');
      else pass('the short intro distinguishes the route from La Arena');
    }
    await assertPageFixed(tab, 'the short intro');
    await tab.getByRole('button', { name: 'Start here', exact: true }).click();
    await tab.getByRole('heading', { name: 'Los Cimientos', exact: true }).waitFor();
    pass('Start here remains reachable in the short intro');
    await context.close();
  }

  /* the decks the app actually loaded */
  const deckCount = await page.evaluate(() => Object.keys(window.MX || {}).length);
  if (deckCount < 20) fail(`only ${deckCount} decks reached the app`); else pass(`${deckCount} decks loaded`);

  const reactKeys = await page.evaluate(() => Object.keys(window.__MX_REACT || {}));
  if (!reactKeys.includes("react") || !reactKeys.includes("dom")) fail("vendor/react.js did not expose window.__MX_REACT");
  else pass("React came from the vendor bundle");

  /* the map: every region present, and only the first one open on a fresh save */
  const labels = await page.$$eval(".node-label", (els) => els.map((e) => e.textContent.trim()));
  for (const region of REGIONS) if (!labels.includes(region)) fail(`region missing from the map: ${region}`);
  if (labels.length === REGIONS.length) pass(`all ${REGIONS.length} regions on the map`);

  const openCount = await page.$$eval(".node", (els) => els.filter((e) => !e.disabled).length);
  if (openCount !== 1) fail(`a fresh save opens ${openCount} regions; it should open exactly one`);
  else pass("a fresh save opens exactly one region");

  /* The fixed map must fit above the dock, including its final row of labels. */
  for (const [width, height] of [[568, 320], [740, 360], [360, 740]]) {
    await page.setViewportSize({ width, height });
    const layout = await page.evaluate(() => {
      const dockTop = document.querySelector('.dock').getBoundingClientRect().top;
      const mapLabels = [...document.querySelectorAll('.map-screen .node-label')];
      const nodes = [...document.querySelectorAll('.map-screen .node-disc')].map((node) => node.getBoundingClientRect());
      const dock = [], rows = [];
      for (const label of mapLabels) {
        const { top, right, bottom, left } = label.getBoundingClientRect();
        if (bottom > dockTop + 0.5) dock.push(label.textContent.trim());
        if (nodes.some((node) => left < node.right && right > node.left && top < node.bottom && bottom > node.top + 0.5)) {
          rows.push(label.textContent.trim());
        }
      }
      return { count: mapLabels.length, dock, rows };
    });
    if (layout.count !== REGIONS.length) fail(`map is missing labels at ${width}×${height}`);
    if (layout.dock.length) fail(`map labels overlap the dock at ${width}×${height}: ${layout.dock.join(', ')}`);
    if (layout.rows.length) fail(`map labels overlap region buttons at ${width}×${height}: ${layout.rows.join(', ')}`);
    if (layout.count === REGIONS.length && !layout.dock.length && !layout.rows.length) {
      pass(`all map labels clear the dock and region buttons at ${width}×${height}`);
    }
  }
  /* The map explains the next ordinary gate and updates it when a region opens. */
  for (const count of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, hasTouch: true });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.regions = { rules: cleared(count) };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.locator('.map-screen').waitFor();
    const help = tab.getByRole('button', { name: 'Unlock help', exact: true });
    const dialog = tab.getByRole('dialog', { name: 'Unlock help', exact: true });
    const previous = count === 1 ? 'Los Cimientos' : 'La Fragua';
    const next = count === 1 ? 'La Fragua' : 'El Oído';
    const firstLocked = tab.getByRole('button', { name: `${next} is locked`, exact: true });
    const rule = `To unlock ${next}, clear 2 missions in ${previous}.`;
    const hint = tab.getByText(rule, { exact: true });
    if (!await help.count() || !await firstLocked.isDisabled() ||
        await firstLocked.getAttribute('aria-describedby') !== 'route-unlock-hint' || await hint.count() !== 1) {
      fail(`Ruta does not explain how to unlock ${next}`);
      await context.close();
      continue;
    }
    if (count === 1) await help.tap();
    else {
      const forge = tab.getByRole('button', { name: /^La Fragua,/ });
      if (!await forge.isEnabled() || await forge.getAttribute('aria-describedby') ||
          await tab.getByText('To unlock La Fragua, clear 2 missions in Los Cimientos.', { exact: true }).count()) {
        fail('Ruta still describes La Fragua as locked after two clearances');
      }
      await forge.focus();
      await tab.keyboard.press('Tab');
      if (!await help.evaluate((el) => el === document.activeElement)) fail('the unlock help is not next in the map Tab order');
      await tab.keyboard.press('Enter');
    }
    await dialog.waitFor();
    if (!await hint.isVisible() || !await dialog.getByText('Clear 2 missions in each of any 4 regions.', { exact: true }).isVisible()) {
      fail('ordinary and Arena unlock requirements are not separate in Unlock help');
    } else pass(`Ruta shows the ${next} requirement after ${count} Los Cimientos clearance(s)`);
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (count === 2 && !await help.evaluate((el) => el === document.activeElement)) fail('dismissing unlock help does not return focus');
    await assertPageFixed(tab, 'the route unlock requirement');
    await context.close();
  }

  /* The last map row explains the Arena gate without opening it early. */
  for (const clearedInVerbs of [1, 2]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, hasTouch: true });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.regions = { rules: cleared(2), suffix: cleared(2), sound: cleared(2), verbs: cleared(clearedInVerbs) };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.locator('.map-screen').waitFor();
    const help = tab.getByRole('button', { name: 'Unlock help', exact: true });
    if (clearedInVerbs === 1) {
      const arena = tab.getByRole('button', { name: 'La Arena is locked', exact: true });
      const dialog = tab.getByRole('dialog', { name: 'Unlock help', exact: true });
      const hint = tab.getByText('Clear 2 missions in each of any 4 regions.', { exact: true });
      if (!await arena.isDisabled() || !await help.isVisible() ||
          await arena.getAttribute('aria-describedby') !== await hint.getAttribute('id')) fail('the locked Arena does not expose its map requirement');
      for (const [width, height, scale] of [[280, 600, 100], [280, 600, 200], [568, 320, 200]]) {
        await tab.setViewportSize({ width, height });
        await tab.evaluate((pct) => { document.documentElement.style.fontSize = `${pct}%`; }, scale);
        const fits = await help.evaluate((el) => {
          const text = el.getBoundingClientRect();
          const map = el.closest('.map-wrap').getBoundingClientRect();
          const dock = document.querySelector('.dock').getBoundingClientRect();
          return text.left >= map.left && text.right <= map.right && text.top >= map.top && text.bottom <= Math.min(map.bottom, dock.top) &&
            [...document.querySelectorAll('.map-screen .node')].every((node) => {
              const b = node.getBoundingClientRect();
              return text.right <= b.left || text.left >= b.right || text.bottom <= b.top || text.top >= b.bottom;
            });
        });
        if (!fits) fail(`Arena help overlaps the map controls or clips at ${width}×${height} and ${scale}% text`);
        if (scale === 100) await help.tap();
        else {
          await tab.getByRole('button', { name: /^Los Cimientos,/ }).focus();
          for (let n = 0; n < 12 && !await help.evaluate((el) => el === document.activeElement); n++) await tab.keyboard.press('Tab');
          if (!await help.evaluate((el) => el === document.activeElement)) throw new Error('Arena help is not reachable with Tab');
          await tab.keyboard.press('Enter');
        }
        await dialog.waitFor();
        const readsFromStart = await dialog.evaluate((el) => {
          const heading = el.querySelector('h2');
          const rule = el.querySelector('#route-unlock-hint');
          const frame = el.getBoundingClientRect();
          const start = rule.getBoundingClientRect().top;
          return document.activeElement === heading && el.scrollTop === 0 && start >= frame.top && start < frame.bottom;
        });
        if (!readsFromStart) fail('Unlock help does not open at the start of the ordinary rule');
        await tab.keyboard.press('Tab');
        const close = dialog.getByRole('button', { name: 'Close', exact: true });
        const ruleFits = await hint.evaluate((el) => {
          const text = el.getBoundingClientRect();
          const box = el.closest('dialog').getBoundingClientRect();
          return text.top >= box.top && text.bottom <= box.bottom && text.left >= box.left && text.right <= box.right;
        });
        if (!ruleFits || !await close.evaluate((el) => el === document.activeElement)) fail('Tab in Unlock help does not reach Close or reveal the Arena rule');
        if (scale === 100) await close.tap();
        else await tab.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        if (scale === 200 && !await help.evaluate((el) => el === document.activeElement)) fail('closing Arena help does not restore keyboard focus');
        else if (fits) pass(`Arena help works at ${width}×${height} and ${scale}% text`);
      }
      await assertPageFixed(tab, 'the map with the Arena requirement');
    } else {
      if (await help.count() !== 1 || await tab.locator('#arena-unlock-hint').count()) {
        fail('the open Arena still shows its unlock requirement or blocks ordinary unlock help');
      }
      await tab.getByRole('button', { name: /^La Arena,/ }).tap();
      await tab.getByRole('heading', { name: 'La Arena', exact: true }).waitFor();
      pass('the Arena opens after a fourth region meets the requirement');
    }
    await context.close();
  }
  await page.setViewportSize({ width: 900, height: 780 });
  const firstNode = page.getByRole('button', { name: /^Los Cimientos,/ });
  const lockedNode = page.getByRole('button', { name: 'Los Atajos is locked', exact: true });
  const clickMapPart = async (part) => {
    const box = await part.boundingBox();
    if (!box) throw new Error('missing map target');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  };
  if (!await lockedNode.isDisabled()) fail('the map no longer disables locked regions');
  await clickMapPart(lockedNode.locator('.node-label'));
  if (!await page.locator('.map-screen').count()) fail('clicking a locked region label opens a region');
  else pass('clicking a locked region label stays on the map');
  for (const target of ['name', 'icon', 'Enter']) {
    if (target === 'Enter') {
      const help = page.getByRole('button', { name: 'Unlock help', exact: true });
      const route = page.getByRole('button', { name: 'Ruta — The road', exact: true });
      const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
      await firstNode.focus();
      await page.keyboard.press('Tab');
      const forwardHelp = await focused(help);
      await page.keyboard.press('Tab');
      const dockFocused = await focused(route);
      await page.keyboard.press('Shift+Tab');
      const reverseHelp = await focused(help);
      await page.keyboard.press('Shift+Tab');
      if (!forwardHelp || !dockFocused || !reverseHelp || !await focused(firstNode)) fail('the map tab order does not skip locked regions and include Unlock help');
      else pass('Tab moves between the open region, Unlock help, and the dock in both directions');
      await page.keyboard.press('Enter');
    } else await clickMapPart(firstNode.locator(target === 'name' ? '.node-label' : '.node-disc'));
    if (!await page.locator('.region-screen').getByRole('heading', { name: 'Los Cimientos', exact: true }).count()) fail(`Los Cimientos does not open through its ${target}`);
    else {
      pass(`Los Cimientos opens through its ${target}`);
      await page.getByRole('button', { name: 'Back to the map', exact: true }).click();
    }
  }
  await page.setViewportSize({ width: 1000, height: 1200 });

  /* Returning from a later region restores its place in the map Tab order. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const active = (locator) => locator.evaluate((el) => el === document.activeElement);
    const forge = tab.getByRole('button', { name: /^La Fragua,/ });
    const ear = tab.getByRole('button', { name: /^El Oído,/ });
    const forgeHeading = tab.getByRole('heading', { name: 'La Fragua', exact: true });
    const back = tab.getByRole('button', { name: 'Back to the map', exact: true });
    await forge.focus();
    await tab.keyboard.press('Enter');
    await forgeHeading.waitFor();
    await back.press('Enter');
    await forge.waitFor();
    if (!await active(forge)) fail('Back to the map does not restore focus to La Fragua');
    else pass('Back to the map restores focus to the region just left');
    await tab.keyboard.press('Tab');
    if (!await active(ear)) fail('Tab after map return does not continue to the next region');
    await tab.keyboard.press('Shift+Tab');
    if (!await active(forge)) fail('Shift+Tab does not return to La Fragua');
    await forge.press('Enter');
    await forgeHeading.waitFor();
    await back.press('Enter');
    await forge.waitFor();
    if (await active(forge)) {
      await tab.keyboard.press('Enter');
      await forgeHeading.waitFor();
      pass('Enter immediately after map return opens the same region again');
    } else fail('the restored map node cannot open the region immediately');
    const today = tab.getByRole('button', { name: 'Hoy — Today', exact: true });
    const route = tab.getByRole('button', { name: 'Ruta — The road', exact: true });
    await today.press('Enter');
    await route.press('Enter');
    await forge.waitFor();
    if (!await active(route)) fail('a normal Ruta dock visit steals focus from the dock');
    else pass('normal Ruta dock visits keep focus on the dock');
    await assertPageFixed(tab, 'Ruta after returning from a region at 280×600');
    await context.close();
  }

  /* A two-chapter Codex reaches a boundary in one step. Do not take focus
     when a footer control activates without holding it. */
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    await tab.click('.codex-link');
    const rail = tab.locator('.rail-chip');
    const footer = tab.locator('.codex .screen-foot');
    const next = footer.getByRole('button', { name: 'Next ›', exact: true });
    const back = footer.getByRole('button', { name: '‹ Back', exact: true });
    const heading = tab.locator('.codex .screen-title h2');
    await rail.first().focus();
    if (await rail.count() !== 2) fail('the two-chapter Codex fixture does not have two chapters');
    await next.evaluate((el) => el.click());
    if (!await next.isDisabled() || !await rail.first().evaluate((el) => document.activeElement === el)) {
      fail('an unfocused Codex footer activation steals focus or does not reach the boundary');
    } else pass('an unfocused Codex footer activation keeps focus on the rail');
    await back.focus();
    await tab.keyboard.press('Space');
    if (!await back.isDisabled() || !await heading.evaluate((el) => document.activeElement === el)) {
      fail('Space does not focus the new title at the two-chapter boundary');
    } else pass('Space focuses the new title at the two-chapter boundary');
    await context.close();
  }

  /* The ring should paint only progress that the node reports as nonzero. */
  for (const hasMastery of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light' });
    await noWebfont(context);
    if (hasMastery) {
      const save = JSON.parse(UNLOCKED);
      const now = Date.now();
      save.items['rul:sfx:-tion'] = { right: 2, wrong: 0, streak: 2, ease: 2.4, interval: 8, due: now + 86_400_000, last: now, lapses: 0 };
      await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    }
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    if (!hasMastery) await tab.getByRole('button', { name: 'Look around first', exact: true }).click();
    const cases = hasMastery
      ? [['Los Cimientos', 1], ['La Arena', 0]] // One held card rounds to zero in the larger mixed deck.
      : [['Los Cimientos', 0]];
    for (const theme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: theme });
      await tab.locator(`.app[data-theme="${theme}"]`).waitFor();
      for (const [region, percent] of cases) {
        const node = tab.getByRole('button', { name: new RegExp(`^${region},`) });
        const ring = await node.evaluate((el) => {
          const track = getComputedStyle(el.querySelector('.node-track'));
          const fill = el.querySelector('.node-fill');
          return {
            label: el.getAttribute('aria-label'),
            track: track.visibility === 'visible' && track.stroke !== 'none' && parseFloat(track.strokeWidth) > 0,
            fill: getComputedStyle(fill).visibility === 'visible',
            dash: fill.getAttribute('stroke-dasharray'),
          };
        });
        if (!ring.track || !ring.label.includes(` ${percent} per cent held`) ||
            ring.fill !== (percent > 0) || ring.dash !== `${percent} 100`) {
          fail(`${region} ring does not match ${percent}% mastery in ${theme} mode`);
        } else pass(`${region} ring matches ${percent}% mastery in ${theme} mode`);
      }
    }
    await context.close();
  }

  /* Lab toggle state must be available to keyboard and assistive technology. */
  await page.click('.dock-btn[aria-label^="Lab"]');
  await page.waitForSelector('.lab-screen .switch');
  for (const label of ['Motion', 'Game sounds', 'Haptics']) {
    const toggle = page.getByRole('button', { name: label, exact: true });
    const before = await toggle.getAttribute('aria-pressed');
    if (!['true', 'false'].includes(before)) { fail(`${label} does not expose its toggle state`); continue; }
    await toggle.focus();
    await page.keyboard.press('Space');
    const after = await toggle.getAttribute('aria-pressed');
    if (after === before || after !== await toggle.getAttribute('data-on')) fail(`${label} does not update its exposed state`);
    else pass(`${label} exposes its state and toggles by keyboard`);
    await page.keyboard.press('Enter');
    if (await toggle.getAttribute('aria-pressed') !== before) fail(`${label} did not restore its state with Enter`);
  }
  await page.click('.dock-btn[aria-label^="Ruta"]');

  /* Lab reports missing vibration without changing the saved preference. */
  for (const api of ['missing', 'non-callable', 'callable']) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    await context.addInitScript(({ save, api }) => {
      if (!localStorage.getItem('mx-pwa:mx:progress')) localStorage.setItem('mx-pwa:mx:progress', save);
      window.vibrationRequests = [];
      Object.defineProperty(navigator, 'vibrate', { value: api === 'callable' ? (pattern) => {
        window.vibrationRequests.push(pattern);
        return false;
      } : api === 'non-callable' ? true : undefined });
    }, { save: UNLOCKED, api });
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const lab = tab.locator('.dock-btn[aria-label^="Lab"]');
    const haptics = tab.getByRole('button', { name: 'Haptics', exact: true });
    const notice = tab.getByText('Vibration feedback is unavailable in this browser.', { exact: false });
    const unavailable = api !== 'callable';
    await lab.click();
    await haptics.waitFor();
    if (unavailable) {
      if (!await notice.count() || await haptics.getAttribute('aria-describedby') !== await notice.getAttribute('id')) {
        fail(`Lab does not describe unavailable vibration with a ${api} API`);
      } else {
        await notice.scrollIntoViewIfNeeded();
        if (!await notice.isVisible()) fail(`the ${api} vibration notice is not visible`);
        else pass(`Lab describes unavailable vibration with a ${api} API`);
      }
    } else if (await notice.count() || await haptics.getAttribute('aria-describedby')) {
      fail('Lab reports vibration unavailable with a callable API');
    }
    for (const enabled of [true, false]) {
      const beforeToggle = await tab.evaluate(() => window.vibrationRequests.length);
      if (await haptics.getAttribute('aria-pressed') !== String(enabled)) await haptics.press('Space');
      if (await tab.evaluate(() => window.vibrationRequests.length) !== beforeToggle) fail('changing Haptics probes the vibration API');
      await tab.waitForFunction((expected) => JSON.parse(localStorage.getItem('mx-pwa:mx:progress')).game.settings.haptics === expected, enabled);
      await tab.reload();
      await lab.click();
      if (await haptics.getAttribute('aria-pressed') !== String(enabled)) fail(`the ${api} API changes the saved Haptics preference on reload`);
      const before = await tab.evaluate(() => window.vibrationRequests.length);
      if (before !== 0) fail('opening Lab probes the vibration API');
      await tab.click('.dock-btn[aria-label^="Ruta"]');
      await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
      await tab.click('.stage-btn[data-mode="ear"]');
      await tab.getByRole('button', { name: "I don't know", exact: true }).click();
      const requests = await tab.evaluate((count) => window.vibrationRequests.slice(count), before);
      if (!await tab.locator('.verdict-bad').isVisible() || JSON.stringify(requests) !== (enabled && !unavailable ? '[[16,40,16]]' : '[]')) {
        fail(`Haptics ${enabled ? 'on' : 'off'} with a ${api} API does not preserve feedback behavior`);
      } else pass(`Haptics ${enabled ? 'on' : 'off'} with a ${api} API preserves feedback behavior`);
      await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
      await lab.click();
    }
    await assertPageFixed(tab, `the Lab with a ${api} vibration API at 280×600`);
    await context.close();
  }

  /* the rule the layout is built on, on every screen and every size */
  for (const size of SIZES) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await page.waitForTimeout(220);
    let clean = await assertPageFixed(page, `map at ${size.name}`);
    for (const where of ["today", "lab"]) {
      await page.click(`.dock-btn[aria-label^="${where === "today" ? "Hoy" : "Lab"}"]`);
      await page.waitForTimeout(260);
      clean = (await assertPageFixed(page, `${where} at ${size.name}`)) && clean;
    }
    await page.click('.dock-btn[aria-label^="Ruta"]');
    await page.waitForTimeout(200);
    if (clean) pass(`the frame stays put at ${size.name} (${size.width}×${size.height})`);
  }
  await page.setViewportSize({ width: 1000, height: 1200 });
  await page.waitForTimeout(200);

  /* into the first region */
  await page.click(".node:not([disabled])");
  await page.waitForSelector(".region-screen", { timeout: 5000 });
  const stages = await page.$$eval(".stage-btn", (els) => els.length);
  if (stages !== 4) fail(`a region offers ${stages} missions; it should offer 4`);
  else pass("a region offers four missions, escalating");
  const openStages = await page.$$eval(".stage-btn", (els) => els.filter((e) => !e.disabled).length);
  if (openStages !== 1) fail(`${openStages} missions are open before anything is cleared; only the first should be`);
  else pass("only the first mission is open to begin with");

  /* the codex: the reference material the tabs used to hold */
  await page.click(".codex-link");
  await page.waitForSelector(".codex", { timeout: 5000 });
  const chapters = await page.$$eval(".rail-chip", (els) => els.map((e) => e.textContent.trim()));
  if (chapters.length < 2) fail(`the first region's codex has ${chapters.length} chapters`);
  else pass(`the codex opens with ${chapters.length} chapters`);
  /* Named, because the point of the rail is that the structure of a region is
     legible without pressing Next to find out what is in it. */
  if (chapters.some((t) => !t)) fail("a chapter in the rail has no name");
  else if (chapters.length) pass(`  and they are named: ${chapters.slice(0, 3).join(", ")}…`);
  await assertPageFixed(page, "the codex");
  if (chapters.length > 2) {
    await page.setViewportSize({ width: 390, height: 844 });
    const heading = page.locator('.codex .screen-title h2');
    const focused = (locator) => locator.evaluate((el) => document.activeElement === el);
    const status = page.locator('.codex').getByRole('status');
    const readStatus = async () => await status.count() ? await status.textContent() : null;
    const mountedStatus = await status.elementHandles();
    if (mountedStatus.length !== 1 || await readStatus() !== '' ||
        await status.getAttribute('aria-live') !== 'polite' || await status.getAttribute('aria-atomic') !== 'true') {
      fail('the Codex does not start with an empty, mounted polite status');
    }
    for (const [name, delta] of [['Next ›', 1], ['‹ Back', -1]]) {
      const footer = page.locator('.codex .screen-foot');
      const button = footer.getByRole('button', { name, exact: true });
      const end = delta > 0 ? chapters.length - 1 : 0;
      await button.focus();
      for (let i = end === 0 ? chapters.length - 2 : 1; ; i += delta) {
        await page.keyboard.press('Enter');
        const title = await page.locator('.rail-chip').nth(i).getAttribute('title');
        const current = await page.locator('.rail-chip[aria-current="true"]').getAttribute('title');
        if (current !== title || await heading.textContent() !== title) {
          fail(`Codex ${name} did not open chapter ${i + 1}`);
          break;
        }
        if (i === end) {
          if (!await button.isDisabled() || !await focused(heading)) fail(`Codex ${name} does not focus the new chapter title at the boundary`);
          else pass(`Codex ${name} focuses the new chapter title at the boundary`);
          if (await readStatus() !== '') fail(`Codex ${name} does not leave an empty status at the boundary`);
          break;
        }
        if (await readStatus() !== title || !mountedStatus[0] ||
            !await status.evaluate((el, initial) => el === initial, mountedStatus[0])) {
          fail(`Codex ${name} does not expose chapter ${i + 1} in the same polite status`);
        } else pass(`Codex ${name} exposes chapter ${i + 1} in its polite status`);
        if (!await focused(button)) {
          fail(`Codex ${name} loses focus before the boundary`);
          break;
        }
      }
    }
    const lastChip = page.locator('.rail-chip').last();
    const next = page.locator('.codex .screen-foot').getByRole('button', { name: 'Next ›', exact: true });
    await next.press('Enter');
    await lastChip.focus();
    await next.dispatchEvent('click');
    if (await readStatus() !== '' || !await focused(lastChip)) fail('unfocused footer navigation retains a stale status or moves focus');
    await next.press('Enter');
    await lastChip.focus();
    await page.keyboard.press('Enter');
    if (!await focused(lastChip) || await lastChip.getAttribute('aria-current') !== 'true') fail('direct Codex navigation moves focus off the chapter chip');
    else pass('direct Codex navigation keeps focus on the chapter chip');
    if (await readStatus() !== '') fail('direct Codex navigation retains a stale footer status');
    await page.setViewportSize({ width: 1000, height: 1200 });
  }
  await page.getByRole('button', { name: 'Subjunctive recipe', exact: true }).click();
  if (await page.getByRole('button', { name: 'Play tenga', exact: true }).count() !== 1) fail('Codex audio without a custom label does not name its example');
  else pass('Codex audio without a custom label names its example');

  /* A table longer than the screen has to stay reachable — by scrolling, which
     is what a table wants. Asked on a small phone, because that is where the
     content stops fitting; on a desktop window the first entry fits and the
     check would prove nothing. */
  await page.setViewportSize({ width: 360, height: 640 });
  await page.waitForTimeout(320);

  /* Not every chapter is long — a chapter that is one paragraph is a chapter
     that broke where the argument broke, which is the point. Find one with a
     table in it and scroll that. */
  let room = 0;
  let longest = "";
  for (let i = 0; i < chapters.length; i++) {
    await page.click(`.rail-chip >> nth=${i}`);
    await page.waitForTimeout(280);
    const here = await page.$eval(".scroll-box", (e) => e.scrollHeight - e.clientHeight);
    if (here > room) { room = here; longest = chapters[i]; }
  }
  if (room <= 2) fail("no chapter in the first region overflows a small phone, so scrolling was never exercised");
  else pass(`long reference content scrolls ("${longest}", ${room}px below the fold)`);
  if (await assertScrolls(page, "the codex on a small phone")) pass("  and the bottom of it can be reached");
  await assertPageFixed(page, "the codex, scrolled");
  await page.setViewportSize({ width: 1000, height: 1200 });
  await page.waitForTimeout(260);

  await page.click('.icon-btn[aria-label="Back to the region"]');
  await page.waitForSelector(".region-screen", { timeout: 5000 });

  async function checkResultFocus(tab, label) {
    const result = tab.locator('.result');
    const heading = result.getByRole('heading', { level: 2 });
    const score = await result.locator('.ring-l').textContent();
    if (await heading.count() !== 1 || !await heading.evaluate((el, expected) => {
      const description = document.getElementById(el.getAttribute('aria-describedby'));
      return document.activeElement === el && description?.textContent === expected;
    }, score)) fail(`${label} does not focus a results heading with the score`);
    else pass(`${label} focuses the results heading and describes the score`);
  }

  async function checkFirstMissionBadge(tab, earned) {
    await tab.getByRole('button', { name: 'Hoy — Today', exact: true }).click();
    const badge = tab.locator('.badges .badge').filter({ hasText: 'First mission' });
    const status = earned ? 'earned' : 'not yet earned';
    const snapshot = (await badge.ariaSnapshot()).replace(/\s+,/g, ',');
    if (!snapshot.includes(`First mission, ${status}`) || /🏅|◦/.test(snapshot) ||
        await badge.getAttribute('data-on') !== String(earned)) {
      fail(`Today does not expose First mission as ${status} without its decorative icon`);
    } else pass(`Today exposes First mission as ${status}`);
    await tab.getByRole('button', { name: 'Ruta — The road', exact: true }).click();
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
  }

  /* Keyboard entry starts at the question without focusing its editable answer. */
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const active = (locator) => locator.evaluate((el) => el === document.activeElement);
    await tab.goto(base + '/index.html');
    await tab.getByRole('button', { name: /^Los Cimientos,/ }).tap();
    const stage = tab.getByRole('button', { name: /^Reconocimiento/ });
    const size = Number(await stage.locator('.stage-size').textContent());
    const draw = () => tab.evaluate(async (size) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const { buildRound } = await import('./src/lib/srs.js');
      const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
      for (let seed = 1; seed <= 2000; seed++) {
        Math.random = rng(seed);
        const [first, second] = buildRound(poolFor('rules', 'plain'), size, {}, Date.now());
        if (first?.kind === 'type' && /\bending\b/.test(first.sub) && second?.kind === 'type') {
          Math.random = rng(seed);
          return;
        }
      }
      throw new Error('cannot draw two typed Recon cards with a first-card ending glossary link');
    }, size);
    await draw();
    await stage.focus();
    await tab.keyboard.press('Enter');
    const mission = tab.locator('.mission');
    const prompt = mission.locator('.prompt');
    const input = mission.getByRole('textbox', { name: 'Your answer', exact: true });
    const glossary = mission.getByRole('button', { name: 'ending', exact: true });
    await prompt.waitFor();
    if (!await active(prompt)) fail('keyboard entry to Recon does not focus the first question');
    await tab.keyboard.press('Tab');
    if (!await active(glossary)) fail('Tab from the first question does not reach its glossary');
    await tab.keyboard.press('Tab');
    if (!await active(input)) fail('Tab from the first glossary does not reach the answer');
    await input.fill('respuesta');
    await input.press('Enter');
    await mission.getByRole('button', { name: 'Next', exact: true }).focus();
    await tab.keyboard.press('Enter');
    if (!await active(input) || await prompt.getAttribute('tabindex') !== null) {
      fail('Next in Recon does not preserve second-card focus behavior');
    }
    else pass('keyboard Recon entry and Next put focus on the question and second answer, respectively');
    await mission.getByRole('button', { name: 'Leave this mission', exact: true }).tap();
    await draw();
    await stage.tap();
    await prompt.waitFor();
    if (await active(prompt) || await active(input)) fail('touch-only Recon entry moves focus to the question or answer');
    else pass('touch-only Recon entry does not focus the question or answer');

    await mission.getByRole('button', { name: 'Leave this mission', exact: true }).tap();
    await tab.getByRole('button', { name: 'Back to the map', exact: true }).tap();
    await tab.getByRole('button', { name: /^El Oído,/ }).tap();
    const earSize = Number(await stage.locator('.stage-size').textContent());
    await tab.evaluate(async (size) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const { buildRound } = await import('./src/lib/srs.js');
      const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
      window.reconSpeech = 0;
      speechSynthesis.speak = () => { window.reconSpeech++; };
      for (let seed = 1; seed <= 2000; seed++) {
        Math.random = rng(seed);
        if (buildRound(poolFor('sound', 'plain'), size, {}, Date.now())[0]?.listen) {
          Math.random = rng(seed);
          return;
        }
      }
      throw new Error('cannot draw listening Recon');
    }, earSize);
    await stage.focus();
    await tab.keyboard.press('Space');
    const instruction = await mission.locator('.prompt-sub').textContent();
    const listeningQuestion = mission.getByRole('group', { name: instruction, exact: true });
    if (!instruction || await listeningQuestion.count() !== 1 || !await active(listeningQuestion)) {
      fail('keyboard entry to listening Recon does not focus a named question');
    }
    await tab.keyboard.press('Tab');
    if (!await active(mission.getByRole('button', { name: 'Play dictation', exact: true })) ||
        await tab.evaluate(() => window.reconSpeech) !== 0) fail('listening Recon does not reach Play silently');
    else pass('keyboard entry to listening Recon reaches Play without autoplay');
    await context.close();
  }

  /* play a mission to the end: answer, advance, repeat */
  await checkFirstMissionBadge(page, false);
  const stageList = page.locator('.stage-list');
  const recon = stageList.getByRole('button', { name: /^Reconocimiento/ });
  const describedCleared = stageList.getByRole('button', { description: 'Cleared', exact: true });
  if (await describedCleared.count()) fail('a fresh region describes an unfinished mission as Cleared');
  await recon.click();
  await page.waitForSelector(".mission", { timeout: 5000 });
  let answered = 0, finished = false;
  for (let i = 0; i < 60; i++) {
    const opts = await page.$$(".opt:not([disabled]), .ambush-opt:not([disabled])");
    const input = await page.$("input.answer-input:not([disabled])");
    if (opts.length) await opts[0].click();
    else if (input) { await input.fill("respuesta"); await input.press("Enter"); }
    else break; // the mission is over: no options and no answer box
    answered++;
    await page.waitForTimeout(60);
    // the last card says "See results", not "Next" — and clicking it is what
    // commits the mission, so stopping early would test nothing
    const next = await page.$(".mission-foot button");
    if (!next) break;
    const label = await next.textContent();
    if (/results|ended|Finish/.test(label)) {
      await next.focus();
      await page.keyboard.press('Enter');
      finished = true;
      break;
    }
    await next.click();
    await page.waitForTimeout(120);
  }
  if (answered < 5) fail(`the mission stopped after ${answered} answers`);
  else if (!finished) fail(`played ${answered} cards but the mission never reached its results`);
  else pass(`played a full mission of ${answered} cards through to the results`);

  await page.waitForSelector(".result", { timeout: 5000 });
  await checkResultFocus(page, 'keyboard completion');
  for (const name of ['Run it again', 'Back to Los Cimientos']) {
    await page.keyboard.press('Tab');
    if (!await page.getByRole('button', { name, exact: true }).evaluate((el) => el === document.activeElement)) {
      fail(`Tab from results did not reach ${name}`);
    } else pass(`Tab from results reaches ${name}`);
  }
  const tally = await page.$$eval(".tally-n", (els) => els.map((e) => e.textContent.trim()));
  if (!tally.length || !/^\+\d+$/.test(tally[0])) fail(`the results screen showed no XP (${tally.join(", ") || "nothing"})`);
  else pass(`the results screen paid out ${tally[0]} XP`);

  /* A first mission always earns the "First mission" badge, so the row that
     reports what a run won has to be there. Quest chips render through the
     same row; which quests a given day draws is decided by the date, so they
     cannot be forced from here — questProgress is unit-tested instead. */
  {
    const won = await page.$$eval(".badge-chip", (els) => els.map((e) => e.textContent.trim()));
    if (!won.some((t) => /First mission/.test(t))) {
      fail(`a first mission reported no badge (${won.join(", ") || "nothing"})`);
    } else pass("and it reports what the run won");
  }
  /* The results screen fits too. It is the end of a mission, and a mission is
     a thing that fits. */
  await assertPageFixed(page, "the results screen");
  if (await assertCardFits(page, "the results screen")) pass("the results screen fits");

  /* clearing a mission has to open the next one */
  await page.getByRole('button', { name: 'Back to Los Cimientos', exact: true }).press('Enter');
  await page.waitForSelector(".region-screen", { timeout: 5000 });
  if (!await recon.evaluate((el) => el === document.activeElement)) fail('the results footer did not focus the finished mission');
  else pass('the results footer focuses the finished mission');
  await checkFirstMissionBadge(page, true);
  const openNow = await page.$$eval(".stage-btn", (els) => els.filter((e) => !e.disabled).length);
  if (openNow < 2) fail("clearing the first mission did not open the second");
  else pass("clearing a mission opens the next one");
  if (await describedCleared.count() !== 1 || await recon.and(describedCleared).count() !== 1) {
    fail('the region does not describe only the cleared Recon mission as Cleared');
  } else pass('the region describes only the cleared Recon mission as Cleared');

  /* Navigation refreshes the due count without changing the save. */
  for (const goalMet of [false, true]) {
    const context = await browser.newContext({ timezoneId: 'UTC' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    const noon = Date.parse('2026-12-08T12:00:00Z');
    const due = noon + 30 * 60_000;
    save.items['rul:sfx:-tion'] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 1, due, last: due - 86_400_000, lapses: 0 };
    save.game.today = { ...save.game.today, key: '2026-12-08', goalMet, due: goalMet ? 99 : 0 };
    if (!goalMet) save.game.regions = {}; // Exercise the regional shortcut before the Arena opens.
    await context.addInitScript((value) => {
      const key = 'mx-pwa:mx:progress';
      localStorage.setItem(key, value);
      window.progressWrites = 0;
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, data) {
        if (name === key) window.progressWrites++;
        return setItem.call(this, name, data);
      };
    }, JSON.stringify(save));
    const tab = await context.newPage();
    await tab.clock.setFixedTime(noon);
    await tab.goto(base + '/index.html');
    const map = tab.getByRole('button', { name: /^Ruta/ });
    const today = tab.getByRole('button', { name: 'Hoy — Today', exact: true });
    const node = tab.locator('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    const hud = tab.locator('.hud-chip.due');
    const pip = today.locator('.dock-pip');
    const note = tab.locator('.today-screen .goal-note');
    const shortcut = tab.getByRole('button', { name: /^Take .* due item/ });
    await node.waitFor();
    if ((await node.getAttribute('aria-label')).includes(' due')) fail('the map reports the future item as due');
    await today.click();
    await note.waitFor();
    if (await hud.count() || await pip.count() || await shortcut.count() ||
        (!goalMet && !(await note.textContent()).startsWith('No cards are due.'))) fail('Today or the HUD reports the future item as due');
    await tab.clock.setFixedTime(due);
    await map.click();
    if (!(await node.getAttribute('aria-label')).includes('1 due')) fail('the map misses the item at its due time');
    await today.click();
    await note.waitFor();
    const target = goalMet ? 'La Arena' : 'Los Cimientos';
    const expectedNote = goalMet ? 'Done.' : '1 card is due.';
    if (await hud.count() !== 1 || await hud.textContent() !== '1 due' ||
        await pip.count() !== Number(!goalMet) || (!goalMet && await pip.textContent() !== '1') ||
        !(await note.textContent()).startsWith(expectedNote) ||
        await tab.getByRole('button', { name: `Take 1 due item into ${target}`, exact: true }).count() !== 1) {
      fail(`Today, HUD, or dock due state is wrong after navigating to the ${target} shortcut`);
    } else pass(`navigation refreshes Today and HUD due state for ${target}`);
    if (await tab.evaluate(() => window.progressWrites) !== 0) fail('viewing the refreshed due count writes progress');
    else pass('refreshing the due count does not write progress');
    await context.close();
  }

  /* The level bar exposes mastery earned within this level, not lifetime points or XP. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, timezoneId: 'UTC' });
    await noWebfont(context);
    const words = ['carro', 'computadora', 'celular', 'camión', 'alberca', 'jugo', 'platicar'];
    for (const [cards, level, current, target] of [[0, 1, 0, 12], [1, 1, 2, 12], [6, 2, 0, 36], [7, 2, 2, 36]]) {
      const save = JSON.parse(UNLOCKED);
      Object.assign(save.game.today, { key: '2026-12-08', due: 3, xp: 100 });
      for (const word of words.slice(0, cards)) {
        save.items[`mex:${word}`] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 3, due: 1, last: 1, lapses: 0 };
      }
      const tab = await context.newPage();
      await tab.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
      await tab.clock.setFixedTime(Date.parse('2026-12-08T12:00:00Z'));
      await tab.goto(base + '/index.html');
      const cdp = await context.newCDPSession(tab);
      const { root } = await cdp.send('DOM.getDocument');
      for (const [selector, name, now, max, text] of [
        ['.hud-lv-bar', `Level ${level}: mastery points toward level ${level + 1}`, current, target, `${current} of ${target} mastery points`],
        ['.hud-goal', 'Daily goal: correct answers on new or due cards', 3, 15, '3 of 15'],
      ]) {
        const bar = tab.locator(selector);
        await bar.waitFor();
        const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
        const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
        const progress = nodes.find((node) => !node.ignored && node.role?.value === 'progressbar');
        const bounds = Object.fromEntries((progress?.properties ?? []).map(({ name, value }) => [name, value.value]));
        const fill = parseFloat(await bar.locator('i').evaluate((el) => el.style.width));
        // Chromium's AX tree includes the numeric progress range, but not aria-valuetext here.
        if (progress?.name?.value !== name || progress?.value?.value !== now || bounds.valuemin !== 0 || bounds.valuemax !== max ||
            await bar.getAttribute('aria-valuetext') !== text || !Number.isFinite(fill) || Math.abs(fill - 100 * now / max) > 0.0001 ||
            await bar.evaluate((el) => el.tabIndex >= 0)) {
          fail(`${name} does not expose ${text} with the same fill and unchanged Tab order`);
        } else pass(`${name} exposes ${text} without adding a Tab stop`);
      }
      await tab.close();
    }
    await context.close();
  }

  /* Learning cards contribute mastery points before they become mature. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.items['rul:sfx:-tion'] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 3, due: 1, last: 1, lapses: 0 };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.getByRole('button', { name: 'Hoy — Today', exact: true }).click();
    const measures = tab.locator('.today-screen .tile .tile-x').first();
    if (await measures.textContent() !== '2 mastery points · 0 mature items') fail('Today does not show mastery points and mature items separately');
    else if (await measures.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) fail('the mastery measures overflow at 280px');
    else pass('Today shows mastery points separately from mature items at 280px');
    await context.close();
  }

  /* Today explains the Nothing overdue requirement on both sides of the cutoff. */
  for (const seen of [40, 41]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.evaluate(({ baseline, prior }) => {
      const save = JSON.parse(baseline);
      const ids = [
        ...window.MX.dictation.map(({ w }) => 'dic:' + w),
        ...window.MX.sentenceDictation.map(({ s }) => 'dics:' + s),
        ...window.MX.vowels.map(({ l }) => 'vow:' + l),
      ];
      const now = Date.now();
      for (const id of ids.slice(0, prior)) {
        save.items[id] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 1, due: now + 86_400_000, last: now, lapses: 0 };
      }
      localStorage.setItem('mx-pwa:mx:progress', JSON.stringify(save));
    }, { baseline: UNLOCKED, prior: seen - 6 });
    await tab.addInitScript(() => { Math.random = () => 0; });
    await tab.reload();
    await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    await tab.click('.stage-btn[data-mode="plain"]');
    for (let i = 0; i < 6; i++) {
      const noun = await tab.locator('.mission .prompt').textContent();
      const article = await tab.evaluate((word) => window.MX.genderNouns.find(([noun]) => noun === word)?.[1], noun);
      if (!article) throw new Error(`unexpected badge test card: ${noun}`);
      await tab.locator('.mission .opt').filter({ hasText: new RegExp(`${article}$`) }).click();
      await tab.locator('.verdict-good').waitFor();
      await tab.getByRole('button', { name: i === 5 ? 'See results' : 'Next', exact: true }).click();
    }
    await tab.getByRole('button', { name: 'Back to El o La', exact: true }).click();
    await tab.getByRole('button', { name: 'Hoy — Today', exact: true }).click();
    const badge = tab.locator('.today-screen .badge').filter({ hasText: 'Nothing overdue' });
    const requirement = tab.getByText('To earn Nothing overdue, answer at least 41 different cards in total and finish a mission with no cards due for review.', { exact: true });
    const count = await tab.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('mx-pwa:mx:progress')).items).length);
    const dueNote = await tab.locator('.today-screen .goal-note').textContent();
    if (count !== seen || !dueNote.includes('No cards are due.')) fail(`Nothing overdue fixture did not reach ${seen} cards with none due`);
    else if (await badge.getAttribute('data-on') !== String(seen === 41)) fail(`Nothing overdue has the wrong award state at ${seen} cards`);
    else pass(`Nothing overdue has the expected award state at ${seen} cards`);
    if (!await requirement.isVisible()) fail(`Today hides the Nothing overdue requirement at ${seen} cards`);
    else if (await requirement.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) fail('the Nothing overdue requirement overflows at 280px');
    else pass(`Today explains the Nothing overdue requirement at ${seen} cards`);
    await context.close();
  }

  /* Only a one-day miss with a banked grace day needs the grace-day notice. */
  for (const [last, freezes, explanation] of [
    ['2026-12-07', 1, 'Not cleared yet today.'],
    ['2026-12-06', 1, 'Meet today’s goal to use a grace day and keep your streak.'],
    ['2026-12-06', 0, 'Clear the goal today to start one.'],
  ]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, timezoneId: 'UTC' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.today.key = '2026-12-08';
    save.game.streak = { count: 4, best: 4, last, freezes };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
    await tab.goto(base + '/index.html');
    await tab.getByRole('button', { name: 'Hoy — Today', exact: true }).click();
    const notice = tab.locator('.today-screen .tile').filter({ hasText: 'day streak' }).locator('.tile-x');
    const expected = explanation + (freezes ? ' · 1 grace day banked' : '');
    const stored = await tab.evaluate(() => JSON.parse(localStorage.getItem('mx-pwa:mx:progress')).game.streak.freezes);
    if (await notice.textContent() !== expected || stored !== freezes) fail(`Today misreports grace days for ${last} and balance ${freezes}`);
    else if (await notice.evaluate((el) => el.scrollWidth > el.clientWidth + 1)) fail('the streak notice overflows at 280px');
    else pass(`Today explains the streak for ${last} and balance ${freezes} without spending a grace day`);
    await context.close();
  }

  /* The HUD displays readable goal progress and exposes the same capped value. */
  for (const count of [-1, 0, 7, 15, 16]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, timezoneId: 'UTC' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.today = { ...save.game.today, key: '2026-12-08', due: count, goalMet: count >= 15 };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.clock.setFixedTime(new Date('2026-12-08T12:00:00Z'));
    await tab.goto(base + '/index.html');
    await tab.waitForSelector('.map-screen');
    const goal = tab.getByRole('progressbar', { name: 'Daily goal: correct answers on new or due cards', exact: true });
    const expected = Math.max(0, Math.min(15, count));
    if (await goal.count() !== 1 || await goal.getAttribute('aria-valuemin') !== '0' ||
        await goal.getAttribute('aria-valuemax') !== '15' || await goal.getAttribute('aria-valuenow') !== String(expected) ||
        await goal.getAttribute('aria-valuetext') !== `${expected} of 15` ||
        await goal.locator('.hud-goal-n').textContent() !== `${expected}/15`) {
      fail(`the HUD daily-goal display and accessible value disagree at ${count} answers`);
    } else pass(`the HUD describes the displayed daily goal at ${count} answers`);
    if (count === 7 || count === 15) {
      for (const scheme of ['light', 'dark']) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
        const ratio = contrast(...await goal.locator('.hud-goal-n').evaluate(onSolidBackground));
        const result = `the HUD daily goal at ${count}/15 has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
      await assertPageFixed(tab, `Ruta with daily goal at ${count}/15 at 280×600`);
    }
    await context.close();
  }

  /* Leaving the Codex returns keyboard focus to the button that opened it. */
  for (const [width, height] of [[390, 844], [280, 360]]) {
    const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const node = tab.locator('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    const open = tab.getByRole('button', { name: /^Open the codex/ });
    await node.press('Enter');
    if (await open.evaluate((el) => el === document.activeElement)) fail('entering a region from the map unexpectedly focuses the Codex link');
    await open.press('Enter');
    await tab.getByRole('button', { name: 'Back to the region', exact: true }).press('Enter');
    const restored = await open.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const scroll = el.closest('.scroll-box').getBoundingClientRect();
      return el === document.activeElement && box.top >= scroll.top - 1 && box.bottom <= scroll.bottom + 1;
    });
    await tab.keyboard.press('Tab');
    const recon = tab.locator('.stage-btn[data-mode="plain"]');
    if (!restored || !await recon.evaluate((el) => el === document.activeElement)) {
      fail(`Codex exit does not restore visible focus and let Tab reach Recon at ${width}×${height}`);
    } else pass(`Codex exit restores the opener and Tab reaches Recon at ${width}×${height}`);
    await assertPageFixed(tab, 'Codex return focus');
    await context.close();
  }

  /* Narrow Today keeps the rank definitions with their counts. */
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.items['rul:sfx:-tion'] = { right: 3, wrong: 0, streak: 3, ease: 2.4, interval: 21, due: 1, last: 1, lapses: 0 };
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const expectedUnmet = await tab.evaluate(async (save) => {
      const { record, DAY } = await import('./src/lib/srs.js');
      const { ALL_IDS } = await import('./src/lib/decks.js');
      const now = Date.now();
      save.items['mex:carro'] = record(undefined, false, now);
      save.items['mex:celular'] = record(record(undefined, true, now - 3 * DAY), false, now);
      localStorage.setItem('mx-pwa:mx:progress', JSON.stringify(save));
      return ALL_IDS.length - Object.keys(save.items).length;
    }, save);
    await tab.reload();
    await tab.getByRole('button', { name: 'Hoy — Today', exact: true }).click();
    const ranks = tab.locator('.ranks');
    const row = (name) => ranks.locator('.rank-row').filter({ has: tab.getByText(name, { exact: true }) });
    const count = (name) => row(name).locator('.rank-n').textContent();
    const notes = ['60+ days', '21+ days', '8+ days', 'under a week', 'no correct streak', 'never asked'];
    if (await count('mature') !== '1') fail('Today reports the wrong mature count');
    if (await count('shaky') !== '2' || await row('shaky').locator('.rank-note').textContent() !== 'no correct streak' ||
        await count('unmet') !== String(expectedUnmet)) fail('Today does not distinguish first and later misses from unmet cards');
    else pass('Today counts both missed cards as shaky without implying a previous success');
    for (const [width, height, scale] of [[390, 844, 1], [320, 568, 2], [800, 720, 1]]) {
      await tab.setViewportSize({ width, height });
      const state = await ranks.evaluate((el, factor) => {
        for (const child of el.querySelectorAll('*')) child.style.setProperty('transition', 'none', 'important');
        const scaled = [...el.querySelectorAll('.rank-row, .rank-note')].every((label) => {
          label.style.removeProperty('font-size');
          const target = factor * parseFloat(getComputedStyle(label).fontSize);
          if (factor > 1) label.style.fontSize = `${target}px`;
          return Math.abs(parseFloat(getComputedStyle(label).fontSize) - target) < 0.1;
        });
        const fits = [...el.children].every((row) => {
          const bounds = row.getBoundingClientRect();
          return row.scrollWidth <= row.clientWidth + 1 && Array.from(row.querySelectorAll('.rank-key, .rank-note, .rank-n')).every((label) => {
            const range = document.createRange();
            range.selectNodeContents(label);
            const text = range.getBoundingClientRect();
            return text.width > 0 && text.left >= bounds.left - 1 && text.right <= bounds.right + 1;
          });
        });
        const tracks = [...el.querySelectorAll('.rank-bar')].map((bar) => bar.getBoundingClientRect());
        const bars = tracks.length === 6 && tracks.every((track) =>
          track.width >= 24 && Math.abs(track.width - tracks[0].width) <= 1 && Math.abs(track.left - tracks[0].left) <= 1);
        return { fits, bars, scaled };
      }, scale);
      const snapshot = await ranks.ariaSnapshot();
      if (!state.scaled || !state.fits || !state.bars || !notes.every((note) => snapshot.includes(note))) fail(`Today rank notes or bars are missing, misaligned, or clipped at ${width}px and ${scale * 100}% text`);
      else pass(`Today shows all rank explanations and aligned bars at ${width}px and ${scale * 100}% text`);
      const last = ranks.getByText('never asked', { exact: true });
      if (await last.isVisible()) {
        await last.scrollIntoViewIfNeeded();
        const reachable = await last.evaluate((el) => {
          const box = el.getBoundingClientRect();
          const scroll = el.closest('.scroll-box').getBoundingClientRect();
          const dock = document.querySelector('.dock').getBoundingClientRect();
          return box.top >= scroll.top - 1 && box.bottom <= Math.min(scroll.bottom, dock.top) + 1;
        });
        if (!reachable) fail(`Today cannot scroll to the last rank explanation at ${width}px`);
      }
      await assertPageFixed(tab, 'Today rank explanations');
    }
    await context.close();
  }

  /* New cards count toward the daily goal even when another card is due. */
  for (const hasDue of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    if (hasDue) save.items['rul:sfx:-tion'] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 3, due: 1, last: 1, lapses: 0 };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const today = tab.getByRole('button', { name: 'Hoy — Today', exact: true });
    await today.click();
    const goalNote = tab.locator('.today-screen .goal-note');
    const expected = (hasDue ? '1 card is due.' : 'No cards are due.') + ' Correct answers on new or due cards count. Early reviews do not.';
    if (await goalNote.textContent() !== expected) fail(`Today misstates the daily goal with ${hasDue ? 'one due card' : 'no due cards'}`);
    else pass(`Today explains new, due and early answers with ${hasDue ? 'one due card' : 'no due cards'}`);

    if (hasDue) {
      const goal = tab.locator('.today-screen .goal-head span');
      if (!/^0 \/ 15\b/.test(await goal.textContent())) fail('the daily goal did not start at zero');
      await tab.click('.dock-btn[aria-label^="Ruta"]');
      await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
      const recon = tab.locator('.stage-btn[data-mode="plain"]');
      const size = Number(await recon.locator('.stage-size').textContent());
      await recon.click();
      await tab.locator('.mission .tags').getByText('New', { exact: true }).waitFor();
      const prompt = await tab.locator('.mission .prompt').textContent();
      const answer = await tab.evaluate((question) => window.MX.suffixes.flatMap((r) => r.ex).find(([word]) => word === question)?.[1], prompt);
      if (!answer) throw new Error(`suffix drill is missing its answer: ${prompt}`);
      await tab.getByRole('textbox', { name: 'Your answer' }).fill(answer);
      await tab.getByRole('button', { name: 'Check', exact: true }).click();
      await tab.locator('.verdict-good').waitFor();
      for (let i = 1; i < size; i++) {
        await tab.getByRole('button', { name: 'Next', exact: true }).click();
        await tab.getByRole('button', { name: "I don't know", exact: true }).click();
      }
      await tab.getByRole('button', { name: 'See results', exact: true }).click();
      await tab.getByRole('button', { name: 'Back to La Fragua', exact: true }).click();
      await today.click();
      if (!/^1 \/ 15\b/.test(await goal.textContent())) fail('one correct new card did not advance the daily goal by one');
      else pass('one correct new card advances the daily goal with another card still due');
    }
    await context.close();
  }

  /* Today's shortcut has to send you where it says it will. Before the Arena
     opens it points at an ordinary region, and promising the Arena and
     delivering somewhere else would be a small lie told daily. */
  {
    await page.click('.dock-btn[aria-label^="Hoy"]');
    await page.waitForSelector(".today-screen", { timeout: 5000 });
    const shortcut = await page.$(".today-screen .btn.wide");
    if (shortcut) {
      const label = (await shortcut.textContent()).trim();
      await shortcut.click();
      await page.waitForSelector(".region-screen", { timeout: 5000 });
      /* The heading carries the region's glyph as well as its name. */
      const landed = await page.$eval(".region-screen h2", (e) => {
        const glyph = e.querySelector(".region-glyph");
        return e.textContent.replace(glyph ? glyph.textContent : "", "").trim();
      });
      if (!label.includes(landed)) fail(`"${label}" opened ${landed}`);
      else pass(`the day's shortcut opens the region it names (${landed})`);
      await page.click('.icon-btn[aria-label="Back to the map"]');
      await page.waitForSelector(".map-screen", { timeout: 5000 });
    } else {
      /* Only reachable if the mission just played was flawless, which the
         answers this harness gives makes very unlikely. */
      fail("nothing is due after a mission with misses in it, so the shortcut never appeared");
    }
  }


  /* the storage shim prefixes every key with mx-pwa:, and the game rides along
     in the same record as the review history */
  const stored = await page.evaluate(() => {
    try {
      const raw = localStorage.getItem("mx-pwa:mx:progress");
      return { keys: Object.keys(localStorage).filter((k) => k.startsWith("mx-pwa:")), game: raw ? !!JSON.parse(raw).game : false };
    } catch { return { keys: [], game: false }; }
  });
  if (!stored.keys.includes("mx-pwa:mx:progress")) fail(`progress was not persisted (found: ${stored.keys.join(", ") || "nothing"})`);
  else pass("progress persisted to localStorage");
  if (!stored.game) fail("the saved progress carries no game state");
  else pass("the game state saved alongside the review history");

  /* Dismissing the intro has to stick, or every reload would start with a
     wall of text somebody has already read. */
  {
    await page.reload({ waitUntil: "load" });
    await page.waitForSelector(".map-screen, .intro-screen", { timeout: 15000 });
    if (await page.$(".intro-screen")) fail("the intro came back after being dismissed");
    else pass("the intro does not come back");
  }

  /* ---------- the option buttons, on a save with everything open ---------- */

  const seeded = await browser.newContext({ viewport: { width: 1000, height: 1200 } });
  await noWebfont(seeded);
  await seeded.addInitScript((save) => {
    try { localStorage.setItem("mx-pwa:mx:progress", save); } catch { /* private window */ }
  }, UNLOCKED);
  const open = await seeded.newPage();
  open.on("pageerror", (e) => errors.push("uncaught: " + e.message));
  await open.goto(base + "/index.html", { waitUntil: "load" });
  await open.waitForSelector(".map-screen .node", { timeout: 15000 });

  const allOpen = await open.$$eval(".node", (els) => els.filter((e) => !e.disabled).length);
  if (allOpen !== REGIONS.length) fail(`a fully cleared save opens ${allOpen} of ${REGIONS.length} regions`);
  else pass("a cleared save opens every region");

  /* every region's codex renders, since that is where the old tabs' material
     went and a missing entry would otherwise be silent */
  for (const region of REGIONS) {
    await open.click('.dock-btn[aria-label^="Ruta"]');
    await open.waitForTimeout(120);
    await open.click(`.map-cell:has(.node-label:text-is("${region}")) .node`);
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    await open.click(".codex-link");
    await open.waitForSelector(".codex", { timeout: 5000 });
    const heading = await open.$eval(".screen-title h2", (e) => e.textContent.trim()).catch(() => "");
    if (region === "La Fragua") {
      const input = open.getByRole("textbox", { name: "English word to convert" });
      await input.fill("slowly");
      const guess = await open.locator(".machine .out").textContent();
      const label = await open.locator(".machine-label").textContent();
      const warning = open.getByText("A matching ending does not guarantee a valid translation.", { exact: true });
      if (guess !== "slowamente" || !/guess/i.test(label) || !await warning.isVisible()) {
        fail("the converter did not label slowamente as an unverified guess");
      } else pass("the converter labels a rule-based result as a guess");
      await input.fill("information");
      if (await open.locator(".machine .out").textContent() !== "información") fail("the converter changed its información result");
    }
    if (region === "Los Verbos") {
      await open.getByRole('button', { name: 'Three groups', exact: true }).click();
      const yoGo = open.locator('.codex-body .card').filter({ has: open.getByText('yo-go group', { exact: true }) });
      const note = await yoGo.locator('.card-v').textContent();
      if (!note.includes('in the present, the yo form ends in -go') || !note.includes('tener → tengo') ||
          !note.includes('tú tienes') || !note.includes('nosotros tenemos') || /yo form only|rest.*regular/i.test(note)) {
        fail('the yo-go Codex note does not distinguish the yo ending from other stem changes');
      } else pass('the yo-go Codex note distinguishes the yo ending from other stem changes');
      await open.getByRole('button', { name: 'The closed set', exact: true }).click();
      if (await open.getByRole('button', { name: 'Play ser', exact: true }).count() !== 1) fail('Codex audio did not keep the custom name for the ser conjugation');
      else pass('Codex audio keeps the custom name for the ser conjugation');
    }
    if (region === "El Subjuntivo") {
      const filters = open.locator('.codex-body .chips');
      if (await open.getByRole('group', { name: 'Filter triggers by mood', exact: true }).count() !== 1) {
        fail('the trigger filters do not expose their group name');
      }
      const cases = [
        ['Everything', 22, null, null],
        ['Stays indicative', 7, 'Indicative', 'Enter'],
        ['Stays indicative', 7, 'Indicative', 'Space'],
        ['Forces subjunctive', 14, 'Subjunctive', 'Enter'],
        ['Everything', 22, null, 'Enter'],
      ];
      for (const [name, count, mood, key] of cases) {
        const button = filters.getByRole('button', { name, exact: true });
        if (key) await button.press(key);
        const state = await filters.getByRole('button').evaluateAll((els) => els.map((el) => ({
          text: el.textContent.trim(), pressed: el.getAttribute('aria-pressed'), highlighted: el.classList.contains('on'),
        })));
        if (state.length !== 3 || state.some(({ text, pressed, highlighted }) =>
          pressed !== String(text === name) || highlighted !== (text === name))) {
          fail(`the trigger filters do not expose ${name} as the only pressed choice`);
        } else pass(`the trigger filters expose ${name} as the only pressed choice`);
        const moods = await open.locator('.codex-body tbody td:last-child .pill').allTextContents();
        if (moods.length !== count || mood && moods.some((value) => value !== mood) ||
            !mood && (!moods.includes('Indicative') || !moods.includes('Subjunctive'))) {
          fail(`the trigger table shows the wrong rows for ${name}`);
        }
        const flexible = open.getByRole('row').filter({ has: open.getByRole('cell', { name: 'después de que (past event)', exact: true }) });
        if (mood ? await flexible.count() !== 0 : await flexible.count() !== 1 ||
            !/Either mood.*terminó la reunión.*terminara la reunión/s.test(await flexible.textContent())) {
          fail(`the trigger table misclassifies después de que for ${name}`);
        }
        if (key && !await button.evaluate((el) => el === document.activeElement)) fail(`filtering with ${name} moved keyboard focus`);
      }
      await open.getByRole('button', { name: 'Hypothetical si', exact: true }).click();
      const explanation = await open.locator('.codex-body').innerText();
      if (!/hypothetical.*imperfect subjunctive.*conditional for the result/is.test(explanation) ||
          !/open condition.*indicative.*Si quieres, te acompaño/is.test(explanation)) {
        fail('the Subjuntivo codex does not distinguish a hypothetical si clause from an open condition');
      } else pass('the Subjuntivo codex distinguishes a hypothetical si clause from an open condition');
      await open.locator('.codex-body .term-link').filter({ hasText: /^conditional$/ }).click();
      const definition = await open.locator('.gloss-what').innerText();
      if (!/hypothetical.*gives the result, not the condition/i.test(definition)) {
        fail('the conditional definition does not scope the rule to the hypothetical pattern');
      } else pass('the conditional definition scopes the rule to the hypothetical pattern');
      await open.keyboard.press('Escape');
      await open.locator('.gloss-card').waitFor({ state: 'hidden' });
    }
    if (region === "La Arena") {
      const explanation = await open.locator('.codex-body').innerText();
      if (!/Regular Arena rounds draw cards at random/i.test(explanation) ||
          !/Due dates and review history.*chance of appearing, but do not set the order/is.test(explanation) ||
          !/New cards and cards that are not due yet can also appear/i.test(explanation)) {
        fail('the Arena Codex does not explain the weighted draw');
      } else pass('the Arena Codex explains why the most overdue card does not always come first');
    }
    const body = await open.$eval(".codex-body", (e) => e.textContent.trim().length).catch(() => 0);
    if (!heading) fail(`${region}: the codex rendered no heading`);
    if (body < 60) fail(`${region}: the codex rendered almost nothing (${body} characters)`);
  }
  pass("every region's codex renders its reference material");

  /* Every region's signature mission has to be able to build a round. A mode
     narrows the deck — By Ear wants the dictation, Ambush wants the two-way
     discriminations — and a region whose slice is too thin is supposed to fall
     back to the whole deck rather than hand out a four-card mission. Nothing
     else would notice that going wrong. */
  for (const region of REGIONS) {
    await open.click('.dock-btn[aria-label^="Ruta"]');
    await open.waitForTimeout(120);
    await open.click(`.map-cell:has(.node-label:text-is("${region}")) .node`);
    await open.waitForSelector(".region-screen", { timeout: 5000 });

    const mode = await open.$eval('.stage-btn:nth-of-type(2)', (e) => e.dataset.mode);
    if (region === 'Los Verbos' || region === 'La Calle') {
      const note = await open.$eval('.stage-btn:nth-of-type(2) .stage-text > em', (e) => e.textContent);
      if (!/typed answers.*no timer/i.test(note)) fail(`${region}: typed Lightning briefing does not say there is no timer`);
      else pass(`${region}: typed Lightning briefing says there is no timer`);
    }
    if (region === 'Los Cimientos') {
      const note = await open.$eval('.stage-btn:nth-of-type(2) .stage-text > em', (e) => e.textContent);
      if (!/choice cards are timed/i.test(note)) fail('choice Lightning briefing omits its clock');
    }
    await open.click('.stage-btn:nth-of-type(2)');
    await open.waitForSelector(".mission", { timeout: 5000 });

    const shape = await open.evaluate(() => ({
      cards: (document.querySelector(".mission-count") || {}).textContent || "",
      answerable: !!document.querySelector(".opt, .ambush-opt, input.answer-input"),
      audible: !!document.querySelector(".speak-xl"),
    }));
    const size = Number((shape.cards.split("/")[1] || "0").trim());
    if (size < 8) fail(`${region}: its ${mode} mission built a round of ${size} cards`);
    if (!shape.answerable) fail(`${region}: its ${mode} mission rendered no way to answer`);
    if (mode === "ear" && !shape.audible) fail(`${region}: By Ear rendered no play button`);
    /* The Anvil is meant to show the rule being applied — the English ending
       split off, the swap named, and a slot for the Spanish word. Falling back
       to a plain typed prompt hides the one thing that region teaches. */
    if (mode === "forge") {
      const anvil = await open.evaluate(() => {
        const el = document.querySelector(".forge");
        return el && {
          ending: (el.querySelector(".forge-in b") || {}).textContent || "",
          rule: (el.querySelector(".forge-rule") || {}).textContent || "",
          slot: !!el.querySelector(".forge-blank"),
        };
      });
      if (!anvil) fail(`${region}: The Anvil fell back to an ordinary typed prompt`);
      else if (!anvil.ending) fail(`${region}: The Anvil did not split the English ending off`);
      else if (!/→/.test(anvil.rule)) fail(`${region}: The Anvil did not name the swap (${anvil.rule})`);
      else if (!anvil.slot) fail(`${region}: The Anvil showed no slot for the answer`);
    }
    await open.click('.icon-btn[aria-label="Leave this mission"]');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
  }
  pass("every region's signature mission builds a full round it is possible to answer");

  /* The fit rule, asked properly. One card fitting proves very little: the
     shapes differ enormously — a bare verb, a sentence with a blank in it, a
     dictation card with no prompt at all — and the explanation underneath can
     be three lines or eight. So walk real cards, in the regions with the
     longest ones, at the smallest screen the app claims to support, and check
     both states: the question, and the question plus its answer and reason.

     This is the check most likely to fail on a content change, which is the
     point of it. */
  {
    const SMALL = { width: 360, height: 640 };
    await open.setViewportSize(SMALL);
    let checked = 0;
    let clean = true;

    for (const region of ["El Pasado", "El Oído", "El Subjuntivo", "La Fragua", "Los Cimientos"]) {
      await open.click('.dock-btn[aria-label^="Ruta"]');
      await open.waitForTimeout(120);
      await open.click(`.map-cell:has(.node-label:text-is("${region}")) .node`);
      await open.waitForSelector(".region-screen", { timeout: 5000 });
      await open.click(".stage-btn:not([disabled])"); // Recon: every card shape, no clock
      await open.waitForSelector(".mission", { timeout: 5000 });

      for (let i = 0; i < 5; i++) {
        await open.waitForTimeout(160);
        clean = (await assertCardFits(open, `${region}, card ${i + 1} unanswered`)) && clean;

        const opts = await open.$$(".opt:not([disabled]), .ambush-opt:not([disabled])");
        const input = await open.$("input.answer-input:not([disabled])");
        if (opts.length) await opts[0].click();
        else if (input) await open.click(`.mission-foot button:has-text("I don't know")`);
        else break;

        await open.waitForTimeout(220);
        /* Answered is the harder case: the options are still there, and the
           verdict, the explanation and the scheduling line are now under them. */
        clean = (await assertCardFits(open, `${region}, card ${i + 1} answered`)) && clean;
        checked++;

        const next = await open.$(".mission-foot button");
        if (!next) break;
        await next.click();
        await open.waitForTimeout(200);
        if (await open.$(".result")) break;
      }

      const leave = await open.$('.mission-foot button:has-text("Back to")');
      if (leave) await leave.click();
      else await open.click('.icon-btn[aria-label="Leave this mission"]');
      await open.waitForSelector(".region-screen", { timeout: 5000 });
    }

    if (clean) pass(`${checked} cards fit ${SMALL.width}×${SMALL.height} answered and unanswered`);

    /* And the worst results screen the app can produce, at the same size: a
       long run answered badly, which is what the caps on the two lists are
       for. A twelve-card Arena run misses most of them, and picks up a badge
       and a level on the way. */
    await open.click('.dock-btn[aria-label^="Ruta"]');
    await open.waitForTimeout(120);
    await open.click('.map-cell:has(.node-label:text-is("La Arena")) .node');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    await open.click(".stage-btn:not([disabled])");
    await open.waitForSelector(".mission", { timeout: 5000 });

    for (let i = 0; i < 30; i++) {
      const opts = await open.$$(".opt:not([disabled]), .ambush-opt:not([disabled])");
      const input = await open.$("input.answer-input:not([disabled])");
      if (opts.length) await opts[0].click();
      else if (input) await open.click(`.mission-foot button:has-text("I don't know")`);
      else break;
      await open.waitForTimeout(120);
      const next = await open.$(".mission-foot button");
      if (!next) break;
      await next.click();
      await open.waitForTimeout(150);
      if (await open.$(".result")) break;
    }

    if (!(await open.$(".result"))) fail("the long run never reached its results");
    else {
      const shape = await open.evaluate(() => ({
        missed: document.querySelectorAll(".requeue-l span").length,
        capped: !!document.querySelector(".requeue-l .more"),
        spoils: document.querySelectorAll(".badge-chip").length,
      }));
      let fits = await assertCardFits(open, `a bad ${SMALL.width}×${SMALL.height} run's results`);
      /* And again narrower than any phone, which is where a row of fixed-width
         things starts hanging over the side. A browser window can be dragged
         to any width, and the frame clips without a scrollbar, so anything
         over the edge is simply gone. */
      await open.setViewportSize({ width: 280, height: 600 });
      await open.waitForTimeout(320);
      fits = (await assertCardFits(open, "the same results at 280×600")) && fits;
      await open.setViewportSize(SMALL);
      await open.waitForTimeout(280);
      if (fits) pass(`the worst results screen fits too (${shape.missed} chips, ${shape.spoils} won), down to 280px wide`);
      /* The cap only proves itself when it is reached; a lucky run is not a
         failure, it just did not test this. */
      if (shape.capped) pass("  and a list longer than the cap says how much more there was");
      else if (shape.missed > 6) fail("more misses than the cap, but nothing summarising the rest");
    }

    const leave = await open.$('.mission-foot button:has-text("Back to")');
    if (leave) await leave.click();
    else await open.click('.icon-btn[aria-label="Leave this mission"]');
    await open.waitForSelector(".region-screen", { timeout: 5000 });

    await open.setViewportSize({ width: 1000, height: 1200 });
    await open.waitForTimeout(220);
  }

  /* Paint the burst before leaving; cleanup must remove that last frame. */
  for (const reducedMotion of ['no-preference', 'reduce']) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, reducedMotion });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      Math.random = () => 0;
      window.confettiClears = 0;
      const clearRect = CanvasRenderingContext2D.prototype.clearRect;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.classList.contains('fx')) window.confettiClears++;
        return clearRect.apply(this, args);
      };
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.clock.install();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    const stage = tab.locator('.stage-btn[data-mode="plain"]');
    const size = Number(await stage.locator('.stage-size').textContent());
    const burstVisible = () => tab.locator('canvas.fx').evaluate((el) => {
      const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i]) return true;
      return false;
    });
    const finish = async () => {
      for (let i = 0; i < size; i++) {
        const first = tab.locator('.opt:not([disabled])').first();
        if (await first.count()) await first.click();
        else await tab.getByRole('button', { name: "I don't know", exact: true }).click();
        await tab.getByRole('button', { name: i + 1 === size ? 'See results' : 'Next', exact: true }).click();
      }
      await tab.locator('.result').waitFor();
      await tab.clock.runFor(48);
      if (!await burstVisible()) fail(`the ${reducedMotion} results fixture did not paint confetti`);
    };
    await tab.clock.pauseAt((await tab.evaluate(() => Date.now())) + 1000);
    await stage.click();
    await finish();
    await tab.clock.runFor(1800);
    if (await burstVisible()) fail(`the ${reducedMotion} confetti does not clear at natural completion`);
    else pass(`the ${reducedMotion} confetti clears at natural completion`);
    const changeMotion = async (system, app) => {
      await tab.emulateMedia({ reducedMotion: system });
      await tab.clock.runFor(32);
      await tab.locator(`.app[data-motion="${app}"]`).waitFor({ timeout: 2500 });
      await tab.clock.runFor(48);
    };
    if (reducedMotion === 'no-preference') {
      const clears = await tab.evaluate(() => window.confettiClears);
      await changeMotion('reduce', 'reduced');
      if (await burstVisible()) fail('enabling reduced motion replays finished confetti');
      await changeMotion('no-preference', 'full');
      if (await burstVisible() || await tab.evaluate(() => window.confettiClears) > clears + 1) fail('returning to full motion replays finished confetti');
      else pass('changing the system preference does not replay finished confetti');
    }
    await tab.getByRole('button', { name: 'Run it again', exact: true }).click();
    await finish();
    await tab.getByRole('button', { name: 'Back to Los Cimientos', exact: true }).click();
    await tab.locator('.region-screen').waitFor();
    if (await burstVisible()) fail(`leaving results leaves ${reducedMotion} confetti on the region screen`);
    else pass(`leaving results clears ${reducedMotion} confetti`);
    const clearsOnExit = await tab.evaluate(() => window.confettiClears);
    await tab.getByRole('button', { name: /^Ruta/ }).click();
    await tab.locator('.map-screen').waitFor();
    await tab.clock.runFor(500);
    if (await burstVisible()) fail(`the ${reducedMotion} confetti remains on the map`);
    if (await tab.evaluate(() => window.confettiClears) !== clearsOnExit) fail(`the ${reducedMotion} confetti still updates the canvas after exit`);
    else pass(`the ${reducedMotion} confetti stops writing to the canvas after exit`);
    if (reducedMotion === 'no-preference') {
      await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
      await stage.click();
      await finish();
      const result = tab.locator('.result');
      await result.evaluate((el) => { window.openResult = el; });
      await changeMotion('reduce', 'reduced');
      const clears = await tab.evaluate(() => window.confettiClears);
      await tab.clock.runFor(500);
      if (await burstVisible() || await tab.evaluate(() => window.confettiClears) !== clears ||
          !await result.evaluate((el) => window.openResult === el)) fail('enabling reduced motion does not stop the active burst in place');
      else pass('enabling reduced motion stops the active burst without leaving results');
    }
    await context.close();
  }

  /* The result reports this mission's longest streak, not the total or a prior best. */
  {
    const context = await browser.newContext({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Calle")) .node');
    await tab.getByRole('button', { name: /^Reconocimiento/ }).click();
    const answers = await tab.evaluate(() => Object.fromEntries(window.MX.mexicanismos.map((row) => [row.en, row.mx])));
    for (const [pattern, score, combo] of [
      [[true, true, true, true, true, true], '6 of 6', '6'],
      [[true, true, false, true, true, false], '4 of 6', '2'],
    ]) {
      for (const [i, right] of pattern.entries()) {
        const prompt = await tab.locator('.prompt').textContent();
        if (!answers[prompt]) throw new Error(`missing La Calle answer for ${prompt}`);
        const input = tab.locator('.answer-input');
        await input.fill(right ? answers[prompt] : 'zzzz');
        await input.press('Enter');
        await tab.getByRole('button', { name: i === pattern.length - 1 ? 'See results' : 'Next', exact: true }).click();
      }
      await tab.setViewportSize({ width: 280, height: 600 });
      const streak = tab.locator('.tally-cell').filter({ has: tab.getByText('most correct in a row', { exact: true }) });
      if (await streak.count() !== 1 || await streak.locator('.tally-n').textContent() !== combo ||
          await tab.locator('#mission-result-score').textContent() !== score) fail(`results do not distinguish ${combo} in a row from ${score}`);
      else pass(`results distinguish ${combo} in a row from ${score}`);
      await assertCardFits(tab, `the La Calle result for ${score} at 280×600`);
      if (combo === '6') {
        const mark = tab.locator('.result-screen .mission-top .mission-count');
        if (!await mark.isVisible() || await mark.textContent() !== '✓' || await mark.getAttribute('aria-hidden') !== 'true') {
          fail('a perfect Recon run does not retain its decorative check mark');
        } else pass('a perfect Recon run retains its decorative check mark');
        await tab.setViewportSize({ width: 360, height: 640 });
        await tab.getByRole('button', { name: 'Run it again', exact: true }).click();
      }
    }
    await tab.getByRole('button', { name: 'Back to the region', exact: true }).press('Enter');
    const recon = tab.locator('.stage-btn[data-mode="plain"]');
    const signature = tab.locator('.stage-btn').nth(1);
    const returnedToRecon = await recon.evaluate((el) => {
      const button = el.getBoundingClientRect();
      const scroll = el.closest('.scroll-box').getBoundingClientRect();
      return el === document.activeElement && button.top >= scroll.top - 1 && button.bottom <= scroll.bottom + 1;
    });
    await tab.keyboard.press('Tab');
    if (!returnedToRecon || !await signature.evaluate((el) => el === document.activeElement)) {
      fail('the results header did not restore visible mission focus and forward Tab order at 280×600');
    } else pass('the results header focuses the finished mission before the next stage at 280×600');
    await recon.press('Enter');
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).press('Enter');
    if (await recon.evaluate((el) => el === document.activeElement)) fail('leaving an active mission unexpectedly restores results focus');
    else pass('leaving an active mission does not use results focus');
    await context.close();
  }

  /* A miss is due after results, not after closing and reopening the app. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Calle")) .node');
    // The minimum roll draws the first card, car, in the fresh and retry pools.
    await tab.evaluate(() => { Math.random = () => 0; });
    const stage = tab.getByRole('button', { name: /^Reconocimiento/ });
    const size = Number(await stage.locator('.stage-size').textContent());
    await stage.click();
    const answers = await tab.evaluate(() => Object.fromEntries(window.MX.mexicanismos.map((row) => [row.en, row.mx])));
    const prompt = tab.locator('.mission .prompt');
    const input = tab.locator('.mission .answer-input');
    const schedule = tab.locator('.mission .feedback .sched');
    for (let i = 0; i < size; i++) {
      const word = await prompt.textContent();
      if ((word === 'car') !== (i === 0)) fail('the La Calle fixture did not draw car only on the first card');
      await input.fill(i === 0 ? 'zzzz' : answers[word]);
      await input.press('Enter');
      if (i === 0) {
        if (await schedule.textContent() !== 'Due for review when you finish this round') fail('the miss feedback gives the wrong review time');
        else pass('the miss feedback says review is due at the end of the round');
        if (await tab.evaluate(() => !!JSON.parse(localStorage.getItem('mx-pwa:mx:progress'))?.items?.['mex:carro'])) {
          fail('the miss was saved before the round ended');
        }
        await assertCardFits(tab, 'the La Calle miss feedback at 280×600');
      } else if (i === 1) {
        if (await schedule.textContent() !== 'Scheduled again in 3 days') fail('the first correct answer no longer shows the 3-day interval');
        else pass('the first correct answer still shows the 3-day interval');
      }
      await tab.getByRole('button', { name: i === size - 1 ? 'See results' : 'Next', exact: true }).click();
    }
    if (!await tab.getByText('Reset and due now', { exact: true }).isVisible()) fail('results do not report the missed card as due now');
    await tab.waitForFunction(() => !!JSON.parse(localStorage.getItem('mx-pwa:mx:progress'))?.items?.['mex:carro']);
    const review = await tab.evaluate(() => JSON.parse(localStorage.getItem('mx-pwa:mx:progress')).items['mex:carro']);
    if (review.interval !== 0 || review.due !== review.last || review.wrong !== 1) fail('the miss did not save as due at the time of recording');
    await tab.getByRole('button', { name: 'Run it again', exact: true }).click();
    if (await prompt.textContent() !== 'car') fail('a due card cannot be drawn again in the same session with the fixed roll');
    else pass('the missed card can return immediately in a new round');
    await context.close();
  }

  /* Two Ambush misses with the same answer still identify both questions. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.clock.setFixedTime(new Date(2026, 11, 2, 12));
    await tab.goto(base + '/index.html');
    await tab.getByRole('button', { name: /^El Pasado,/ }).click();
    const stage = tab.locator('.stage-btn[data-mode="ambush"]');
    const size = Number(await stage.locator('.stage-size').textContent());
    const round = await tab.evaluate(async (size) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const { buildRound } = await import('./src/lib/srs.js');
      const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
      for (let seed = 1; seed <= 2000; seed++) {
        Math.random = rng(seed);
        const cards = buildRound(poolFor('past', 'ambush'), size, {}, Date.now());
        if (['asp:cuando-nino', 'asp:la-edad'].every((id) => cards.some((card) => card.id === id))) {
          Math.random = rng(seed);
          return cards.map(({ id, q, a }) => ({ id, q, a }));
        }
      }
      throw new Error('cannot draw both tenía cards in one Ambush');
    }, size);
    const misses = new Map([['asp:cuando-nino', ['tuve', 'tenía miedo']], ['asp:la-edad', ['tuvo', 'tenía 20 años']]]);
    await stage.click();
    const mission = tab.locator('.mission.mode-ambush');
    const expected = [];
    for (const [index, { id, q, a }] of round.entries()) {
      const prompt = await mission.locator('.prompt').evaluate((el) =>
        [...el.childNodes].map((node) => node.matches?.('.blank') ? '⌷' : node.textContent).join(''));
      if (prompt !== q) throw new Error(`the Ambush results test did not draw ${id}`);
      const miss = misses.get(id);
      await mission.getByRole('button', { name: miss?.[0] ?? a, exact: true }).click();
      if (!await mission.locator(`.verdict-${miss ? 'bad' : 'good'}`).count()) fail(`the results fixture graded ${id} incorrectly`);
      if (miss) expected.push(miss[1]);
      await mission.getByRole('button', { name: index + 1 < round.length ? 'Next' : 'See results', exact: true }).click();
    }
    const result = tab.locator('.result-screen');
    const chips = result.locator('.requeue-l span');
    await result.getByText('Reset and due now', { exact: true }).waitFor();
    const labels = await chips.allTextContents();
    const visible = await chips.evaluateAll((els) => els.every((el) => el.scrollWidth <= el.clientWidth + 1));
    if (JSON.stringify(labels) !== JSON.stringify(expected) || !visible) fail(`the two tenía misses are ambiguous or clipped: ${labels.join(', ')}`);
    else pass('Ambush results distinguish the two tenía misses without clipped text at 280×600');
    await tab.waitForFunction((ids) => {
      const items = JSON.parse(localStorage.getItem('mx-pwa:mx:progress'))?.items;
      return ids.every((id) => !!items?.[id]);
    }, [...misses.keys()], { timeout: 3000 });
    const saved = await tab.evaluate(() => JSON.parse(localStorage.getItem('mx-pwa:mx:progress')).items);
    if ([...misses.keys()].some((id) => saved[id]?.wrong !== 1 || saved[id]?.interval !== 0 || saved[id]?.due !== saved[id]?.last)) {
      fail('the two Ambush misses did not save separately as due now');
    }
    await assertCardFits(tab, 'the two tenía misses at 280×600');
    await context.close();
  }

  /* The seeded Arena run packs several long labels onto a narrow report. */
  {
    const context = await browser.newContext({ viewport: { width: 360, height: 640 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      let a = 38;
      Math.random = () => {
        a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      };
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Arena")) .node');
    await tab.click('.stage-btn:not([disabled])');
    for (let i = 0; i < 12; i++) {
      const firstOption = tab.locator('.opt:not([disabled])').first();
      if (await firstOption.count()) await firstOption.click();
      else await tab.getByRole('button', { name: "I don't know", exact: true }).click();
      await tab.getByRole('button', { name: i < 11 ? 'Next' : 'See results', exact: true }).click();
    }
    const labels = await tab.locator('.requeue-l span:not(.more)').allTextContents();
    if (labels.length !== 5 || !labels.includes('Telling apart two words spelled the same') ||
        !labels.includes('¿A qué hora llega el camión?')) fail('the seeded Arena run does not have its long missed-card labels');
    await tab.setViewportSize({ width: 280, height: 600 });
    if (await assertCardFits(tab, 'the seeded Arena results at 280×600')) pass('the seeded Arena results fit at 280×600');
    const fits = await tab.locator('.mission-body.report').evaluate((body) => {
      const frame = body.getBoundingClientRect();
      const panel = body.querySelector('.requeue').getBoundingClientRect();
      const footer = body.nextElementSibling.getBoundingClientRect();
      return panel.top >= frame.top - 1 && panel.bottom <= frame.bottom + 1 &&
        footer.top >= frame.bottom - 1 && footer.bottom <= window.innerHeight + 1;
    });
    if (!fits) fail('the seeded missed-card panel or results footer extends beyond its bounds');
    const button = tab.getByRole('button', { name: 'Run it again', exact: true });
    await tab.keyboard.press('Tab');
    if (!await button.evaluate((el) => document.activeElement === el)) fail('the seeded Arena results footer is not keyboard reachable');
    await assertPageFixed(tab, 'the seeded Arena results');
    for (const [width, height] of [[568, 320], [740, 360]]) {
      await tab.setViewportSize({ width, height });
      const lines = await tab.locator('.tally-streak .tally-l').evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getClientRects().length;
      });
      if (lines !== 1) fail(`the result streak adds unnecessary lines at ${width}×${height}`);
      else pass(`the result streak fits on one line at ${width}×${height}`);
    }
    await context.close();
  }

  /* Long Codex headings must wrap without displacing the chapter controls. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'Four that change', exact: true }).click();
    const heading = tab.getByRole('heading', { name: 'Four verbs change meaning, not just tense', exact: true });
    const previous = 'Which one, and why';
    const previousHeading = tab.getByRole('heading', { name: previous, exact: true });
    const titleState = () => tab.evaluate(() => {
      const box = document.querySelector('.codex .screen-title');
      return { heading: box?.querySelector('h2')?.textContent ?? null, offset: box?.scrollTop ?? null,
        scrollHeight: box?.scrollHeight ?? null, clientHeight: box?.clientHeight ?? null };
    });
    const back = async (where) => {
      await tab.getByRole('button', { name: '‹ Back', exact: true }).press('Enter');
      try {
        await previousHeading.waitFor({ timeout: 3000 });
        return true;
      } catch {
        fail(`Codex Back at ${where}: expected heading “${previous}”, got ${JSON.stringify(await titleState())}`);
        return false;
      }
    };
    const scroller = tab.locator('.codex .scroll-box');
    for (const scale of [1, 2]) {
      const result = await heading.evaluate((el, scale) => {
        const initialSize = parseFloat(getComputedStyle(el).fontSize);
        el.style.setProperty('transition', 'none', 'important');
        if (scale !== 1) el.style.fontSize = `${initialSize * scale}px`;
        const box = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()];
        const codex = el.closest('.codex');
        const footer = codex.querySelector('.screen-foot').getBoundingClientRect();
        const body = codex.querySelector('.scroll-box').getBoundingClientRect();
        const dock = document.querySelector('.dock').getBoundingClientRect();
        return {
          correctSize: parseFloat(getComputedStyle(el).fontSize) === initialSize * scale,
          fullTitle: lines.length > 0 && lines.every((line) => line.left >= box.left - 1 && line.right <= box.right + 1 &&
            line.top >= box.top - 1 && line.bottom <= box.bottom + 1),
          bodyVisible: body.height > 0 && box.bottom <= body.top,
          footerVisible: footer.top >= body.bottom && footer.bottom <= dock.top + 1,
        };
      }, scale);
      if (!result.correctSize || !result.fullTitle || !result.bodyVisible || !result.footerVisible) {
        fail(`the Codex heading or navigation clips at ${scale * 100}%: ${JSON.stringify(result)}`);
      } else pass(`the full Codex heading and footer fit at ${scale * 100}%`);
    }
    await tab.waitForSelector('.codex .scroll-box[tabindex="0"]');
    await scroller.press('End');
    await tab.waitForFunction(() => {
      const box = document.querySelector('.codex .scroll-box');
      return box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
    });
    if (await back('320×640')) pass('the enlarged Codex keeps keyboard body scrolling and chapter navigation');

    await tab.setViewportSize({ width: 280, height: 360 });
    await tab.getByRole('button', { name: 'Four that change', exact: true }).click();
    const exit = tab.getByRole('button', { name: 'Back to the region', exact: true });
    const titleBox = tab.getByRole('region', { name: 'Chapter heading', exact: true });
    await exit.focus();
    await tab.keyboard.press('Tab');
    const titleFocused = await titleBox.evaluate((el) => el === document.activeElement);
    const exitBefore = await exit.boundingBox();
    await tab.keyboard.press('End');
    await tab.waitForFunction(() => {
      const box = document.querySelector('.codex .screen-title');
      return box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 1;
    });
    const exitAfter = await exit.boundingBox();
    const short = await heading.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const lastLine = [...range.getClientRects()].at(-1);
      const title = el.closest('.screen-title').getBoundingClientRect();
      const body = document.querySelector('.codex .scroll-box').getBoundingClientRect();
      const footer = document.querySelector('.codex .screen-foot').getBoundingClientRect();
      const dock = document.querySelector('.dock').getBoundingClientRect();
      return lastLine.top >= title.top - 1 && lastLine.bottom <= title.bottom + 1 &&
        body.height > 0 && footer.bottom <= dock.top + 1;
    });
    if (!short || !titleFocused || exitBefore.y !== exitAfter.y) fail('the enlarged heading, exit, or footer is unreachable at 280×360');
    else pass('an enlarged Codex heading can scroll while the exit and footer stay reachable at 280×360');
    const beforeBack = await titleState();
    if (!(beforeBack.offset > 0)) fail(`Codex title was not scrolled before Back at 280×360: ${JSON.stringify(beforeBack)}`);
    if (await back('280×360')) {
      try {
        await tab.waitForFunction((expected) => {
          const box = document.querySelector('.codex .screen-title');
          return box?.querySelector('h2')?.textContent === expected && box.scrollTop === 0;
        }, previous, { timeout: 3000 });
        pass('Codex Back opens the previous chapter and resets title scrolling at 280×360');
      } catch {
        fail(`Codex title did not reset at 280×360 (expected 0px): ${JSON.stringify(await titleState())}`);
      }
    }
    await context.close();
  }

  /* At 200% text size, the definition must scroll without moving Close. */
  for (const [width, inset] of [[320, 0], [280, 47]]) {
    const context = await browser.newContext({ viewport: { width, height: 568 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    if (inset) {
      const cdp = await context.newCDPSession(tab);
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: inset, right: inset } });
    }
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
    await tab.click('.codex-link');
    await tab.addStyleTag({ content: '.gloss-term {font-size:34px} .gloss-what {font-size:29px} .gloss-ex {font-size:25px}' });
    const term = tab.locator('.codex-body .term-link').filter({ hasText: /^subjunctive$/i }).first();
    await term.click();
    const dialog = tab.getByRole('dialog', { name: 'subjunctive', exact: true });
    const body = dialog.getByRole('region', { name: 'Definition', exact: true });
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    await dialog.waitFor();
    if (!await body.count()) fail('the enlarged glossary has no keyboard-scrollable definition');
    else {
      // A CDP acknowledgement can precede the renderer applying the insets.
      const padding = Math.max(24, inset);
      await tab.waitForFunction((expected) => {
        const { paddingTop, paddingRight } = getComputedStyle(document.querySelector('.gloss-backdrop'));
        return paddingTop === `${expected}px` && paddingRight === `${expected}px`;
      }, padding, { timeout: 5000 });
      const geometry = () => dialog.evaluate((el) => {
        const { paddingTop, paddingRight } = getComputedStyle(el.parentElement);
        return {
          dialog: el.getBoundingClientRect().toJSON(),
          close: el.querySelector('.gloss-close').getBoundingClientRect().toJSON(),
          paddingTop, paddingRight,
        };
      });
      const fits = (rect) => rect.left >= 0 && rect.top >= inset &&
        rect.right <= width - inset + 1 && rect.bottom <= 569;
      const before = await geometry();
      if (!fits(before.dialog) || !fits(before.close)) {
        fail(`the enlarged glossary extends outside the usable ${width}px viewport: ${JSON.stringify(before)}`);
      }
      const isAtEnd = () => {
        const scroller = document.querySelector('.gloss-body');
        const example = scroller.querySelector('.gloss-ex').getBoundingClientRect();
        return scroller.scrollTop > 0 && example.bottom <= scroller.getBoundingClientRect().bottom + 1;
      };
      if (!await close.evaluate((el) => el === document.activeElement)) fail('the enlarged glossary does not focus Close on entry');
      await tab.keyboard.press('Tab');
      if (!await body.evaluate((el) => el === document.activeElement)) fail('Tab does not focus the glossary definition');
      await tab.keyboard.press('End');
      await tab.waitForFunction(isAtEnd, null, { timeout: 3000 });
      pass('the enlarged glossary example is reachable by keyboard');
      const reset = await body.evaluate((el) => { el.scrollTop = 0; return el.scrollTop === 0; });
      if (!reset) fail('the wheel check inherited the keyboard scroll position');
      const wheelDistance = await body.evaluate((el) => el.scrollHeight);
      await body.hover();
      await tab.mouse.wheel(0, wheelDistance);
      await tab.waitForFunction(isAtEnd, null, { timeout: 3000 });
      pass('the enlarged glossary example is reachable by mouse wheel');
      const after = await geometry();
      if (!fits(after.close) || Math.abs(after.close.y - before.close.y) > 1 || Math.abs(after.close.x - before.close.x) > 1) {
        fail(`scrolling moves Close out of its fixed position: ${JSON.stringify({ before, after })}`);
      }
      await tab.keyboard.press('Shift+Tab');
      if (!await close.evaluate((el) => el === document.activeElement)) fail('Shift+Tab does not return to Close');
    }
    await assertPageFixed(tab, 'the enlarged glossary');
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (!await term.evaluate((el) => el === document.activeElement)) fail('closing the enlarged glossary does not restore focus to the term');
    else pass('Escape restores focus to the glossary term');
    await context.close();
  }

  /* The glossary. A drill that offers "Subjunctive" as an answer and never
     says what one is explains nothing, so the terms in a card's instruction
     and in its explanation are clickable — and the definition has to open in
     place rather than navigating away, because leaving the drill to look
     something up is how a session ends. */
  {
    await open.click('.dock-btn[aria-label^="Ruta"]');
    await open.waitForTimeout(120);
    await open.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    await open.click(".codex-link");
    await open.waitForSelector(".codex", { timeout: 5000 });

    const terms = await open.$$(".term-link");
    if (!terms.length) fail("no grammar term in the codex is clickable");
    else {
      const word = (await terms[0].textContent()).trim();
      await terms[0].click();
      await open.waitForSelector(".gloss-card", { timeout: 3000 });
      const definition = await open.$eval(".gloss-what", (e) => e.textContent.trim()).catch(() => "");
      if (definition.length < 15) fail(`"${word}" opened a definition of ${definition.length} characters`);
      else pass(`a grammar term opens its definition in place ("${word}")`);
      await assertPageFixed(open, "a definition over the codex");

      await open.keyboard.press("Escape");
      await open.waitForTimeout(220);
      if (await open.$(".gloss-card")) fail("Escape did not close the definition");
      else pass("  and Escape closes it");
    }

    /* And inside a mission, where the explanation is the thing being read. */
    await open.click('.icon-btn[aria-label="Back to the region"]');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    await open.click(".stage-btn:not([disabled])");
    await open.waitForSelector(".mission", { timeout: 5000 });

    const inCard = await open.$(".qwrap .term-link");
    if (!inCard) pass("  (this card's instruction happens to use no glossary term)");
    else {
      await inCard.click();
      await open.waitForSelector(".gloss-card", { timeout: 3000 });
      /* Space belongs to the definition while it is open — the mission's own
         handler advances on Space, and both firing would answer a card the
         learner never saw. */
      const before = await open.$eval(".mission-count", (e) => e.textContent.trim());
      await open.keyboard.press(" ");
      await open.waitForTimeout(250);
      const after = await open.$eval(".mission-count", (e) => e.textContent.trim());
      if (before !== after) fail(`Space over an open definition advanced the mission (${before} → ${after})`);
      else pass("  and a definition open over a card holds on to the keyboard");
      await open.keyboard.press("Escape");
      await open.waitForTimeout(200);
    }
    await open.click('.icon-btn[aria-label="Leave this mission"]');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
  }

  /* The clock has to actually run out, and running out has to behave like any
     other failed attempt: the answer and the reason, not a skipped card. */
  {
    await open.click('.dock-btn[aria-label^="Ruta"]');
    await open.waitForTimeout(120);
    await open.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    await open.click('.stage-btn[data-mode="ambush"]');
    await open.waitForSelector(".mission.mode-ambush", { timeout: 5000 });

    const before = await open.$eval(".clock > i", (e) => parseFloat(e.style.width));
    await open.waitForTimeout(1400);
    const during = await open.$eval(".clock > i", (e) => parseFloat(e.style.width)).catch(() => null);
    if (during === null || during >= before) fail(`the ambush clock did not run down (${before}% then ${during}%)`);
    else pass("the clock runs down on a card answered by choosing");

    const term = open.locator('.prompt-sub .term-link').first();
    await term.click();
    await open.waitForSelector('.gloss-card');
    await open.$eval('.ambush-opt', (el) => el.focus());
    if (!(await open.locator('.gloss-card').evaluate((el) => el.contains(document.activeElement)))) fail('background answer received focus behind the glossary');
    await open.keyboard.press('Tab');
    if (!(await open.locator('.gloss-card').evaluate((el) => el.contains(document.activeElement)))) fail('Tab escaped the glossary dialog');
    await open.keyboard.press('Shift+Tab');
    if (!(await open.locator('.gloss-card').evaluate((el) => el.contains(document.activeElement)))) fail('Shift+Tab escaped the glossary dialog');
    const pausedAt = await open.$eval('.clock > i', (e) => parseFloat(e.style.width));
    await open.waitForTimeout(8000);
    const pausedAfter = await open.$eval('.clock > i', (e) => parseFloat(e.style.width)).catch(() => null);
    if (pausedAfter === null || Math.abs(pausedAfter - pausedAt) > 2 || await open.$('.feedback')) fail('the clock ran out while the glossary was open');
    else pass('the glossary holds focus and pauses the timed card');
    await open.keyboard.press('Escape');
    if (!(await term.evaluate((el) => el === document.activeElement))) fail('closing the glossary did not restore focus to its term');
    await term.click();
    await open.waitForSelector('.gloss-card');
    await open.waitForTimeout(500);
    await open.keyboard.press('Escape');

    /* The clock must resume from its earlier position, not restart at seven seconds. */
    await open.waitForSelector(".feedback", { timeout: 6500 });
    const timedOut = await open.evaluate(() => ({
      verdict: (document.querySelector(".verdict-text") || {}).textContent || "",
      why: ((document.querySelector(".why") || {}).textContent || "").length,
      bad: !!document.querySelector(".verdict-bad"),
    }));
    if (!timedOut.bad) fail("running out of time was not recorded as a miss");
    else pass("running out of time counts as a miss");
    if (!/answer is/.test(timedOut.verdict) || timedOut.why < 20) {
      fail("a timed-out card did not show its answer and its reason");
    } else pass("  and it still shows the answer and the reason");

    await open.click('.icon-btn[aria-label="Leave this mission"]');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
  }

  /* A Sudden Death miss ends the run without clearing the stage. On El o La
     the missed-card label must name the noun, not just the article. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.regions.gender = cleared(2);
    await context.addInitScript((value) => {
      localStorage.setItem('mx-pwa:mx:progress', value);
      Math.random = () => 0; // choose the first gender card
    }, JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    const sudden = tab.locator('.stage-btn[data-mode="sudden"]');
    const boss = tab.locator('.stage-btn[data-mode="boss"]');
    if (!await boss.isDisabled()) fail('the Sudden Death fixture started with the boss unlocked');
    await sudden.click();

    const noun = await tab.locator('.mission.mode-sudden .prompt').textContent();
    const article = await tab.evaluate((prompt) => window.MX.genderNouns.find(([word]) => word === prompt)?.[1], noun);
    if (!article) throw new Error(`gender card is missing an article: ${noun}`);
    await tab.locator('.mission .opt').filter({ hasText: article === 'el' ? /la$/ : /el$/ }).click();
    await tab.locator('.verdict-bad').waitFor();
    await tab.getByRole('button', { name: 'See how it ended', exact: true }).press('Enter');
    await tab.waitForSelector('.result', { timeout: 5000 });
    if (await tab.locator('.result-h').textContent() !== 'Run ended' || await tab.locator('.ring-l').textContent() !== '0 of 1') {
      fail('a first-card miss did not report a Sudden Death loss after one answer');
    } else pass('a miss ends Sudden Death on the spot and reports a loss');
    if (await tab.locator('.result-screen .mission-top .mission-count').isVisible()) fail('a Sudden Death loss shows the success check mark');
    else pass('a Sudden Death loss does not show a success check mark');
    await checkResultFocus(tab, 'a Sudden Death loss');

    const named = tab.locator('.requeue-l span');
    const expectedLabel = `${noun} → ${article}`;
    if (await named.count() !== 1 || await named.textContent() !== expectedLabel || await named.getAttribute('title') !== expectedLabel) {
      fail('the missed El o La card does not name the noun and correct article');
    } else pass('a missed El o La card names the noun and correct article');

    await tab.getByRole('button', { name: 'Back to El o La', exact: true }).click();
    await tab.waitForSelector('.region-screen');
    if (await sudden.getAttribute('data-done') !== 'false' || !await boss.isDisabled()) fail('dying in Sudden Death cleared the stage or unlocked the boss');
    else pass('a Sudden Death loss does not clear the stage or unlock the boss');
    await context.close();
  }

  /* The El Jefe briefing describes the draw without changing it. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.regions.rules = cleared(3);
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    const boss = tab.locator('.stage-btn[data-mode="boss"]');
    const note = boss.locator('.stage-text > em');
    const copy = 'Favors tough review cards. It can include new cards if you have not seen enough. Right answers wound it; misses heal it.';
    await note.scrollIntoViewIfNeeded();
    const readable = await note.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const clip = el.closest('.scroll-box').getBoundingClientRect();
      return [...range.getClientRects()].every((line) => line.width > 0 && line.left >= clip.left - 1 &&
        line.right <= clip.right + 1 && line.top >= clip.top - 1 && line.bottom <= clip.bottom + 1);
    });
    if (!readable || await note.textContent() !== copy || !(await boss.ariaSnapshot()).includes(copy)) {
      fail('the narrow El Jefe briefing does not explain the card mix and combat');
    } else pass('the narrow El Jefe briefing explains the card mix and combat');
    const size = Number(await boss.locator('.stage-size').textContent());
    const draws = await tab.evaluate(async (size) => {
      const { bossRound } = await import('./src/lib/srs.js');
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('rules', 'boss');
      const now = Date.UTC(2026, 0, 1);
      return [5, 11].map((knownCount) => {
        const seen = Object.fromEntries(pool.slice(0, knownCount).map(({ id }, i) =>
          [id, { right: 1, wrong: i ? 0 : 3, ease: 2.4, lapses: i ? 0 : 3, due: now }]));
        const ids = bossRound(pool, size, seen, now).map(({ id }) => id);
        return [ids.length, ids.filter((id) => !seen[id]).length, ids.filter((id) => seen[id]?.lapses > 0).length];
      });
    }, size);
    if (JSON.stringify(draws) !== '[[10,5,1],[10,0,1]]') fail(`the El Jefe draw changed: ${JSON.stringify(draws)}`);
    else pass('El Jefe fills 5 new slots with sparse history and draws only seen cards with enough history');
    await boss.click();
    await tab.locator('.mission.mode-boss').waitFor();
    await assertPageFixed(tab, 'El Jefe from the narrow region screen');
    await context.close();
  }

  /* The boss: a health bar that answers move, and lives that a miss spends. */
  {
    const context = await browser.newContext({ reducedMotion: 'no-preference', viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const open = await context.newPage();
    const start = Date.UTC(2025, 0, 1);
    // Pause before loading the app. Slow CI cannot let the flash timer expire.
    await open.clock.install({ time: start });
    await open.clock.pauseAt(start + 60_000);
    await open.goto(base + '/index.html');
    await open.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    const bossStage = open.locator('.stage-btn[data-mode="boss"]');
    const maxHp = Number(await bossStage.locator('.stage-size').textContent()) * 10;
    await bossStage.click();
    await open.waitForSelector(".mission.mode-boss", { timeout: 5000 });
    const width = () => open.$eval(".bosshp > i", (e) => parseFloat(e.style.width));
    const hearts = () => open.$$eval(".heart[data-on='true']", (els) => els.length);
    const lifeWidths = () => open.locator('.heart').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
    const initialLifeWidths = await lifeWidths();
    const checkLifeShapes = async (remaining, mode) => {
      const counter = open.locator('.hearts');
      const glyphs = (await counter.locator('.heart[aria-hidden="true"]').allTextContents()).join('');
      if (glyphs !== '♥'.repeat(remaining) + '♡'.repeat(3 - remaining) ||
          await counter.getAttribute('aria-label') !== `${remaining} lives left` ||
          (await lifeWidths()).join() !== initialLifeWidths.join()) {
        fail(`the Boss life counter does not show ${remaining} of 3 by shape in ${mode} with stable slots`);
      } else pass(`the Boss life counter shows ${remaining} of 3 by shape in ${mode}`);
    };
    const cdp = await context.newCDPSession(open);
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.bosshp' });
    const checkMeter = async (expectedHp) => {
      const expected = 100 * expectedHp / maxHp;
      const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
      const meter = nodes.find((node) => !node.ignored && node.role?.value === 'meter');
      const bounds = Object.fromEntries((meter?.properties ?? []).map(({ name, value }) => [name, value.value]));
      if (meter?.name?.value !== 'Boss health' || !Number.isFinite(meter?.value?.value) ||
          Math.abs(meter.value.value - expected) > 0.0001 || bounds.valuemin !== 0 || bounds.valuemax !== 100 ||
          Math.abs(await width() - expected) > 0.0001) {
        fail(`the accessible Boss health meter does not match the visible ${expected}%`);
      } else pass(`the accessible Boss health meter matches the visible ${expected}%`);
    };

    await checkMeter(maxHp);
    const startHp = await width();
    const startHearts = await hearts();
    if (startHp !== 100) fail(`the boss opened on ${startHp}% health`);
    if (startHearts !== 3) fail(`the boss fight opened with ${startHearts} lives`);
    await checkLifeShapes(3, 'normal colors');

    const answerGender = async (right) => {
      const noun = await open.locator('.mission .prompt').textContent();
      const article = await open.evaluate((prompt) => window.MX.genderNouns.find(([word]) => word === prompt)?.[1], noun);
      if (!article) throw new Error(`gender card is missing an article: ${noun}`);
      const answer = right ? article : article === 'el' ? 'la' : 'el';
      await open.locator('.mission .opt').nth(answer === 'el' ? 0 : 1).click();
      await open.waitForSelector(right ? '.verdict-good' : '.verdict-bad');
    };
    await answerGender(false);
    if (await width() !== 100 || await hearts() !== startHearts - 1 || await open.locator('.flash-heal').count()) {
      fail('a miss at full boss health showed healing, changed health, or did not spend one life');
    } else pass('a miss at full boss health spends a life without showing healing');
    await checkLifeShapes(2, 'normal colors');
    await open.locator('.mission-foot button').click();

    await answerGender(true);
    const hp = async () => Math.round(await width() * maxHp / 100);
    if (await hp() !== maxHp - 10) fail("right answer did not take 10 HP from the boss");
    else pass("right answers wound the boss");
    await checkMeter(maxHp - 10);

    const flash = open.locator('.flash-heal');
    let firstAnimation;
    for (const [restored, expectedHp, expectedLives] of [[7, maxHp - 3, 1], [3, maxHp, 0]]) {
      await open.locator('.mission-foot button').click();
      await answerGender(false);
      if ((await open.locator('.flash-heal').allTextContents()).join('') !== `+${restored}` || await hp() !== expectedHp || await hearts() !== expectedLives) {
        fail(`boss healing feedback or state is incorrect for +${restored} HP`);
      } else pass(`a miss spends a life and reports +${restored} HP restored`);
      await checkLifeShapes(expectedLives, 'normal colors');
      await checkMeter(expectedHp);
      if (restored === 7) {
        firstAnimation = await open.evaluateHandle(() => document.querySelector('.flash-heal')?.getAnimations()[0]);
        await open.clock.runFor(300);
      } else {
        const fresh = await open.evaluate((previous) => {
          const current = document.querySelector('.flash-heal')?.getAnimations()[0];
          return !!previous && !!current && current !== previous;
        }, firstAnimation);
        if (!fresh) fail('a rapid boss heal reused the preceding flash animation');
        else pass('a rapid boss heal starts a fresh flash animation');
        await firstAnimation.dispose();
      }
    }

    await open.clock.runFor(500);
    if (await flash.count() !== 1) fail('the first boss flash timer cleared the newer flash');
    else pass('the newer boss flash outlasts the previous timer');
    await open.locator('.mission-foot button').click();
    await checkResultFocus(open, 'a Boss loss');
    if (await open.locator('.result-h').textContent() !== 'It survived' ||
        await open.locator('.result-screen .mission-top .mission-count').isVisible()) fail('a Boss loss has the wrong headline or shows the success check mark');
    else pass('a Boss loss reports It survived without a success check mark');
    await open.getByRole('button', { name: 'Run it again', exact: true }).click();
    await open.waitForSelector('.mission.mode-boss .opt');
    if (await open.locator('.flash-slot .flash').count() || await hp() !== maxHp || await hearts() !== startHearts) {
      fail('a quick boss retry retains prior feedback or does not reset the fight');
    } else pass('a quick boss retry clears the previous fight’s flash');
    await open.emulateMedia({ forcedColors: 'active' });
    if (!await open.evaluate(() => matchMedia('(forced-colors: active)').matches)) fail('forced colors emulation is inactive');
    await checkLifeShapes(3, 'forced colors');
    await answerGender(false);
    await checkLifeShapes(2, 'forced colors');
    const colors = await open.locator('.heart').evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
    if (new Set(colors).size !== 1 || await hp() !== maxHp || await hearts() !== 2) {
      fail('the forced-colors Boss lives test did not exercise the same-color glyphs or preserve fight state');
    }
    await assertPageFixed(open, 'the Boss life counter at 280×600');
    await context.close();
  }

  /* An unanswered option must never look chosen. Hover survives a card change
     — answer with the mouse, advance with Enter, and the pointer is still over
     an option on the next card — so if hovering filled the button, every such
     card would open with one option looking already picked. */
  {
    await open.click('.dock-btn[aria-label^="Ruta"]');
    await open.waitForTimeout(120);
    await open.click('.map-cell:has(.node-label:text-is("El o La")) .node'); // all multiple choice
    await open.waitForSelector(".region-screen", { timeout: 5000 });
    await open.click(".stage-btn:not([disabled])"); // Recon: plain options, no clock
    await open.waitForSelector(".opt", { timeout: 5000 });

    const opts = await open.$$(".opt");
    const bgOf = (h) => h.evaluate((e) => getComputedStyle(e).backgroundColor);
    const borderOf = (h) => h.evaluate((e) => getComputedStyle(e).borderColor);

    const restBg = await bgOf(opts[0]);
    await opts[1].hover();
    await open.waitForTimeout(220); // the transition
    const [hoverBg, hoverBorder, otherBorder] = [await bgOf(opts[1]), await borderOf(opts[1]), await borderOf(opts[0])];

    if (hoverBg !== restBg) fail(`hovering an unanswered option fills it (${hoverBg} against ${restBg}); it reads as already chosen`);
    else pass("hovering an unanswered option does not make it look chosen");

    if (hoverBorder === otherBorder) fail("hovering an option changes nothing at all; the button has lost its affordance");
    else pass("  but it still highlights its border");

    /* Advancing destroys the button that had focus. Engines disagree about
       where focus goes next — Chromium picks <body>, iOS picks the next
       focusable element, which would be an option on the card that just
       appeared, drawn with a focus ring that reads as already chosen. The app
       parks focus itself so the outcome does not depend on the engine. */
    {
      const opt = await open.$(".opt:not([disabled])");
      await opt.click();
      await open.waitForTimeout(150);
      await open.click(".mission-foot button");
      await open.waitForTimeout(250);
      const focus = await open.evaluate(() => {
        const a = document.activeElement;
        return {
          onAnOption: !!(a && a.closest && a.closest(".opt")),
          where: a ? (a.className || a.tagName) : "(none)",
          ringed: [...document.querySelectorAll(".opt")].filter((e) => e.matches(":focus-visible")).length,
        };
      });
      /* Asserted positively. "not on an option" would pass on Chromium even
         with the fix removed, since Chromium falls back to <body> on its own —
         the check has to see the app actually placing focus. */
      if (focus.onAnOption) fail(`after advancing, focus landed on an option (${focus.where}) — it draws a ring that looks like a choice`);
      else if (!/mission-body/.test(focus.where)) fail(`after advancing, focus was left on "${focus.where}" rather than parked on the card; where it lands is then up to the browser`);
      else pass("after advancing, focus parks on the card, clear of the options");
      if (focus.ringed) fail(`${focus.ringed} option(s) show a focus ring on an unanswered card`);
    }

    /* and the fill is still what marks the answer once one is given */
    const fresh = await open.$$(".opt:not([disabled])"); // the card changed; the old handles are stale
    await fresh[0].click();
    await open.waitForTimeout(250);
    const marked = await open.$$eval(".opt[data-s]", (els) => els.length);
    if (!marked) fail("answering a card marked no option");
    else pass("answering still fills the option it marks");
  }
  await seeded.close();

  /* Best scores use different units. Keep their labels readable on narrow screens. */
  {
    const scoreContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await noWebfont(scoreContext);
    const save = JSON.parse(UNLOCKED);
    const scores = [83, 75, 14, 100];
    save.game.regions.rules = cleared(4);
    STAGES.forEach((stage, i) => { save.game.regions.rules.stages[stage].best = scores[i]; });
    await scoreContext.addInitScript((progress) => localStorage.setItem("mx-pwa:mx:progress", progress), JSON.stringify(save));
    const tab = await scoreContext.newPage();
    await tab.goto(base + "/index.html");
    await tab.locator('.map-cell:has(.node-label:text-is("Los Cimientos")) .node').click();
    const labels = tab.locator(".stage-best");
    const expected = ["Best: 83% correct", "Best: 75% correct", "Best: 14 correct", "Best: 100 HP removed"];
    for (const width of [390, 280]) {
      await tab.setViewportSize({ width, height: 844 });
      const actual = await labels.allTextContents();
      if (JSON.stringify(actual) !== JSON.stringify(expected)) fail(`best scores omit or mislabel their units at ${width}px`);
      else if (await labels.evaluateAll((nodes) => nodes.some((label) => {
        const row = label.closest(".stage-btn");
        const scroller = label.closest(".scroll-box");
        return row.scrollWidth > row.clientWidth + 1 || scroller.scrollWidth > scroller.clientWidth + 1;
      }))) {
        fail(`a best-score label overflows at ${width}px`);
      } else pass(`best-score units fit at ${width}px`);
    }
    await tab.addStyleTag({ content: ".stage-text b, .stage-text b em, .stage-text > em, .stage-best { font-size: 24px; }" });
    const scroller = tab.locator(".region-screen .scroll-box");
    for (const width of [390, 320, 280]) {
      await tab.setViewportSize({ width, height: 844 });
      const { overflow, overlaps } = await scroller.evaluate((el) => ({
        overflow: el.scrollWidth - el.clientWidth,
        overlaps: [...el.querySelectorAll(".stage-text")].some((text) => text.scrollWidth > text.clientWidth + 1),
      }));
      if (overflow > 1) fail(`enlarged stage text overflows by ${overflow}px at ${width}px`);
      else if (overlaps) fail(`enlarged stage text spills outside its column at ${width}px`);
      else pass(`enlarged stage text fits at ${width}px`);
    }
    await scoreContext.close();
  }

  /* Browser shortcut modifiers must not select a multiple-choice answer. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openCard = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
      await tab.click('.stage-btn[data-mode="plain"]');
      await tab.locator('.opt').first().waitFor();
    };
    const answered = () => tab.locator('.opt:disabled').count();
    await openCard();
    await tab.evaluate(() => {
      window.addEventListener('keydown', (event) => {
        if (event.key !== '1') return;
        window.missionDigit = { ctrl: event.ctrlKey, canceled: event.defaultPrevented };
      });
    });
    await tab.keyboard.press('Control+1');
    const ctrl = await tab.evaluate(() => window.missionDigit);
    if (!ctrl?.ctrl || ctrl.canceled || await answered()) fail('Control+1 is not delivered uncanceled without grading');
    else pass('Control+1 is delivered uncanceled without grading');
    for (const modifier of ['metaKey', 'altKey']) {
      if (await answered()) await openCard();
      const uncanceled = await tab.evaluate((key) => document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', [key]: true, bubbles: true, cancelable: true }),
      ), modifier);
      if (!uncanceled || await answered()) fail(`${modifier} with a digit is canceled or grades the card`);
      else pass(`${modifier} with a digit is not canceled and does not grade the card`);
    }
    if (await answered()) await openCard();
    await tab.evaluate(() => {
      document.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, cancelable: true }));
    });
    if (await answered()) {
      fail('a digit already canceled by another listener grades the card');
      await openCard();
    } else pass('a digit already canceled by another listener does not grade the card');
    const firstWasChosen = async () => {
      await tab.locator('.verdict').waitFor();
      const state = await tab.locator('.opt').first().getAttribute('data-s');
      return state === 'wrong' || (state === 'right' && await tab.locator('.verdict-good').count() === 1);
    };
    await tab.keyboard.press('1');
    if (!await firstWasChosen()) fail('plain 1 does not select the first choice');
    else pass('plain 1 still selects the first choice');
    await openCard();
    // Simulate a layout on which Shift produces the digit rather than punctuation.
    await tab.evaluate(() => document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: '1', shiftKey: true, bubbles: true, cancelable: true }),
    ));
    if (!await firstWasChosen()) fail('a layout that uses Shift for digits loses the answer shortcut');
    else pass('a layout that uses Shift for digits keeps the answer shortcut');
    await context.close();
  }

  /* Keep converter guesses within the Codex at 200% output text size. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.click('.codex-link');
    await tab.setViewportSize({ width: 280, height: 600 });
    const term = tab.locator('.codex').getByRole('button', { name: 'cognates', exact: true });
    await term.click();
    const dialog = tab.getByRole('dialog', { name: 'cognate', exact: true });
    await dialog.waitFor();
    const definition = await dialog.getByRole('region', { name: 'Definition', exact: true }).textContent();
    if (!definition.includes('come from the same older word') || !definition.includes('often look alike, but they do not have to') ||
        !await dialog.getByText('information and información; five and cinco.', { exact: true }).isVisible()) {
      fail('the La Fragua cognates link does not explain shared origin and show both examples');
    } else pass('the La Fragua cognates link explains shared origin without requiring similar spelling');
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (!await term.evaluate((el) => el === document.activeElement)) fail('closing the cognate definition does not restore focus');
    await assertPageFixed(tab, 'the La Fragua Codex at 280×600');
    await tab.setViewportSize({ width: 320, height: 640 });
    const machine = tab.locator('.machine');
    const out = machine.locator('.out');
    const input = machine.getByRole('textbox', { name: 'English word to convert' });
    const measure = () => out.evaluate(async (el) => {
      // Let the result render and the reduced-motion ending animation settle.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const stem = el.querySelector('.stem');
      const tail = el.querySelector('.tail');
      const scroll = el.closest('.scroll-box');
      const range = document.createRange();
      range.selectNodeContents(stem);
      const stemRects = [...range.getClientRects()];
      range.selectNodeContents(tail);
      const tailRects = [...range.getClientRects()];
      const bounds = el.getBoundingClientRect();
      const rects = [...stemRects, ...tailRects];
      return {
        text: el.textContent,
        tail: tail.textContent,
        fontSize: parseFloat(getComputedStyle(stem).fontSize),
        lines: new Set(rects.map((rect) => Math.round(rect.top))).size,
        fits: rects.every((rect) => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1) &&
          scroll.scrollWidth <= scroll.clientWidth + 1,
      };
    });
    await input.fill('information');
    const short = await measure();
    if (short.text !== 'información' || short.lines !== 1 || !short.fits) fail('the default converter result does not fit on one line');
    else pass('the default converter result fits on one line');
    await out.evaluate((el) => {
      const fontSize = parseFloat(getComputedStyle(el).fontSize);
      el.style.transition = 'none';
      el.style.fontSize = `${2 * fontSize}px`;
    });
    await input.fill('internationalization');
    const long = await measure();
    if (long.text !== 'internationalización' || long.tail !== 'ción' || long.fontSize !== 2 * short.fontSize ||
        long.lines < 2 || !long.fits ||
        !await machine.getByText('A matching ending does not guarantee a valid translation.', { exact: true }).isVisible()) {
      fail(`the enlarged converter result does not wrap with its highlighted ending and warning (${JSON.stringify(long)})`);
    } else pass('the enlarged converter result wraps without requiring sideways scrolling');
    await context.close();
  }

  /* The converter and -ize drill share the -izar spelling note. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    };
    const explains = (copy) => copy.includes('regular -ar endings') && copy.includes('z changes to c before e: organizar → organicé');
    await openRegion();
    await tab.click('.codex-link');
    const machine = tab.locator('.machine');
    await machine.getByRole('textbox', { name: 'English word to convert', exact: true }).fill('organize');
    const note = machine.locator('.machine-note');
    await note.scrollIntoViewIfNeeded();
    if (await machine.locator('.out').textContent() !== 'organizar' || !explains(await note.textContent())) {
      fail('the organize converter does not show organizar with the spelling note');
    } else pass('the organize converter shows organizar with the spelling note');
    for (const [answer, expected] of [['organizar', 'Correct'], ['organicé', 'The answer is organizar']]) {
      await openRegion();
      await tab.evaluate(async () => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('suffix', 'plain');
        const index = pool.findIndex((card) => card.id === 'sfx:-ize');
        if (index < 0) throw new Error('missing saved -ize card ID');
        let examples = pool.length;
        // Pick the first example in each suffix, then draw the -ize card first.
        Math.random = () => examples-- > 0 ? 0 : (index + 0.5) / pool.length;
      });
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      const input = mission.getByRole('textbox', { name: 'Your answer', exact: true });
      await input.fill(answer);
      await input.press('Enter');
      if (await mission.locator('.prompt').textContent() !== 'organize' ||
          await mission.locator('.verdict-text').textContent() !== expected ||
          !explains(await mission.locator('.feedback .why').textContent())) {
        fail(`the organize drill does not grade or explain ${answer} correctly`);
      } else pass(`the organize drill grades ${answer} and explains the spelling change`);
      await assertCardFits(tab, `the organize drill feedback for ${answer} at 280×600`);
    }
    await context.close();
  }

  /* Announce the converter's result, not every partial word. */
  {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.clock.install();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.click('.codex-link');
    const machine = tab.locator('.machine');
    const status = machine.getByRole('status');
    const input = machine.getByRole('textbox', { name: 'English word to convert' });
    const example = machine.getByRole('button', { name: 'university', exact: true });
    const focused = (locator) => locator.evaluate((el) => document.activeElement === el);
    const output = () => machine.locator('.out').textContent();
    if (await status.count() !== 1) fail('the converter has no accessible status');
    else {
      await tab.clock.pauseAt((await tab.evaluate(() => Date.now())) + 1000);
      if (await status.textContent() !== '' || await status.getAttribute('aria-atomic') !== 'true') {
        fail('the converter does not expose an initially empty, atomic status');
      }
      await example.focus();
      await tab.keyboard.press('Enter');
      const guess = 'Suffix rule guess: universidad';
      if (await output() !== 'universidad' || await status.textContent() !== guess || !await focused(example)) {
        fail('the converter does not announce the example guess without moving focus');
      } else pass('the converter exposes the example guess and keeps keyboard focus');
      await input.focus();
      await input.fill('ca');
      await tab.clock.runFor(200);
      await tab.keyboard.type('t');
      const noMatch = 'No rule matches that ending — try one below.';
      await tab.clock.runFor(399);
      if (await output() !== noMatch || await status.textContent() !== guess) fail('the converter delays the visible update or announces partial input');
      await tab.clock.runFor(1);
      if (await status.textContent() !== noMatch || !await focused(input)) fail('the converter does not expose the settled no-match message');
      else pass('the converter exposes the no-match message after typing stops');
      await input.dispatchEvent('compositionstart');
      await input.fill('information');
      await tab.clock.runFor(800);
      if (await output() !== 'información' || await status.textContent() !== noMatch) fail('the converter announces unfinished composition');
      await input.dispatchEvent('compositionend');
      await tab.clock.runFor(400);
      if (await status.textContent() !== 'Suffix rule guess: información') fail('the converter does not announce committed composition');
      else pass('the converter announces the guess after composition ends');
      await input.fill('');
      await tab.clock.runFor(400);
      if (await status.textContent() !== 'Waiting for a word.') fail('the converter leaves a stale status when the input is cleared');
      await input.fill('cat');
      await example.focus();
      await tab.keyboard.press('Enter');
      await tab.clock.runFor(400);
      if (await status.textContent() !== guess) fail('pending typing overwrites the converter example status');
      else pass('the converter example cancels a pending typed announcement');
    }
    await context.close();
  }

  /* The article exception depends on stress, not the first letter alone. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async (name) => {
      await tab.goto(base + '/index.html');
      await tab.click(`.map-cell:has(.node-label:text-is("${name}")) .node`);
    };
    const checkRule = (text, where) => {
      if (!/singular feminine nouns.*\bstressed a sound/.test(text) ||
          !text.includes('la alberca (unstressed)') || !text.includes('el agua fría')) {
        fail(`${where} omits the stress contrast or feminine agreement`);
      } else pass(`${where} explains the stress contrast and feminine agreement`);
    };
    await openRegion('El o La');
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'The exceptions', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('button', { name: 'Play el agua', exact: true }) });
    checkRule(await row.textContent(), 'the el agua Codex row');
    for (const [name, mod, prompt, answer] of [
      ['Los Cimientos', 'rules', 'agua · alma · área', 'el'],
      ['El o La', 'gender', 'alberca', 'la'],
    ]) {
      await openRegion(name);
      await tab.evaluate(async ({ mod, prompt }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor(mod, 'plain');
        const index = pool.findIndex((card) => card.q === prompt);
        if (index < 0) throw new Error(`missing article fixture: ${prompt}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, { mod, prompt });
      await tab.click('.stage-btn[data-mode="plain"]');
      if (await tab.locator('.mission .prompt').textContent() !== prompt) {
        fail(`did not draw article fixture ${prompt}`);
        continue;
      }
      await tab.locator('.mission .opt').filter({ hasText: new RegExp(`${answer}$`) }).click();
      await tab.locator('.verdict').waitFor();
      if (!await tab.locator('.verdict-good').count()) fail(`${prompt} no longer accepts ${answer}`);
      else pass(`${prompt} still accepts ${answer}`);
      if (mod === 'rules') {
        const feedback = tab.locator('.feedback .why');
        checkRule(await feedback.textContent(), 'the article rule verdict');
        await tab.setViewportSize({ width: 280, height: 360 });
        const link = feedback.getByRole('button', { name: 'feminine', exact: true }).first();
        await link.press('Enter');
        const dialog = tab.getByRole('dialog', { name: 'feminine', exact: true });
        const definition = await dialog.locator('.gloss-what').textContent();
        const example = dialog.locator('.gloss-ex');
        if (!definition.includes('usually take la in the singular') || !definition.includes('with a stressed a sound') ||
            !definition.includes('Agreement stays feminine') || await example.count() !== 1 ||
            await example.textContent() !== 'el agua fría (singular), las aguas frías (plural).') {
          fail('the feminine glossary does not explain el agua and feminine agreement');
        } else pass('the feminine glossary explains el agua fría without changing the answer');
        if (await example.count()) {
          await example.scrollIntoViewIfNeeded();
          if (!await example.evaluate((el) => {
            const frame = el.closest('.gloss-body').getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(el);
            return [...range.getClientRects()].every((line) => line.left >= frame.left - 1 && line.right <= frame.right + 1 &&
              line.top >= Math.max(0, frame.top) - 1 && line.bottom <= Math.min(innerHeight, frame.bottom) + 1);
          })) fail('the feminine examples are not reachable at 280×360');
        }
        await tab.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        if (!await link.evaluate((el) => el === document.activeElement)) fail('closing the feminine glossary does not return keyboard focus');
      }
    }
    await context.close();
  }

  /* The adjective glossary shows agreement without implying every form changes. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.getByRole('button', { name: /^Los Cimientos,/ }).click();
    await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('rules', 'plain');
      const index = pool.findIndex((card) => card.id === 'rul:sfx:-ous');
      if (index < 0) throw new Error('missing -ous suffix fixture');
      Math.random = () => (index + 0.5) / pool.length;
    });
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== '-ous') fail('the adjective glossary test did not draw -ous');
    const input = mission.getByRole('textbox', { name: 'Your answer' });
    await input.fill('-oso');
    await input.press('Enter');
    if (!await mission.locator('.verdict-good').count()) fail('the -ous drill no longer accepts -oso');
    await tab.setViewportSize({ width: 280, height: 360 });
    const link = mission.locator('.feedback .why').getByRole('button', { name: 'adjective', exact: true });
    await link.press('Enter');
    const dialog = tab.getByRole('dialog', { name: 'adjective', exact: true });
    const definition = await dialog.locator('.gloss-what').textContent();
    const example = dialog.locator('.gloss-ex');
    if (!definition.includes('agree in gender and number with the nouns they describe') ||
        !definition.includes('same form for masculine and feminine') ||
        await example.textContent() !== 'un actor famoso / una actriz famosa; un resultado probable / una causa probable / unas causas probables.') {
      fail('the adjective glossary does not show both kinds of gender agreement and a plural');
    } else pass('the adjective glossary explains both gender patterns without changing the suffix answer');
    await example.scrollIntoViewIfNeeded();
    if (!await example.evaluate((el) => {
      const frame = el.closest('.gloss-body').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].every((line) => line.left >= frame.left - 1 && line.right <= frame.right + 1 &&
        line.top >= Math.max(0, frame.top) - 1 && line.bottom <= Math.min(innerHeight, frame.bottom) + 1);
    })) fail('the adjective examples are not reachable at 280×360');
    await tab.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    if (!await link.evaluate((el) => el === document.activeElement)) fail('closing the adjective glossary does not return keyboard focus');
    await context.close();
  }

  /* Give learners the intended context before they choose the mood. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.moodSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.moodSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    for (const [key, ending, cue, answers, guess, verdict, start, spoken] of [
      ['cuandofut', ', me llamas.', 'You haven’t arrived yet. Which form fits?', ['llegas', 'llegues'], 'llegues', 'good'],
      ['cuandofut', ', me llamas.', 'You haven’t arrived yet. Which form fits?', ['llegas', 'llegues'], 'llegas', 'bad'],
      ['cuandofut', 'listo.', 'The order is still being prepared. Which form fits?', ['está', 'esté'], 'esté', 'good'],
      ['cuandofut', 'listo.', 'The order is still being prepared. Which form fits?', ['está', 'esté'], 'está', 'bad'],
      ['cuandohab', 'a casa, siempre ceno.', 'Which form fits?', ['llego', 'llegue'], 'llego', 'good'],
      ['porque', 'lloviendo.', 'Which form fits?', ['está', 'esté'], 'está', 'good', 'Me quedo en casa porque', 'Me quedo en casa porque está lloviendo.'],
      ['porque', 'lloviendo.', 'Which form fits?', ['está', 'esté'], 'esté', 'bad', 'Me quedo en casa porque', 'Me quedo en casa porque está lloviendo.'],
      ['porque', 'hambre.', 'Which form fits?', ['tengo', 'tenga'], 'tengo', 'good', 'Como porque', 'Como porque tengo hambre.'],
      ['mealegra', 'aquí.', 'Which form fits?', ['estás', 'estés'], 'estés', 'good', 'Me alegra que'],
      ['mealegra', 'aquí.', 'Which form fits?', ['estás', 'estés'], 'estás', 'bad', 'Me alegra que'],
    ]) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
      await tab.evaluate(async ({ key, ending }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const { buildRound } = await import('./src/lib/srs.js');
        const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        // Preview the first draw with no review history, then replay the seed in the mission.
        for (let seed = 1; seed <= 2000; seed++) {
          Math.random = rng(seed);
          const [first] = buildRound(poolFor('subjunctive', 'plain'), 6, {}, Date.now());
          if (first?.id === 'ss:' + key && first.q.endsWith(ending)) {
            Math.random = rng(seed);
            return;
          }
        }
        throw new Error(`cannot draw saved mood card ${key} ending in ${ending}`);
      }, { key, ending });
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      const prompt = mission.locator('.prompt');
      const instruction = mission.locator('.prompt-sub');
      const choices = mission.locator('.opt');
      const sentence = await prompt.textContent();
      if (!sentence.endsWith(ending) || (start && !sentence.startsWith(start)) || await instruction.innerText() !== cue ||
          !await instruction.isVisible() || await choices.count() !== 2 ||
          (await Promise.all(answers.map((answer) => choices.filter({ hasText: answer }).count()))).some((count) => count !== 1)) {
        fail(`${key} is missing its pre-answer cue, target sentence, or one of its two choices`);
      }
      if ((key === 'cuandofut' || start) && verdict === 'good') await assertCardFits(tab, `${guess} cue before answering at 280px`);
      await choices.filter({ hasText: guess }).click();
      if (!await mission.locator(`.verdict-${verdict}`).count()) fail(`${key} graded ${guess} incorrectly`);
      else pass(`${key} ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess} with the intended context`);
      if (spoken) {
        const why = await mission.locator('.feedback .why').textContent();
        if (!why.includes('Here, porque gives a reason the speaker presents as true, so it takes the indicative.')) fail(`${start} does not explain why this reason uses the indicative`);
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.moodSpeech)).join('|') !== spoken) fail(`${start} requests the wrong speech text`);
        await assertCardFits(tab, `${start} feedback at 280px`);
      }
    }
    await context.close();
  }

  /* Both formation paths name -ra before asking the learner to type it. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.formationSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.formationSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    for (const [verb, stemForm, ra, se] of [['hablar', 'hablaron', 'hablara', 'hablase'], ['tener', 'tuvieron', 'tuviera', 'tuviese']]) {
      for (const [guess, verdict] of [[ra, 'good'], [se, 'bad']]) {
        await tab.goto(base + '/index.html');
        await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
        await tab.evaluate(async (id) => {
          const { poolFor } = await import('./src/lib/decks.js');
          const pool = poolFor('subjunctive', 'plain');
          const index = pool.findIndex((card) => card.id === id);
          if (index < 0) throw new Error(`missing saved formation card ID: ${id}`);
          Math.random = () => (index + 0.5) / pool.length;
        }, `isf:${verb}`);
        await tab.locator('.stage-btn[data-mode="plain"]').click();
        const mission = tab.locator('.mission');
        const subtitle = mission.locator('.prompt-sub');
        if (await mission.locator('.prompt').textContent() !== verb || !await subtitle.isVisible() ||
            await subtitle.textContent() !== 'Type the -ra form of the yo imperfect subjunctive') {
          fail(`the ${verb} formation card does not ask for -ra before grading`);
        }
        await assertCardFits(tab, `the ${verb} formation prompt at 280×600`);
        const input = mission.getByRole('textbox', { name: 'Your answer' });
        await input.fill(guess);
        await input.press('Enter');
        if (!await mission.locator(`.verdict-${verdict}`).count() ||
            !(await mission.locator('.feedback .why').textContent()).includes(`${stemForm} → drop -ron → ${ra}.`)) {
          fail(`the ${verb} formation card changed grading or feedback for ${guess}`);
        } else pass(`the ${verb} formation card ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess}`);
        if (verdict === 'good') {
          await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
          if ((await tab.evaluate(() => window.formationSpeech)).join('|') !== ra) fail(`the ${verb} card requests the wrong speech text`);
        }
        await assertCardFits(tab, `the ${verb} formation feedback at 280×600`);
      }
    }
    await context.close();
  }

  /* A past purpose and a present aim can call for different subjunctive forms. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.purposeSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.purposeSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const cue = 'The goal was for you to know it then, not now.';
    const cases = [
      ['bs:para-que', 'Te lo dije para que lo ', cue, ['sepas', 'supieras'], 'supieras', 'good'],
      ['bs:para-que', 'Te lo dije para que lo ', cue, ['sepas', 'supieras'], 'sepas', 'bad'],
      ['si:dinero', 'Si ', 'Which form after si?', ['tendría', 'tuviera'], 'tuviera', 'good'],
      ['bs:queria-llegar', 'Quería que ', 'quería que · the main verb is in the past', ['llegaras', 'llegues'], 'llegaras', 'good'],
    ];
    for (const [id, start, expectedCue, options, guess, verdict] of cases) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
      const stage = tab.locator('.stage-btn[data-mode="ambush"]');
      const size = Number(await stage.locator('.stage-size').textContent());
      await tab.evaluate(async ({ id, size }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const { buildRound } = await import('./src/lib/srs.js');
        const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        for (let seed = 1; seed <= 2000; seed++) {
          Math.random = rng(seed);
          const [first] = buildRound(poolFor('subjunctive', 'ambush'), size, {}, Date.now());
          if (first?.id === id) { Math.random = rng(seed); return; }
        }
        throw new Error(`cannot draw saved subjunctive card ${id}`);
      }, { id, size });
      await stage.click();
      const mission = tab.locator('.mission.mode-ambush');
      const instruction = mission.locator('.prompt-sub');
      const choices = mission.locator('.ambush-opt');
      if (!(await mission.locator('.prompt').textContent()).startsWith(start) || !await instruction.isVisible() ||
          await instruction.textContent() !== expectedCue || (await choices.allTextContents()).sort().join('|') !== options.join('|')) {
        fail(`the ${id} drill lacks the expected context or either original choice`);
      }
      await assertCardFits(tab, `the ${id} prompt at 280×600`);
      await choices.getByText(guess, { exact: true }).click();
      if (!await mission.locator(`.verdict-${verdict}`).count()) fail(`${id} graded ${guess} incorrectly`);
      else pass(`${id} ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess} in the stated context`);
      const why = await mission.locator('.feedback .why').textContent();
      if (id === 'bs:para-que') {
        if (!why.includes('Supieras fits a purpose framed in the past. Sepas can fit when the speaker wants you to know it now.')) {
          fail('the para que feedback does not distinguish past purpose from present aim');
        }
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.purposeSpeech)).join('|') !== 'Te lo dije para que lo supieras.') fail('the para que card requests different speech');
      } else if (id === 'bs:queria-llegar' && !why.includes('A past main verb pulls the subjunctive back with it.')) {
        fail('the other backshift card lost its fallback explanation');
      }
    }
    await context.close();
  }

  /* The standalone porque trigger asks about a reason presented as true. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
    };
    const contextCue = 'because (presenting a reason as true)';
    await openRegion();
    await tab.click('.codex-link');
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'porque', exact: true }) });
    for (const filter of ['Everything', 'Stays indicative']) {
      await tab.getByRole('button', { name: filter, exact: true }).click();
      const cells = await row.getByRole('cell').allTextContents();
      if (cells.join('|') !== `porque|${contextCue}|Indicative`) fail(`the ${filter} table does not qualify porque`);
      else pass(`the ${filter} table qualifies porque as a reason presented as true`);
    }
    for (const [guess, right] of [['Indicative', true], ['Subjunctive', false]]) {
      await openRegion();
      await tab.evaluate(async () => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('subjunctive', 'ambush');
        const index = pool.findIndex((card) => card.id === 'trg:porque');
        if (index < 0) throw new Error('missing saved porque trigger ID');
        Math.random = () => (index + 0.5) / pool.length;
      });
      await tab.click('.stage-btn[data-mode="ambush"]');
      const mission = tab.locator('.mission.mode-ambush');
      const choices = mission.locator('.ambush-opt');
      const cue = mission.locator('.prompt-sub');
      if (await mission.locator('.prompt').textContent() !== 'porque' || !await cue.isVisible() ||
          await cue.textContent() !== `${contextCue} · what follows?` ||
          (await choices.allTextContents()).sort().join('|') !== 'Indicative|Subjunctive') {
        fail('the porque trigger lacks the asserted-reason cue or either original choice before grading');
      }
      await assertCardFits(tab, 'the porque Ambush prompt at 280×600');
      await choices.getByText(guess, { exact: true }).click();
      const feedback = await mission.locator('.feedback .why').textContent();
      if (!await mission.locator(right ? '.verdict-good' : '.verdict-bad').count() ||
          feedback !== 'Use the indicative when you present a reason as true. When you reject a proposed reason, the subjunctive is possible.') {
        fail(`the porque Ambush drill does not grade or explain ${guess} correctly`);
      } else pass(`the porque Ambush drill ${right ? 'accepts' : 'rejects'} ${guess} in the stated context`);
      await assertCardFits(tab, 'the porque Ambush feedback at 280×600');
    }
    await context.close();
  }

  /* A completed event after después de que does not require the indicative. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    for (const [answer, right] of [['Either mood', true], ['Indicative only', false]]) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
      await tab.evaluate(async () => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('subjunctive', 'plain');
        const index = pool.findIndex((card) => card.id === 'trg:después de que (past event)');
        if (index < 0) throw new Error('missing original después de que card ID');
        Math.random = () => (index + 0.5) / pool.length;
      });
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      await mission.locator('.opt').filter({ hasText: answer }).click();
      const why = await mission.locator('.feedback .why').textContent();
      if (await mission.locator('.prompt').textContent() !== 'después de que (past event)' ||
          !await mission.locator(right ? '.verdict-good' : '.verdict-bad').count() ||
          !/terminó la reunión.*terminara la reunión/s.test(why)) {
        fail(`the después de que drill does not explain or grade ${answer} correctly`);
      } else pass(`the después de que drill ${right ? 'accepts' : 'rejects'} ${answer} and explains both forms`);
    }
    await context.close();
  }

  /* Aspect prompts and feedback distinguish routines, background, and completed events. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.aspectSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.aspectSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const routineAndBackground = {
      'siempre-bici': ['Iba uses the imperfect to describe a childhood routine: riding to school by bike.', 'As a kid I always rode my bike to school.'],
      'todos-los-dias': ['Leía uses the imperfect to describe a past routine: reading the newspaper every day.', 'My grandfather read the newspaper every day.'],
      generalmente: ['Comprábamos uses the imperfect to describe a past routine: usually shopping at the market.', 'We generally shopped at the market.'],
      mientras: ['mientras — the state around an event, so the imperfect.', 'While I was making dinner, the phone rang.'],
    };
    const cases = [
      ['siempre-bici', 'De niño siempre ', 'en bicicleta a la escuela.', ['fui', 'iba'], 'iba', 'good'],
      ['todos-los-dias', 'Mi abuelo ', 'el periódico todos los días.', ['leía', 'leyó'], 'leía', 'good'],
      ['generalmente', 'Generalmente ', 'en el mercado.', ['comprábamos', 'compramos'], 'comprábamos', 'good'],
      ['mientras', 'Mientras ', 'la cena, sonó el teléfono.', ['preparaba', 'preparé'], 'preparaba', 'good'],
      ['cuando-nino', 'De niño, ya ', 'mucho miedo a los perros cuando llegó el cachorro.', ['tenía', 'tuve'], 'tenía', 'good'],
      ['cuando-nino', 'De niño, ya ', 'mucho miedo a los perros cuando llegó el cachorro.', ['tenía', 'tuve'], 'tuve', 'bad'],
      ['dos-veces', '', 'a Oaxaca dos veces el año pasado.', ['fui', 'iba'], 'fui', 'good'],
      ['empezo', 'La película ', 'a las ocho.', ['empezaba', 'empezó'], 'empezó', 'good'],
      ['empezo', 'La película ', 'a las ocho.', ['empezaba', 'empezó'], 'empezaba', 'bad'],
      ['interrupcion', 'Mientras yo cocinaba, alguien ', 'la puerta una sola vez y se fue.', ['tocó', 'tocaba'], 'tocó', 'good'],
      ['interrupcion', 'Mientras yo cocinaba, alguien ', 'la puerta una sola vez y se fue.', ['tocó', 'tocaba'], 'tocaba', 'bad'],
    ];
    for (const [id, start, end, options, guess, verdict] of cases) {
      const width = 280;
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
      const stage = tab.locator('.stage-btn[data-mode="ambush"]');
      const size = Number(await stage.locator('.stage-size').textContent());
      await tab.evaluate(async ({ id, size }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const { buildRound } = await import('./src/lib/srs.js');
        const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        for (let seed = 1; seed <= 2000; seed++) {
          Math.random = rng(seed);
          const [first] = buildRound(poolFor('past', 'ambush'), size, {}, Date.now());
          if (first?.id === `asp:${id}`) { Math.random = rng(seed); return; }
        }
        throw new Error(`cannot draw saved aspect card ${id}`);
      }, { id, size });
      await stage.click();
      const mission = tab.locator('.mission.mode-ambush');
      const sentence = await mission.locator('.prompt').textContent();
      const choices = mission.locator('.ambush-opt');
      if (!sentence.startsWith(start) || !sentence.endsWith(end) || (await choices.allTextContents()).sort().join('|') !== [...options].sort().join('|')) {
        fail(`the aspect card ${id} lacks its intended context or either original choice`);
      }
      const subtitle = mission.locator('.prompt-sub');
      const expectedSubtitle = id === 'empezo' ? 'Actual start, not the scheduled time. Preterite or imperfect?' : 'Preterite or imperfect?';
      if (!await subtitle.isVisible() || await subtitle.textContent() !== expectedSubtitle) {
        fail(`the ${id} aspect card does not show its intended subtitle before grading`);
      }
      if (id === 'empezo') {
        const withBlank = await mission.locator('.prompt').evaluate((el) =>
          [...el.childNodes].map((node) => node.matches?.('.blank') ? '⌷' : node.textContent).join(''),
        );
        if (withBlank !== 'La película ⌷ a las ocho.' ||
            await mission.getByRole('meter', { name: 'Mission countdown' }).getAttribute('aria-valuemax') !== '7') {
          fail('the movie-start card did not preserve the prompt and 7-second countdown');
        }
      }
      const checkMarketChoices = async (state) => {
        const fits = await choices.evaluateAll((buttons) => {
          if (buttons.length !== 2) return false;
          const row = buttons[0].closest('.ambush').getBoundingClientRect();
          const body = buttons[0].closest('.mission-body').getBoundingClientRect();
          const boxes = buttons.map((button) => button.getBoundingClientRect());
          return boxes[0].right <= boxes[1].left && Math.abs(boxes[0].width - boxes[1].width) <= 1 && buttons.every((button, i) => {
            const b = boxes[i];
            const range = document.createRange();
            range.selectNodeContents(button);
            return b.left >= Math.max(row.left, body.left) - 0.5 && b.right <= Math.min(row.right, body.right) + 0.5 &&
              b.width >= 44 && b.height >= 44 && [...range.getClientRects()].every((text) =>
                text.left >= b.left && text.right <= b.right && text.top >= b.top && text.bottom <= b.bottom);
          });
        });
        if (!fits) fail(`the market choice labels or hit areas clip ${state} at ${width}×600`);
        else pass(`the market choice labels and hit areas fit ${state} at ${width}×600`);
      };
      await assertCardFits(tab, `the ${id} aspect prompt at ${width}×600`);
      if (id === 'generalmente') await checkMarketChoices('before grading');
      await choices.getByText(guess, { exact: true }).click();
      if (id === 'generalmente') await checkMarketChoices('after grading');
      if (!await mission.locator(`.verdict-${verdict}`).count()) fail(`${id} graded ${guess} incorrectly`);
      else pass(`${id} ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess} in the stated context`);
      if (routineAndBackground[id]) {
        const why = await mission.locator('.feedback .why').textContent();
        if (why !== routineAndBackground[id].join(' ')) fail(`${id} shows the wrong explanation or translation`);
        else pass(`${id} explains ${id === 'mientras' ? 'background' : 'the past routine'}`);
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.aspectSpeech)).join('|') !== `${start}${guess} ${end}`) fail(`${id} requests the wrong audio`);
        await assertCardFits(tab, `the ${id} feedback at ${width}×600`);
      }
      if (id === 'cuando-nino') {
        const why = await mission.locator('.feedback .why').textContent();
        if (!why.includes('the fear was already there when the puppy arrived') || !why.includes('so the imperfect')) {
          fail('the childhood fear feedback does not explain the background reading');
        }
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.aspectSpeech)).join('|') !== `${start}tenía ${end}`) fail('the childhood fear card requests the wrong sentence audio');
      }
      if (id === 'interrupcion') {
        const why = await mission.locator('.feedback .why').textContent();
        if (!why.endsWith('While I was cooking, someone knocked on the door just once and left.')) {
          fail('the door-knock feedback does not translate the completed event');
        }
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.aspectSpeech)).join('|') !== `${start}tocó ${end}`) {
          fail('the door-knock card does not replay the new sentence with tocó');
        }
        await assertCardFits(tab, `the door-knock ${verdict} feedback at 280×600`);
      }
      if (id === 'empezo') {
        const why = await mission.locator('.feedback .why').textContent();
        if (!why.includes('the sentence reports when the movie actually began') ||
            !why.includes('If it described the schedule, empezaba could fit.') ||
            !why.endsWith('The movie started at eight.')) fail('the movie-start feedback does not explain why actual start matters');
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.aspectSpeech)).join('|') !== 'La película empezó a las ocho.') {
          fail('the movie-start card requests the wrong sentence audio');
        }
        await assertCardFits(tab, `the movie-start ${verdict} feedback at 280×600`);
      }
    }
    await context.close();
  }

  /* Check the usual strong preterite endings and the j-stem and hacer exceptions. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'One past tense', exact: true }).click();
    const intro = await tab.locator('.codex-body').innerText();
    if (!intro.includes('the usual endings') || !intro.includes('use -eron instead of -ieron') ||
        !intro.includes('tuvieron') || !intro.includes('pusieron') || !intro.includes('dijeron') ||
        /for every verb|only the stem changes/i.test(intro)) fail('the El Pasado Codex overstates the usual endings');
    else pass('the El Pasado Codex distinguishes the usual endings from the j-stem exception');

    const hacerNote = 'the c in hice sounds like s. Before o, c would sound like k, so hizo uses z';
    const cases = [
      ['A strong preterite like tuve or dijo', 'A strong preterite like tuve or puse', '-e, -iste, -o, -imos, -ieron', 'good', 'use -eron instead of -ieron'],
      ['dije · traje · conduje', 'dije · traje · conduje', 'The i drops: dijeron', 'good', 'dijeron, trajeron, condujeron'],
      ['dije · traje · conduje', 'dije · traje · conduje', 'It is regular: dijieron', 'bad', 'dijeron, trajeron, condujeron'],
      ['hacer in the él form', 'hacer in the él form', 'c becomes z before o, to keep the sound', 'good', hacerNote],
      ['hacer in the él form', 'hacer in the él form', 'The stem is hiz- throughout', 'bad', hacerNote],
    ];
    for (const [key, prompt, answer, verdict, note] of cases) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
      await tab.evaluate(async (legacyKey) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('rules', 'plain');
        const index = pool.findIndex((card) => card.id === 'rul:pret:' + legacyKey);
        if (index < 0) throw new Error(`missing saved preterite card ID: ${legacyKey}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, key);
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      if (key === 'hacer in the él form') await tab.setViewportSize({ width: 280, height: 600 });
      await mission.locator('.opt').filter({ hasText: answer }).click();
      if (await mission.locator('.prompt').textContent() !== prompt ||
          !await mission.locator(`.verdict-${verdict}`).count() ||
          !(await mission.locator('.feedback .why').textContent()).includes(note)) {
        fail(`the strong preterite drill did not grade or explain ${answer} correctly`);
      } else pass(`the strong preterite drill ${verdict === 'good' ? 'accepts' : 'rejects'} ${answer}`);
      if (key === 'hacer in the él form') await assertCardFits(tab, `the hizo feedback (${verdict}) at 280×600`);
    }
    await context.close();
  }

  /* Preterite saber can mean found out or knew, depending on context. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.saberSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.saberSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
    };
    const contrast = /Lo supe ayer: I found out yesterday.*Siempre supe que volverías: I always knew you would come back/s;
    await openRegion();
    await tab.locator('.codex-link').click();
    for (const name of ['Strong preterites', 'Four that change']) {
      await tab.getByRole('button', { name, exact: true }).click();
      const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'saber', exact: name === 'Four that change' }) });
      if (!contrast.test(await row.textContent())) fail(`${name} does not show both readings of supe`);
      else pass(`${name} shows both readings of supe`);
      if (name === 'Four that change') {
        const conocer = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'conocer', exact: true }) });
        const cells = await conocer.getByRole('cell').allTextContents();
        if (cells[1] !== 'Conocí a Ana en 2019. — I met Ana in 2019.' || cells[2] !== 'Conocía bien a Ana. — I knew Ana well.') {
          fail('Four that change does not distinguish meeting someone from knowing them personally');
        } else pass('Four that change contrasts meeting Ana with knowing her well');
      }
    }
    for (const [id, question, speech] of [
      ['prets:saber', 'saber', 'supe'],
      ['pret:saber:supe', 'Lo ', 'Lo supe ayer.'],
    ]) {
      await openRegion();
      await tab.evaluate(async (id) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('past', 'plain');
        const index = pool.findIndex((card) => card.id === id);
        if (index < 0) throw new Error(`missing saved saber card: ${id}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, id);
      await tab.locator('.stage-btn[data-mode="plain"]').click();
      const mission = tab.locator('.mission');
      if (!(await mission.locator('.prompt').textContent()).startsWith(question)) fail(`${id} did not draw the intended saber prompt`);
      const answer = mission.getByRole('textbox', { name: 'Your answer' });
      await answer.fill('supe');
      await answer.press('Enter');
      const why = await mission.locator('.feedback .why').textContent();
      if (!await mission.locator('.verdict-good').count() ||
          (id === 'prets:saber' ? !contrast.test(why) : !why.includes('Lo supe ayer. — I found out yesterday.'))) {
        fail(`${id} does not accept and explain supe`);
      } else pass(`${id} accepts and explains supe`);
      await assertCardFits(tab, `${id} feedback at 280×600`);
      await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
      if (!(await tab.evaluate(() => window.saberSpeech)).includes(speech)) fail(`${id} changed its speech text`);
    }
    await context.close();
  }

  /* Preterite poder does not always imply a failed attempt. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openPast = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
    };
    const note = `No pude can mean “I couldn't” or “I didn't manage to,” depending on the context.`;
    await openPast();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Strong preterites', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('button', { name: 'Play poder', exact: true }) });
    if (await row.getByRole('cell').last().textContent() !== note) fail('the strong preterites table excludes a valid no pude translation');
    else pass('the strong preterites table allows both no pude translations');
    for (const id of ['prets:poder', 'pret:poder:pude']) {
      await openPast();
      const stage = tab.locator('.stage-btn[data-mode="plain"]');
      const size = Number(await stage.locator('.stage-size').textContent());
      await tab.evaluate(async ({ id, size }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const { buildRound } = await import('./src/lib/srs.js');
        const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        for (let seed = 1; seed <= 2000; seed++) {
          Math.random = rng(seed);
          const [first] = buildRound(poolFor('past', 'plain'), size, {}, Date.now());
          if (first?.id === id && (id === 'prets:poder' || first.q.endsWith('dormir anoche.'))) {
            Math.random = rng(seed);
            return;
          }
        }
        throw new Error(`cannot draw ${id}`);
      }, { id, size });
      await stage.click();
      const mission = tab.locator('.mission');
      const input = mission.getByRole('textbox', { name: 'Your answer' });
      await input.fill('pude');
      await input.press('Enter');
      const why = await mission.locator('.feedback .why').textContent();
      const expected = id === 'prets:poder' ? `Stem pud- — pude, pudiste, pudo, pudimos, pudieron. ${note}` :
        `No pude dormir anoche. — I couldn't sleep last night.`;
      if (!await mission.locator('.verdict-good').count() || why !== expected) fail(`${id} does not accept and explain pude`);
      else pass(`${id} accepts and explains pude`);
      await assertCardFits(tab, `${id} feedback at 280×600`);
    }
    await context.close();
  }

  /* Preterite querer does not require an attempt or, when negated, a refusal. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.quererSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.quererSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const openPast = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
    };
    await openPast();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Four that change', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'querer', exact: true }) });
    const cells = await row.getByRole('cell').allTextContents();
    if (cells[1] !== 'quiso — wanted; the context can suggest an attempt · no quiso — didn’t want to; can mean refused' || cells[2] !== 'quería — wanted') {
      fail('the querer Codex row requires an attempt or refusal, or changes the imperfect');
    } else pass('the querer Codex row does not require an attempt or refusal');
    const note = 'Context decides: no quiso venir can mean “he refused to come.” No quisimos que nadie se enterara means “we didn’t want anyone to find out.”';
    await tab.getByRole('button', { name: 'Strong preterites', exact: true }).click();
    const stemRow = tab.getByRole('row').filter({ has: tab.getByRole('button', { name: 'Play querer', exact: true }) });
    if (await stemRow.getByRole('cell').last().textContent() !== note) fail('the strong preterites table omits the querer contrast');
    for (const [id, suffix, answer, expected, speech] of [
      ['pret:querer:quisieron', 'pagar la cuenta.', 'quisieron', 'quisieron pagar la cuenta. — They wanted to pay the bill.', 'quisieron pagar la cuenta.'],
      ['prets:querer', 'querer', 'quise', `Stem quis- — quise, quisiste, quiso, quisimos, quisieron. ${note}`, 'quise'],
    ]) {
      await openPast();
      const stage = tab.locator('.stage-btn[data-mode="plain"]');
      const size = Number(await stage.locator('.stage-size').textContent());
      await tab.evaluate(async ({ id, size, suffix }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const { buildRound } = await import('./src/lib/srs.js');
        const rng = (seed) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
        for (let seed = 1; seed <= 2000; seed++) {
          Math.random = rng(seed);
          const [first] = buildRound(poolFor('past', 'plain'), size, {}, Date.now());
          if (first?.id === id && first.q.endsWith(suffix)) { Math.random = rng(seed); return; }
        }
        throw new Error(`cannot draw the saved ${id} card`);
      }, { id, size, suffix });
      await stage.click();
      const mission = tab.locator('.mission');
      if (!(await mission.locator('.prompt').textContent()).endsWith(suffix)) fail(`the querer regression test did not draw ${id}`);
      const input = mission.getByRole('textbox', { name: 'Your answer' });
      await input.fill(answer);
      await input.press('Enter');
      if (!await mission.locator('.verdict-good').count() || await mission.locator('.feedback .why').textContent() !== expected) {
        fail(`${id} does not accept and explain ${answer}`);
      } else pass(`${id} accepts and explains ${answer}`);
      await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
      if ((await tab.evaluate(() => window.quererSpeech)).join('|') !== speech) fail(`${id} speech text changed`);
      await assertCardFits(tab, `the ${id} feedback at 280×600`);
    }
    await context.close();
  }

  /* The -or and -umbre endings suggest an article but do not determine it. */
  for (const [ending, article, examples] of [
    ['-or', 'el', 'el color, el doctor; but la flor, la labor'],
    ['-umbre', 'la', 'la costumbre, la cumbre; but el alumbre'],
  ]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = (name) => tab.locator('.map-cell').filter({ has: tab.locator('.node-label').getByText(name, { exact: true }) }).locator('.node').click();
    for (const name of ['Los Cimientos', 'El o La']) {
      await tab.goto(base + '/index.html');
      await openRegion(name);
      await tab.locator('.codex-link').click();
      if (name === 'Los Cimientos') await tab.getByRole('button', { name: 'Gender', exact: true }).click();
      const entry = tab.locator(name === 'Los Cimientos' ? 'tr' : '.codex .card.lift').filter({ has: tab.getByText(ending, { exact: true }) });
      const usual = entry.getByText(`usually ${article}`, { exact: true });
      const sample = entry.getByText(examples, { exact: true });
      if (!await usual.isVisible() || !await sample.isVisible()) fail(`${name} Codex does not qualify ${ending} or show its exceptions`);
      else {
        await sample.scrollIntoViewIfNeeded();
        const reachable = await entry.evaluate((el) => {
          const frame = el.closest('.scroll-box').getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(el);
          return [...range.getClientRects()].every((box) => box.left >= frame.left - 1 && box.right <= frame.right + 1);
        });
        if (!reachable) fail(`${name} Codex clips the ${ending} examples at 280px`);
        else pass(`${name} Codex shows the usual article and exceptions for ${ending}`);
      }
    }
    for (const guess of ['el', 'la']) {
      const verdict = guess === article ? 'good' : 'bad';
      await tab.goto(base + '/index.html');
      await openRegion('Los Cimientos');
      await tab.evaluate(async (ending) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('rules', 'plain');
        const index = pool.findIndex((card) => card.id === `rul:gen:${ending}`);
        if (index < 0) throw new Error(`missing saved ${ending} rule card ID`);
        Math.random = () => (index + 0.5) / pool.length;
      }, ending);
      await tab.locator('.stage-btn[data-mode="plain"]').click();
      const mission = tab.locator('.mission');
      const choices = mission.locator('.opt');
      if (await mission.locator('.prompt').textContent() !== ending ||
          await mission.locator('.prompt-sub').textContent() !== 'Which article usually goes with this ending?' ||
          (await choices.allTextContents()).map((s) => s.replace(/^\d+\s*/, '')).sort().join('|') !== 'el|la') {
        fail(`the ${ending} card does not ask for the usual article with both original choices`);
      }
      await assertCardFits(tab, `the ${ending} rule question at 280×600`);
      await choices.filter({ hasText: new RegExp(`${guess}$`) }).click();
      if (!await mission.locator(`.verdict-${verdict}`).count() || await mission.locator('.feedback .why').textContent() !== `${examples}.`) {
        fail(`the ${ending} rule card does not grade or explain ${guess} correctly`);
      } else pass(`the ${ending} rule card ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess} and shows the examples`);
      await assertCardFits(tab, `the ${ending} rule feedback at 280×600`);
    }
    await context.close();
  }

  /* Past clock time can set the scene without imposing an always-imperfect rule. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const correct = 'It gives the background time for our departure';
    const distractors = ['Because ser is irregular in the preterite', 'Because the sentence has two verbs', 'Because it happened long ago'];
    for (const [guess, verdict] of [[correct, 'good'], [distractors[0], 'bad']]) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
      await tab.evaluate(async () => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('rules', 'plain');
        const index = pool.findIndex((card) => card.id === 'rul:impf:Eran las tres cuando salimos');
        if (index < 0) throw new Error('missing saved background-time card ID');
        Math.random = () => (index + 0.5) / pool.length;
      });
      await tab.locator('.stage-btn[data-mode="plain"]').click();
      const mission = tab.locator('.mission');
      const choices = mission.locator('.opt');
      const labels = (await choices.allTextContents()).map((text) => text.replace(/^\d+\s*/, ''));
      if (await mission.locator('.prompt').textContent() !== 'Eran las tres cuando salimos' ||
          await mission.locator('.prompt-sub').textContent() !== 'Why is the first verb imperfect?' ||
          labels.sort().join('|') !== [correct, ...distractors].sort().join('|')) {
        fail('the background-time drill changed its prompt or lacks the intended choices');
        continue;
      }
      await assertCardFits(tab, 'the background-time rule question at 280×600');
      await choices.filter({ hasText: new RegExp(`${guess}$`) }).click();
      const why = await mission.locator('.feedback .why').textContent();
      if (!await mission.locator(`.verdict-${verdict}`).count() || !why.includes('Eran las tres sets the scene for salimos') ||
          !why.includes('La reunión fue a las tres')) fail(`the background-time rule does not grade or explain ${guess} correctly`);
      else pass(`the background-time rule ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess}`);
      await assertCardFits(tab, `the background-time rule feedback (${verdict}) at 280×600`);
    }
    await context.close();
  }

  /* Repetition is a cue, not a rule that excludes the preterite. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'Which one, and why', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'siempre · todos los días · cada verano', exact: true }) });
    const note = await row.textContent();
    if (!note.includes('Iba al mercado todos los sábados.') || !note.includes('Durante tres años, fui al mercado todos los sábados.') ||
        !note.includes('series as finished')) fail('the El Pasado Codex does not distinguish a routine from a finished series');
    else pass('the El Pasado Codex distinguishes a routine from a finished series');
    const interruption = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'de repente · en ese momento', exact: true }) });
    const contrast = await interruption.textContent();
    if (await interruption.getByRole('cell', { name: 'Either tense', exact: true }).count() !== 1 ||
        !contrast.includes('En ese momento sonó el teléfono.') || !contrast.includes('En ese momento no sabía qué hacer.')) {
      fail('the El Pasado Codex treats en ese momento as a fixed tense cue or omits its contrasting examples');
    } else pass('the El Pasado Codex explains both tenses with en ese momento');

    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('rules', 'plain');
      const index = pool.findIndex((card) => card.id === 'rul:impf:A habit: every day, always, as a child');
      if (index < 0) throw new Error('missing original past-habit card ID');
      Math.random = () => (index + 0.5) / pool.length;
    });
    await tab.click('.stage-btn[data-mode="plain"]');
    const mission = tab.locator('.mission');
    const subtitle = await mission.locator('.prompt-sub').textContent();
    await mission.locator('.opt').filter({ hasText: 'Imperfect' }).click();
    const explanation = await mission.locator('.feedback .why').textContent();
    if (!subtitle.includes('routine, without focusing on its end') || !await mission.locator('.verdict-good').count() ||
        !explanation.includes('The imperfect describes the routine here') || !explanation.includes('as one finished series')) {
      fail('past-habit drill does not preserve the grade and explain when the preterite is possible');
    } else pass('past-habit drill still accepts Imperfect and explains when the preterite is possible');
    await context.close();
  }

  /* Imperfect verbs can share an irregular pattern, as prever shares ver's. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async (name) => {
      await tab.goto(base + '/index.html');
      await tab.click(`.map-cell:has(.node-label:text-is("${name}")) .node`);
    };
    const example = 'prever → preveía';
    await tab.setViewportSize({ width: 280, height: 360 });
    await openRegion('El Pasado');
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'The imperfect', exact: true }).click();
    if (!(await tab.locator('.codex-body .lede').textContent()).includes('three irregular patterns')) {
      fail('the imperfect overview still gives an exhaustive count of irregular verbs');
    }
    // Select the same chapter on the baseline so the wording assertion is the failure.
    await tab.getByRole('button', { name: /^(Irregular patterns|Its three irregulars)$/ }).click();
    if (await tab.locator('.codex .screen-title h2').textContent() !== 'Three irregular imperfect patterns' ||
        !(await tab.locator('.codex-body .lede').textContent()).includes(`${example} follows ver → veía`)) {
      fail('the imperfect Codex does not distinguish the three patterns from an exhaustive list');
    } else pass('the imperfect Codex explains that prever follows ver');
    const heading = tab.locator('.codex .screen-title h2');
    if (!await heading.evaluate((el) => {
      const frame = el.parentElement.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].every((line) => line.left >= frame.left - 1 && line.right <= frame.right + 1 &&
        line.top >= frame.top - 1 && line.bottom <= frame.bottom + 1);
    })) fail('the imperfect patterns heading is clipped at 280×360');
    await assertPageFixed(tab, 'the imperfect patterns Codex at 280×360');
    await tab.setViewportSize({ width: 280, height: 600 });
    await openRegion('Los Cimientos');
    const prompt = 'Irregular verbs in the imperfect';
    await tab.evaluate(async (id) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('rules', 'plain');
      const index = pool.findIndex((card) => card.id === id);
      if (index < 0) throw new Error(`missing saved imperfect pattern card ID: ${id}`);
      Math.random = () => (index + 0.5) / pool.length;
    }, `rul:impf:${prompt}`);
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== prompt ||
        await mission.locator('.prompt-sub').textContent() !== 'Which verbs show the irregular patterns?') {
      fail('the imperfect drill does not ask about patterns');
    }
    await assertCardFits(tab, 'the imperfect patterns question at 280×600');
    await mission.locator('.opt').filter({ hasText: 'Three: ser, ir, ver' }).click();
    if (!await mission.locator('.verdict-good').count() ||
        !(await mission.locator('.feedback .why').textContent()).includes(`Prever follows ver: ${example}.`)) {
      fail('the imperfect drill does not preserve its answer and explain preveía');
    } else pass('the imperfect drill keeps its ID and answer and explains preveía');
    await assertCardFits(tab, 'the imperfect patterns feedback at 280×600');
    await context.close();
  }

  /* The usual gerund pattern and the exception agree across both regions. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const usual = 'Usual gerund ending for -er and -ir verbs';
    const examples = (text) => ['comiendo', 'viviendo', 'ir → yendo'].every((example) => text.includes(example));
    for (const [region, mod, id, codexLabel, answer, prompt] of [
      ['Los Cimientos', 'rules', 'rul:ve:Gerund of an -er or -ir verb', usual, '-iendo', usual],
      ['Los Atajos', 'periphrasis', 'per:estar + gerund', 'estar + gerund', 'estar + gerund', 'to be —ing'],
    ]) {
      const openRegion = async () => {
        await tab.goto(base + '/index.html');
        await tab.click(`.map-cell:has(.node-label:text-is("${region}")) .node`);
      };
      await openRegion();
      await tab.click('.codex-link');
      if (mod === 'rules') await tab.getByRole('button', { name: 'Verb endings', exact: true }).click();
      const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: codexLabel, exact: true }) });
      const reference = await row.textContent();
      if (!reference.includes('-iendo') || (mod === 'periphrasis' && (!reference.includes('Usual gerund endings') || !examples(reference)))) {
        fail(`${region} Codex does not qualify the usual gerund ending`);
      } else pass(`${region} Codex qualifies the usual gerund ending`);
      await openRegion();
      await tab.evaluate(async ({ mod, id }) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor(mod, 'plain');
        const index = pool.findIndex((card) => card.id === id);
        if (index < 0) throw new Error(`missing saved gerund card ID: ${id}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, { mod, id });
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      await mission.locator('.opt').filter({ hasText: answer }).click();
      if (await mission.locator('.prompt').textContent() !== prompt || !await mission.locator('.verdict-good').count() ||
          !examples(await mission.locator('.feedback .why').textContent())) {
        fail(`${region} gerund drill does not preserve the answer and explain yendo`);
      } else pass(`${region} gerund drill still accepts ${answer} and explains yendo`);
    }
    await context.close();
  }

  /* The regular participle drill preserves its saved ID and explains an exception. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const prompt = 'Regular past participle ending for -er and -ir verbs';
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    };
    await openRegion();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Verb endings', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: prompt, exact: true }) });
    if (await row.count() !== 1 || await row.getByRole('cell').nth(1).textContent() !== '-ido') {
      fail('the Verb endings Codex does not qualify the regular -ido ending');
    } else pass('the Verb endings Codex qualifies the regular -ido ending');
    await openRegion();
    await tab.evaluate(async (id) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('rules', 'plain');
      const index = pool.findIndex((card) => card.id === id);
      if (index < 0) throw new Error(`missing saved participle card ID: ${id}`);
      Math.random = () => (index + 0.5) / pool.length;
    }, 'rul:ve:Past participle of an -er or -ir verb');
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== prompt) fail('the participle drill does not ask for the regular pattern');
    await assertCardFits(tab, 'the regular participle prompt at 280×600');
    await mission.locator('.opt').filter({ hasText: /-ido$/ }).click();
    if (!await mission.locator('.verdict-good').count() ||
        await mission.locator('.feedback .why').textContent() !== 'Regular: comido, vivido. Irregular example: escribir → escrito.') {
      fail('the participle drill does not preserve -ido and explain the irregular example');
    } else pass('the participle drill retains its ID and accepts -ido while explaining escrito');
    await assertCardFits(tab, 'the regular participle feedback at 280×600');
    await context.close();
  }

  /* The present subjunctive recipe does not carry every stem change into nosotros. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    };
    const examples = (text) => text.includes('tengo → teng- → tenga') && /yo pueda,? but nosotros podamos/.test(text);
    await openRegion();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Subjunctive recipe', exact: true }).click();
    if (!examples(await tab.locator('.codex-body .lede').textContent())) fail('the Codex recipe does not contrast pueda and podamos');
    else pass('the Codex recipe explains both tengo and the poder contrast');
    await openRegion();
    const question = 'Present subjunctive, the regular recipe';
    await tab.evaluate(async (id) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('rules', 'plain');
      const index = pool.findIndex((card) => card.id === id);
      if (index < 0) throw new Error(`missing saved subjunctive card ID: ${id}`);
      Math.random = () => (index + 0.5) / pool.length;
    }, `rul:sj:${question}`);
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== question) fail('the subjunctive recipe test drew the wrong card');
    await mission.locator('.opt').filter({ hasText: 'Take the yo form, drop the -o, flip the vowel' }).click();
    if (!await mission.locator('.verdict-good').count() || !examples(await mission.locator('.feedback .why').textContent())) {
      fail('the subjunctive drill does not preserve the correct answer and explain pueda versus podamos');
    } else pass('the subjunctive drill keeps its answer and explains pueda versus podamos');
    await assertCardFits(tab, 'the subjunctive recipe feedback at 280×600');
    await context.close();
  }

  /* Los Atajos uses the same qualified future explanation in the Codex and drill. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("Los Atajos")) .node');
    };
    const explainsFuture = (text) => text.includes('Voy a comer.') && text.includes('future plans and events') &&
      text.includes('guess about the present') && text.includes('Serán las ocho') && !/replaces? the whole future/i.test(text);
    await openRegion();
    await tab.click('.codex-link');
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'ir a + infinitive', exact: true }) });
    if (!explainsFuture(await row.textContent())) fail('the Los Atajos Codex does not qualify the future-tense claim');
    else pass('the Los Atajos Codex distinguishes future plans from present guesses');

    await tab.setViewportSize({ width: 280, height: 600 });
    const term = tab.locator('.codex').getByRole('button', { name: 'infinitive', exact: true });
    await tab.getByRole('button', { name: 'Back to the region', exact: true }).focus();
    const termFocused = async () => await term.count() === 1 && await term.evaluate((el) => el === document.activeElement);
    for (let i = 0; i < 4 && !await termFocused(); i++) await tab.keyboard.press('Tab');
    if (!await termFocused()) fail('the infinitive definition is not reachable by Tab from the Los Atajos Codex');
    else {
      await tab.keyboard.press('Enter');
      const dialog = tab.getByRole('dialog', { name: 'infinitive', exact: true });
      await dialog.waitFor();
      const definition = await dialog.getByRole('region', { name: 'Definition', exact: true }).textContent();
      if (!await dialog.getByText('hablar, comer, vivir.', { exact: true }).isVisible() ||
          !definition.includes('The unconjugated form of a verb') || !definition.includes('base form uses one of three endings: -ar, -er or -ir') ||
          !definition.includes('A pronoun can attach after the ending, as in levantarse (levantar + se)')) {
        fail('the Los Atajos infinitive definition omits the base endings or attached pronoun');
      }
      await tab.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      if (!await termFocused()) fail('closing the infinitive definition does not restore keyboard focus');
      else pass('the Los Atajos Codex opens the infinitive definition and restores keyboard focus');
    }
    await assertPageFixed(tab, 'the Los Atajos Codex at 280×600');
    await tab.setViewportSize({ width: 320, height: 640 });
    await openRegion();
    await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('periphrasis', 'plain');
      const index = pool.findIndex((card) => card.id === 'per:ir a + infinitive');
      if (index < 0) throw new Error('missing original ir a + infinitive card ID');
      Math.random = () => (index + 0.5) / pool.length;
    });
    await tab.click('.stage-btn[data-mode="plain"]');
    const mission = tab.locator('.mission');
    await mission.locator('.opt').filter({ hasText: 'ir a + infinitive' }).click();
    if (await mission.locator('.prompt').textContent() !== 'going to / will' ||
        !await mission.locator('.verdict-good').count() || !explainsFuture(await mission.locator('.feedback .why').textContent())) {
      fail('the Los Atajos drill changed the accepted answer or does not qualify the future-tense claim');
    } else pass('the Los Atajos drill still grades ir a + infinitive and explains its limits');
    await context.close();
  }

  /* Both La Plática cards can offer “wow”; their cues must appear before grading. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    for (const [phrase, cue, answer, other] of [
      ['órale', 'You rally friends to head out together.', "wow, alright, let's go", 'geez, wow'],
      ['híjole', 'You wince at a friend’s bad news.', 'geez, wow', "wow, alright, let's go"],
    ]) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("La Plática")) .node');
      await tab.evaluate(async (phrase) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('connectors', 'plain');
        const index = pool.findIndex((card) => card.id === 'con:' + phrase);
        if (index < 0) throw new Error(`missing connector card ID: ${phrase}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, phrase);
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      await mission.waitFor();
      const choice = mission.locator('.opt').filter({ hasText: answer });
      if (await mission.locator('.prompt').textContent() !== phrase ||
          await mission.locator('.prompt-sub').textContent() !== cue ||
          await mission.locator('.opt').filter({ hasText: other }).count() !== 1 || await choice.count() !== 1) {
        fail(`${phrase} is missing its pre-answer context or one of the overlapping choices`);
        continue;
      }
      const cardsFit = await mission.locator('.prompt-sub, .opt').evaluateAll((elements) => elements.length === 5 && elements.every((element) => {
        const { top, right, bottom, left } = element.getBoundingClientRect();
        return top >= 0 && left >= 0 && right <= innerWidth && bottom <= innerHeight;
      }));
      if (!cardsFit) fail(`${phrase} clips its cue or choices at 320×568`);
      await choice.click();
      if (!await mission.locator('.verdict-good').count()) fail(`${phrase} no longer accepts ${answer}`);
      else pass(`${phrase} shows a distinct cue before grading the overlapping glosses`);
    }
    await context.close();
  }

  /* Read the Codex normally when there is no usable speech synthesis API. */
  for (const unavailable of ['speechSynthesis', 'SpeechSynthesisUtterance', 'getVoices']) {
    const context = await browser.newContext({ viewport: { width: 280, height: 360 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript(({ save, unavailable }) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      if (unavailable === 'getVoices') window.speechSynthesis.getVoices = undefined;
      else Reflect.deleteProperty(window, unavailable);
    }, { save: UNLOCKED, unavailable });
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const memberType = await tab.evaluate((key) => typeof (key === 'getVoices' ? window.speechSynthesis[key] : window[key]), unavailable);
    if (memberType !== 'undefined') throw new Error(`failed to remove ${unavailable}`);
    await tab.click('.map-cell:has(.node-label:text-is("La Plática")) .node');
    await tab.click('.codex-link');
    const codex = tab.locator('.codex');
    const notice = codex.getByText('Audio playback is unavailable in this browser.', { exact: true });
    const example = codex.getByRole('cell', { name: 'de hecho', exact: true });
    const readable = async (item) => {
      if (await item.count() !== 1 || !await item.isVisible()) return false;
      await item.scrollIntoViewIfNeeded();
      return item.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const pane = el.closest('.scroll-box').getBoundingClientRect();
        return rect.top >= pane.top - 1 && rect.bottom <= pane.bottom + 1;
      });
    };
    if (!await readable(notice) || await codex.getByRole('button', { name: /^Play / }).count() ||
        !await readable(example)) fail(`Codex audio or examples are incorrect without ${unavailable}`);
    else pass(`the Codex explains unavailable audio and retains examples without ${unavailable}`);
    await assertPageFixed(tab, 'the Codex without lesson audio');
    await codex.getByRole('button', { name: 'Back to the region', exact: true }).click();
    await tab.locator('.region-screen').waitFor();
    await context.close();
  }

  /* Each spoken form has its own control in the shared connector row. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.connectorSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.connectorSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
      window.speechSynthesis.getVoices = () => [];
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Plática")) .node');
    await tab.click('.codex-link');
    const pues = tab.getByRole('button', { name: 'Play pues', exact: true });
    const pos = tab.getByRole('button', { name: 'Play pos', exact: true });
    const row = tab.getByRole('row').filter({ has: pues });
    if (await row.count() !== 1 || await row.getByRole('button').count() !== 2 ||
        await row.getByRole('button', { name: 'Play pos', exact: true }).count() !== 1 ||
        await row.getByRole('cell', { name: 'well', exact: true }).count() !== 1) {
      fail('the connector row does not offer separate pues and pos controls with a shared definition');
    } else {
      await pues.scrollIntoViewIfNeeded();
      const fit = await row.getByRole('button').evaluateAll((buttons) => buttons.every((button) => {
        const rect = button.getBoundingClientRect();
        const cell = button.closest('td').getBoundingClientRect();
        const wrapper = button.closest('.tablewrap').getBoundingClientRect();
        return rect.left >= Math.max(cell.left, wrapper.left) && rect.right <= Math.min(cell.right, wrapper.right) &&
          rect.top >= cell.top && rect.bottom <= cell.bottom;
      }));
      if (!fit) fail('a pues or pos playback control clips in the Codex at 280px');
      await pues.press('Enter');
      await pos.click();
    }
    const deHecho = tab.getByRole('button', { name: 'Play de hecho', exact: true });
    if (await tab.getByText('Audio playback is unavailable in this browser.', { exact: true }).count()) {
      fail('the Codex reports unavailable audio despite a supported speech API');
    }
    if (await tab.getByRole('row').filter({ has: deHecho }).getByRole('button').count() !== 1) {
      fail('the de hecho row no longer has one playback control');
    } else await deHecho.click();
    const requests = await tab.evaluate(() => window.connectorSpeech);
    if (requests.join('|') !== 'pues|pos|de hecho') fail(`unexpected connector playback: ${requests.join(' | ')}`);
    else pass('the Codex requests pues, pos, and de hecho separately');
    const unchanged = await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const card = poolFor('connectors', 'plain').find((card) => card.id === 'con:pues / pos');
      return card?.a === 'well' && card.audio === 'pues / pos';
    });
    if (!unchanged) fail('separate Codex playback changed the connector drill');
    else pass('the connector drill keeps the same card ID, answer, and speech text');
    await context.close();
  }

  /* La Plática teaches both meanings of ahorita without changing its card ID. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("La Plática")) .node');
    };
    const bothMeanings = 'right now or in a bit';
    const hasExamples = (text) => text.includes('Estamos en el centro ahorita') && text.includes('downtown right now') &&
      text.includes('Ahorita te llamo') && text.includes('call you in a bit');
    await openRegion();
    await tab.click('.codex-link');
    const row = tab.locator('.codex-body tr').filter({ has: tab.getByRole('button', { name: 'Play ahorita', exact: true }) });
    if (!await row.getByRole('cell', { name: bothMeanings, exact: true }).count() || !hasExamples(await row.textContent())) {
      fail('the La Plática Codex does not explain both meanings of ahorita');
    } else pass('the La Plática Codex gives an example for each meaning of ahorita');
    for (const [phrase, verdict] of [['ahorita', 'good'], ['nomás', 'bad']]) {
      await openRegion();
      await tab.evaluate(async (phrase) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('connectors', 'plain');
        const index = pool.findIndex((card) => card.id === 'con:' + phrase);
        if (index < 0) throw new Error(`missing connector card ID: ${phrase}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, phrase);
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      await mission.locator('.opt').filter({ hasText: bothMeanings }).click();
      if (await mission.locator('.prompt').textContent() !== phrase || !await mission.locator(`.verdict-${verdict}`).count() ||
          (phrase === 'ahorita' && !hasExamples(await mission.locator('.feedback .why').textContent()))) {
        fail(`the connector drill does not grade or explain ${phrase} correctly`);
      } else pass(`the connector drill ${verdict === 'good' ? 'accepts both meanings for ahorita' : 'rejects the ahorita gloss for nomás'}`);
    }
    await context.close();
  }

  /* La Calle gives target clues and accepts Mexican alternatives without spelling warnings. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.calleSpeech = [];
      window.speechSynthesis.speak = (utterance) => window.calleSpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("La Calle")) .node');
    };
    await openRegion();
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'The swaps', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: /cell phone/ }) });
    if (!(await row.textContent()).includes("Often clipped to 'cel'")) fail('the La Calle Codex no longer teaches cel');
    const ticketNote = 'In Mexico, use boleto for a bus ticket. Billete there commonly means a banknote.';
    const ticket = tab.getByRole('row').filter({ has: tab.getByRole('button', { name: 'Play boleto', exact: true }) });
    const ticketCells = await ticket.getByRole('cell').allTextContents();
    if (ticketCells.slice(1).join('|') !== `billete|bus ticket|${ticketNote}`) fail('the La Calle Codex does not describe the bus ticket contrast');
    else pass('the La Calle Codex distinguishes the bus ticket and banknote meanings');
    const checkRow = tab.getByRole('row').filter({ has: tab.getByRole('button', { name: 'Play checar', exact: true }) });
    if ((await checkRow.getByRole('cell').allTextContents()).slice(1).join('|') !== "comprobar|to check|From English 'check'. Checa esto.") {
      fail('the checar clue changes the Codex translation or note');
    }
    for (const [canon, prompt, guess, verdict] of [
      ['celular', 'cell phone', 'cel', 'good'],
      ['celular', 'cell phone', 'celular', 'good'],
      ['celular', 'cell phone', 'móvil', 'bad'],
      ['estacionarse', 'to park', 'estacionar', 'good'],
      ['estacionarse', 'to park', 'estacionarse', 'good'],
      ['estacionarse', 'to park', 'aparcar', 'bad'],
      ['boleto', 'bus ticket', 'boleto', 'good'],
      ['boleto', 'bus ticket', 'entrada', 'bad'],
      ['boleto', 'bus ticket', 'billete', 'bad'],
      ['checar', 'to check', 'checar', 'good'],
      ['checar', 'to check', 'revisar', 'bad'],
      ['checar', 'to check', 'chequear', 'bad'],
    ]) {
      await openRegion();
      await tab.evaluate(async (word) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('mexicanismos', 'plain');
        const index = pool.findIndex((card) => card.id === `mex:${word}`);
        if (index < 0) throw new Error(`missing saved ${word} card ID`);
        Math.random = () => (index + 0.5) / pool.length;
      }, canon);
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      const input = mission.locator('.answer-input');
      const subtitle = mission.locator('.prompt-sub');
      const expectedSubtitle = canon === 'checar' ? 'Type the two-syllable Mexican verb borrowed from English ‘check’.' : 'Type the Mexican word';
      if (!await subtitle.isVisible() || await subtitle.textContent() !== expectedSubtitle || await mission.locator('.feedback').count()) {
        fail(`La Calle does not show the expected pre-answer instruction for ${prompt}`);
      }
      if (canon === 'checar') await assertCardFits(tab, 'the La Calle borrowing clue at 280×600');
      if (canon === 'boleto') {
        if (await mission.locator('.prompt').textContent() !== prompt) fail('the boleto card does not specify a bus ticket before the answer');
        await assertCardFits(tab, 'the La Calle bus ticket question at 280×600');
      }
      await input.fill(guess);
      await input.press('Enter');
      const feedback = mission.locator(`.verdict-${verdict}`);
      if (await mission.locator('.prompt').textContent() !== prompt || !await feedback.count() ||
          (verdict === 'good' ? /spelled/i.test(await feedback.textContent()) : !(await feedback.textContent()).includes(canon))) {
        fail(`the La Calle ${prompt} card graded or explained ${guess} incorrectly`);
      } else pass(`the La Calle ${prompt} card ${verdict === 'good' ? 'accepts' : 'rejects'} ${guess}`);
      if (canon === 'estacionarse') {
        const note = await mission.locator('.feedback .why').textContent();
        if (!note.includes('estacionar el carro') || !note.includes('estacionarse aquí') || !note.includes('El estacionamiento')) {
          fail('the La Calle parking feedback omits one construction or the parking lot note');
        }
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.calleSpeech)).join('|') !== canon) fail('the parking card does not request its canonical audio');
        await assertCardFits(tab, 'the La Calle parking feedback at 280×600');
      } else if (canon === 'boleto') {
        if (await mission.locator('.feedback .why').textContent() !== `Spain says billete. ${ticketNote}`) {
          fail('the boleto feedback does not describe the bus ticket contrast');
        }
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.calleSpeech)).join('|') !== canon) fail('the bus ticket card does not request its canonical audio');
        await assertCardFits(tab, 'the La Calle bus ticket feedback at 280×600');
      } else if (canon === 'checar') {
        if (await mission.locator('.feedback .why').textContent() !== "Spain says comprobar. From English 'check'. Checa esto.") {
          fail('the checar feedback does not retain its original explanation');
        }
        await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
        if ((await tab.evaluate(() => window.calleSpeech)).join('|') !== canon) fail('the checar card does not request its canonical audio');
      }
    }
    await context.close();
  }

  /* Accepted suffix variants keep their spelling verdict and can use matching examples. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.suffixSpeech = [];
      if (location.search === '?no-speech') window.SpeechSynthesisUtterance = undefined;
      window.speechSynthesis.speak = ({ text, lang }) => window.suffixSpeech.push([text, lang]);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    for (const [prompt, typed, verdict, explanation, example, audio = example, action = 'check'] of [
      ['-ance / -ence', '-ancia', 'Correct', '-ancia / -encia', 'importancia'],
      ['-ance / -ence', '-encia', 'Correct', '-ancia / -encia', 'diferencia'],
      ['-ance / -ence', '  ENCIA!  ', 'Correct', '-ancia / -encia', 'diferencia'],
      ['-ance / -ence', '-ancia / -encia', 'Correct', '-ancia / -encia', null, 'importancia'],
      ['-able / -ible', '-ible', 'Correct', '-able / -ible', null, 'probable'],
      ['-ance / -ence', '-ación', 'The answer is -ancia / -encia', '-ancia / -encia', null, 'importancia'],
      ['-ance / -ence', '-encia', 'The answer is -ancia / -encia', '-ancia / -encia', null, 'importancia', 'give-up'],
      ['-ance / -ence', '-encia', 'Correct', '-ancia / -encia', 'diferencia', null, 'no-speech'],
      ['-tion', '-cion', 'Correct — spelled -ción', '-ción'],
      ['-tion', 'cion', 'Correct — spelled ción', '-ción'],
      ['-tion', 'cio\u0301n', 'Correct', '-ción'],
      ['-tion', 'ción!', 'Correct', '-ción'],
    ]) {
      await tab.goto(base + '/index.html' + (action === 'no-speech' ? '?no-speech' : ''));
      await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
      await tab.evaluate(async (question) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const rules = poolFor('rules', 'plain');
        const index = rules.findIndex((card) => card.id === `rul:sfx:${question}`);
        if (index < 0) throw new Error(`missing suffix fixture: ${question}`);
        // Empty review history gives all cards equal weight in the first draw.
        Math.random = () => (index + 0.5) / rules.length;
      }, prompt);
      await tab.click('.stage-btn[data-mode="plain"]');
      if (await tab.locator('.mission .prompt').textContent() !== prompt) {
        fail(`did not draw suffix rule ${prompt}`);
        continue;
      }
      await tab.getByRole('textbox', { name: 'Your answer' }).fill(typed);
      await tab.getByRole('button', { name: action === 'give-up' ? "I don't know" : 'Check', exact: true }).click();
      const actual = await tab.locator('.verdict-text').textContent();
      const why = await tab.locator('.feedback .why').textContent();
      if (actual !== verdict || !why.includes(explanation)) fail(`${prompt}, ${typed}: wrong suffix feedback (${actual})`);
      else pass(`${prompt}, ${typed}: shows ${verdict}`);
      if (example ? !why.endsWith(`Example: ${example}.`) : why.includes('Example:')) {
        fail(`${prompt}, ${typed}: wrong matching example`);
      }
      const hearIt = tab.getByRole('button', { name: 'Hear it', exact: true });
      if (action === 'no-speech') {
        if (await hearIt.count() || !await tab.getByText('Audio unavailable.', { exact: true }).isVisible()) {
          fail('suffix feedback does not preserve the missing-audio notice');
        }
      } else if (audio) {
        await hearIt.click();
        if (JSON.stringify(await tab.evaluate(() => window.suffixSpeech)) !== JSON.stringify([[audio, 'es-MX']])) {
          fail(`${prompt}, ${typed}: requests the wrong feedback audio`);
        } else pass(`${prompt}, ${typed}: requests ${audio}`);
      }
      if (example) await assertCardFits(tab, 'matched suffix feedback at 280×600');
    }
    await context.close();
  }

  /* Shift+Space is not the global Next shortcut. */
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      Math.random = () => 0;
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    const number = mission.locator('.mission-count');
    const input = mission.getByRole('textbox', { name: 'Your answer' });
    const feedback = mission.locator('.verdict-text');
    for (const [question, answer, advanceKey] of [['nation', 'nación', 'Space'], ['decision', 'decisión', 'Enter']]) {
      if (await mission.locator('.prompt').textContent() !== question) fail(`the shortcut test did not draw ${question}`);
      await input.fill(answer);
      await input.press('Enter');
      const before = await number.textContent();
      const verdict = await feedback.textContent();
      await tab.keyboard.press('Shift+Space');
      if (await number.textContent() !== before || !await feedback.isVisible() || await feedback.textContent() !== verdict) {
        fail(`Shift+Space advanced past the feedback for ${question}`);
        break;
      }
      await tab.keyboard.press(advanceKey);
      const after = await number.textContent();
      if (parseInt(after, 10) !== parseInt(before, 10) + 1 || await feedback.isVisible()) fail(`${advanceKey} did not advance exactly once`);
      else pass(`Shift+Space keeps ${question} feedback open; ${advanceKey} advances once`);
    }
    await context.close();
  }

  /* Correct spellings are equal across case, Unicode composition, and optional punctuation. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    for (const [typed, expected, dictation] of [
      ['nación', 'Correct'],
      [' NACIÓN ', 'Correct'],
      ['nacio\u0301n', 'Correct'],
      ['nacion', 'Correct — spelled nación'],
      ['año', 'Correct', 'año'],
      ['an\u0303o', 'Correct', 'año'],
      ['ano', 'The answer is año', 'año'],
      ['A que hora llega el camion', 'Correct — spelled ¿A qué hora llega el camión?', '¿A qué hora llega el camión?'],
      ['¿ A qué hora llega el camión?', 'Correct — spelled ¿A qué hora llega el camión?', '¿A qué hora llega el camión?'],
      ['¿A qué hora llega el camión ?', 'Correct — spelled ¿A qué hora llega el camión?', '¿A qué hora llega el camión?'],
      ['El año pasado fuimos a Oaxaca .', 'Correct — spelled El año pasado fuimos a Oaxaca.', 'El año pasado fuimos a Oaxaca.'],
      ['El ano pasado fuimos a Oaxaca .', 'The answer is El año pasado fuimos a Oaxaca.', 'El año pasado fuimos a Oaxaca.'],
    ]) {
      const region = dictation ? 'El Oído' : 'La Fragua';
      const mode = dictation ? 'ear' : 'forge';
      await tab.goto(base + '/index.html');
      await tab.click(`.map-cell:has(.node-label:text-is("${region}")) .node`);
      const stage = tab.locator(`.stage-btn[data-mode="${mode}"]`);
      if (dictation && !(await stage.locator('.stage-text > em').textContent()).includes(
        'Accent marks and common sentence punctuation are optional. Use ñ where it belongs.'
      )) fail('the By Ear briefing does not explain optional marks and required ñ');
      await tab.evaluate((target) => {
        if (!target) { Math.random = () => 0; return; }
        const { dictation, sentenceDictation } = window.MX;
        const prompts = [...dictation.map(({ w }) => w), ...sentenceDictation.map(({ s }) => s)];
        const index = prompts.indexOf(target);
        if (index < 0) throw new Error(`missing dictation fixture: ${target}`);
        Math.random = () => (index + 0.5) / prompts.length;
      }, dictation ?? null);
      await stage.click();
      if (!dictation && await tab.locator('.forge-in').textContent() !== 'nation') fail('did not draw the nation fixture');
      const input = tab.locator('.answer-input');
      await input.fill(typed);
      await input.press('Enter');
      const actual = await tab.locator('.verdict-text').textContent();
      if (dictation === 'año' && !(await tab.locator('.feedback .why').textContent()).includes("año is 'year'")) fail('did not draw the año fixture');
      if (actual !== expected) fail(`${region}, ${typed}: incorrect spelling feedback (${actual})`);
      else pass(`${region}, ${typed}: shows ${expected}`);
    }
    await context.close();
  }

  /* Enter commits IME text before it can submit the answer. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.click('.stage-btn[data-mode="plain"]');
    const input = tab.getByRole('textbox', { name: 'Your answer' });
    await input.focus();
    const prompt = await tab.locator('.mission .prompt').textContent();
    const answer = await tab.evaluate((question) => window.MX.suffixes.flatMap((r) => r.ex).find(([word]) => word === question)?.[1], prompt);
    if (!answer) throw new Error(`suffix drill is missing its answer: ${prompt}`);
    await tab.evaluate(() => {
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') window.composingEnter = { composing: event.isComposing, prevented: event.defaultPrevented, code: event.keyCode };
      });
    });
    const cdp = await context.newCDPSession(tab);
    const partial = answer.slice(0, 1);
    await cdp.send('Input.imeSetComposition', { text: partial, selectionStart: 1, selectionEnd: 1 });
    if (await input.inputValue() !== partial) fail('the IME test did not put partial text in the field');
    await tab.keyboard.press('Enter');
    const event = await tab.evaluate(() => window.composingEnter);
    if (event?.composing !== true || event.prevented || !(await input.isEnabled()) || await tab.locator('.verdict').count()) {
      fail('Enter during composition was not left to the input method');
    } else {
      pass('Enter during composition does not grade or cancel the input event');
      await cdp.send('Input.insertText', { text: answer });
      if (await input.inputValue() !== answer) fail('the composed answer did not commit');
      await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
      const fallback = await tab.evaluate(() => window.composingEnter);
      if (fallback?.composing !== false || fallback.code !== 229 || fallback.prevented || !(await input.isEnabled()) || await tab.locator('.verdict').count()) {
        fail('an IME commit key with code 229 was not left to the input method');
      } else {
        pass('Enter with IME key code 229 does not submit the answer');
        await tab.keyboard.press('Enter');
        await tab.locator('.verdict-good').waitFor();
        pass('Enter after composition submits the committed answer');
      }
    }
    await context.close();
  }

  /* The accent bar must be reachable and usable without a pointer. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html', { waitUntil: 'load' });
    await tab.waitForSelector('.map-screen');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.waitForSelector('.region-screen');
    await tab.click('.stage-btn[data-mode="forge"]');
    await tab.waitForSelector('.answer-input');
    const input = tab.locator('.answer-input');
    await input.fill('casa');
    await input.evaluate((el) => { el.focus(); el.setSelectionRange(1, 3); });
    await tab.keyboard.press('Tab'); // Check
    await tab.keyboard.press('Tab'); // first accent
    const onAccent = await tab.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Insert á');
    if (!onAccent) fail('the accent bar is not reachable by Tab');
    else {
      const chars = ['á', 'é', 'í', 'ó', 'ú', 'ñ', '¿', '¡'];
      for (const ch of chars.slice(1)) {
        await tab.keyboard.press('Tab');
        if (await tab.evaluate(() => document.activeElement?.getAttribute('aria-label')) !== `Insert ${ch}`) fail(`Tab skipped accent ${ch}`);
      }
      for (const ch of chars.slice(0, -1).reverse()) {
        await tab.keyboard.press('Shift+Tab');
        if (await tab.evaluate(() => document.activeElement?.getAttribute('aria-label')) !== `Insert ${ch}`) fail(`Shift+Tab skipped accent ${ch}`);
      }
      await tab.keyboard.press('Space');
      const inserted = await input.evaluate((el) => ({ value: el.value, start: el.selectionStart, end: el.selectionEnd, focused: document.activeElement === el }));
      if (inserted.value !== 'cáa' || inserted.start !== 2 || inserted.end !== 2 || !inserted.focused) fail('keyboard accent insertion did not preserve selection and caret');
      else pass('keyboard accent insertion replaces the selection and restores the caret');
      await tab.keyboard.press('Tab');
      await tab.keyboard.press('Tab');
      await tab.keyboard.press('Enter');
      await tab.waitForFunction(() => document.activeElement?.classList.contains('answer-input'));
      if (await input.inputValue() !== 'cááa') fail('Enter did not insert a second accent at the caret');
      else pass('all accents are keyboard reachable and Enter inserts at the caret');
      await input.dispatchEvent('keydown', { key: 'Enter', repeat: true });
      if (await tab.$('.feedback')) fail('a repeated Enter submitted the answer after accent insertion');
      await tab.keyboard.type('x');
      if (await input.inputValue() !== 'cááxa') fail('typing immediately after accent insertion lost a character');
      else pass('typing after accent insertion is retained and repeated Enter does not submit');
    }
    await context.close();
  }

  /* Ambush explains the timer and the touch and keyboard controls before entry. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, hasTouch: true, isMobile: true });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const input = await context.newCDPSession(tab);
    const swipeRight = async (target) => {
      const { x, y, height } = await target.boundingBox();
      const point = { x: x + 20, y: y + height / 2 };
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
      await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 65 }] });
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const choices = tab.locator('.ambush-opt');
    for (const [control, expected, label] of [
      ['swipe', 1, 'a right swipe across the choices'],
      ['tap', 0, 'a tap on the left choice'],
      ['1', 0, 'key 1 for the left choice'],
      ['2', 1, 'key 2 for the right choice'],
    ]) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Pasado")) .node');
      const stage = tab.locator('.stage-btn[data-mode="ambush"]');
      const note = stage.locator('.stage-text > em');
      const copy = await note.innerText();
      const seconds = /^You have (\d+) seconds per choice card, starting with the first\./.exec(copy)?.[1];
      if (seconds !== '7' || !/tap an answer.*swipe left or right across the choices/i.test(copy)) {
        fail('the Ambush briefing omits the first-card limit, tapping, or the swipe area');
      }
      const shortcut = /Press 1 for the left choice or 2 for the right\./;
      if (!shortcut.test(copy) || !await tab.getByRole('button', { name: shortcut }).and(stage).count()) {
        fail('the Ambush briefing omits keyboard shortcuts in its visible text or accessible name');
      }
      await note.scrollIntoViewIfNeeded();
      const fits = await note.evaluate((el) => {
        const card = el.closest('.stage-btn').getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        return [...range.getClientRects()].every((line) =>
          line.left >= card.left && line.right <= card.right && line.top >= card.top && line.bottom <= card.bottom);
      });
      if (!fits) fail('the Ambush briefing clips at 280×600');
      if (control === '1' || control === '2') await stage.press('Enter');
      else await stage.tap();
      await choices.first().waitFor();
      const timer = tab.getByRole('meter', { name: 'Mission countdown', exact: true });
      if (!seconds || await timer.getAttribute('aria-valuemax') !== seconds) fail('the first Ambush card countdown does not match its briefing');
      else pass('the Ambush briefing matches the first choice card countdown');
      if (control === 'swipe') {
        await swipeRight(tab.locator('.mission .prompt'));
        if (await tab.locator('.feedback').count()) fail('a swipe on the Ambush prompt submitted an answer');
        await swipeRight(choices.first());
      } else if (control === 'tap') await choices.first().tap();
      else await tab.keyboard.press(control);
      await tab.locator('.feedback').waitFor({ timeout: 3000 });
      const states = await choices.evaluateAll((buttons) => buttons.map((button) => button.dataset.s));
      const correct = !!await tab.locator('.verdict-good').count();
      // A timeout marks the correct choice, but no submitted choice.
      const selected = states.indexOf(correct ? 'right' : 'wrong');
      if (selected !== expected) fail(`Ambush did not submit the expected option after ${label}`);
      else pass(`Ambush accepts ${label}`);
    }
    await context.close();
  }

  /* Drive a timed card with a controlled clock. A pause must preserve the
     remainder before and after the deadline. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.clock.install();
    await tab.goto(base + '/index.html', { waitUntil: 'load' });
    await tab.waitForSelector('.map-screen .node');
    await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    await tab.waitForSelector('.region-screen');
    await tab.click('.stage-btn[data-mode="plain"]');
    await tab.waitForSelector('.mission.mode-plain');
    if (await tab.getByRole('meter', { name: 'Mission countdown', exact: true }).count()) fail('untimed Recon exposes a countdown');
    else pass('untimed Recon has no countdown');
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    await tab.clock.pauseAt((await tab.evaluate(() => Date.now())) + 1000);
    await tab.click('.stage-btn[data-mode="ambush"]');
    await tab.waitForSelector('.mission.mode-ambush .clock');
    const cdp = await context.newCDPSession(tab);
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '.clock' });
    const checkCountdown = async (seconds) => {
      const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
      const meter = nodes.find((node) => !node.ignored && node.role?.value === 'meter');
      const props = Object.fromEntries((meter?.properties ?? []).map(({ name, value }) => [name, value.value]));
      if (meter?.name?.value !== 'Mission countdown' || meter.value?.value !== seconds ||
          props.valuemin !== 0 || props.valuemax !== 7 || meter.description?.value !== `${seconds} of 7 seconds remaining` ||
          props.live || props.focusable) {
        fail(`the Ambush countdown does not expose ${seconds} of 7 seconds without live updates or a focus stop`);
      } else pass(`the Ambush countdown exposes ${seconds} of 7 seconds remaining`);
    };
    await checkCountdown(7);
    await tab.clock.runFor(2100);
    await checkCountdown(5);
    await tab.locator('.prompt-sub .term-link').first().click();
    await tab.waitForSelector('.gloss-card');
    await tab.clock.runFor(8000);
    if (await tab.$('.feedback')) fail('controlled clock expired while glossary was open');
    await tab.keyboard.press('Escape');
    await checkCountdown(5);
    await tab.clock.runFor(4500);
    if (await tab.$('.feedback')) fail('controlled clock expired before its remaining time');
    else pass('the resumed clock stays open before its deadline');
    await tab.clock.runFor(2000);
    if (!(await tab.$('.feedback'))) fail('controlled clock did not expire after its remaining time');
    else pass('the resumed clock expires after its remaining time');
    if (await tab.getByRole('meter', { name: 'Mission countdown', exact: true }).count()) fail('an expired card still exposes a countdown');
    await context.close();
  }

  /* Giving up must not skip Hear it and the glossary when tabbing forward. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      Math.random = () => 0; // First suffix card and example: nation.
    }, UNLOCKED);
    const tab = await context.newPage();
    const mission = tab.locator('.mission');
    const input = mission.getByRole('textbox', { name: 'Your answer' });
    const giveUp = mission.getByRole('button', { name: "I don't know", exact: true });
    const check = mission.getByRole('button', { name: 'Check', exact: true });
    const verdict = mission.locator('.verdict-text');
    const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
    for (const action of ['give up', 'Check', 'Enter']) {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
      await tab.locator('.stage-btn[data-mode="plain"]').click();
      if (await mission.locator('.prompt').textContent() !== 'nation') throw new Error('expected the seeded nation card');
      if (action === 'give up') {
        await giveUp.focus();
        await tab.keyboard.press('Enter');
      } else {
        await input.fill(action === 'Check' ? 'zzzz' : 'nación');
        await (action === 'Check' ? check : input).press('Enter');
      }
      await verdict.waitFor();
      const skipped = action === 'give up';
      if (await focused(verdict) !== skipped || await verdict.textContent() !== (action === 'Enter' ? 'Correct' : 'The answer is nación')) {
        fail(`${action} does not retain the expected focus behavior or grade`);
      }
      for (const name of ['Hear it', 'feminine', 'accent', 'Next']) {
        await tab.keyboard.press('Tab');
        const control = mission.getByRole('button', { name, exact: true });
        if (!await focused(control)) fail(`${action}: forward Tab did not reach ${name} in order`);
      }
      await assertPageFixed(tab, `La Fragua feedback after ${action} at 280×600`);
      if (skipped) {
        await verdict.focus();
        await tab.keyboard.press('Enter');
        if (await mission.locator('.prompt').textContent() === 'nation' || !await focused(input)) {
          fail('Enter on the revealed answer did not advance and focus the next input');
        } else pass('giving up focuses the answer before its controls and preserves Enter to advance');
      }
    }
    await context.close();
  }

  /* Lab groups early and late answers by the scheduled interval, not elapsed time. */
  for (const [timing, elapsedHours, interval, band] of [['early', 24, 8, '4–9 days'], ['late', 240, 3, '1–3 days']]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, timezoneId: 'UTC' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    const now = Date.parse('2026-12-08T12:00:00Z');
    const last = now - elapsedHours * 3_600_000;
    save.items['sfx:-tion'] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval, due: last + interval * 86_400_000, last, lapses: 0 };
    await context.addInitScript((value) => {
      localStorage.setItem('mx-pwa:mx:progress', value);
      Math.random = () => 0; // choose the first suffix card and its first example
    }, JSON.stringify(save));
    const tab = await context.newPage();
    await tab.clock.setFixedTime(new Date(now));
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    const recon = tab.locator('.stage-btn[data-mode="plain"]');
    const size = Number(await recon.locator('.stage-size').textContent());
    await recon.click();
    if (await tab.locator('.mission .prompt').textContent() !== 'nation') throw new Error('expected the seeded suffix card first');
    await tab.getByRole('textbox', { name: 'Your answer' }).fill('nación');
    await tab.getByRole('button', { name: 'Check', exact: true }).click();
    await tab.locator('.verdict-good').waitFor();
    for (let i = 1; i < size; i++) {
      await tab.getByRole('button', { name: 'Next', exact: true }).click();
      await tab.getByRole('button', { name: "I don't know", exact: true }).click();
    }
    await tab.getByRole('button', { name: 'See results', exact: true }).click();
    await tab.getByRole('button', { name: 'Back to La Fragua', exact: true }).click();
    await tab.click('.dock-btn[aria-label^="Lab"]');
    const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: band, exact: true }) });
    await row.waitFor();
    const cells = await row.getByRole('cell').allTextContents();
    if (cells[1] !== '1' || !cells[2]?.startsWith('100%')) fail(`the ${timing} review did not remain in the ${band} band`);
    else if (await tab.getByRole('columnheader', { name: 'Scheduled interval', exact: true }).count() !== 1 ||
      !await tab.getByText(/reviews you took early or late/).count()) fail(`Lab mislabels the interval for the ${timing} review`);
    else pass(`Lab labels the ${timing} review by its scheduled interval`);
    await context.close();
  }

  /* Test each corrupt record in isolation so one failure cannot mask the other. */
  for (const malformed of ['review band', 'card record']) {
    const context = await browser.newContext();
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    const id = 'rul:sfx:-tion';
    save.items[id] = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 3, due: 123, last: 100, lapses: 0 };
    save.scores.rules = { right: 5, total: 6, best: 83 };
    save.reviews = { '1-3': { right: 2, wrong: 1 } };
    const badId = 'rul:sfx:-ity';
    const expectedItems = { ...save.items };
    const expectedReviews = { ...save.reviews };
    if (malformed === 'review band') save.reviews.new = null;
    else save.items[badId] = null;
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const loaded = await tab.locator('.map-screen').waitFor({ timeout: 5000 }).then(() => true, (error) => {
      if (error.name !== 'TimeoutError') throw error;
      return false;
    });
    if (!loaded) fail(`a null ${malformed} prevents the map from loading`);
    else {
      await tab.click('.dock-btn[aria-label^="Lab"]');
      const interval = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: '1–3 days', exact: true }) });
      if (await interval.count() !== 1 || !await interval.getByRole('cell', { name: '3', exact: true }).count()) fail(`a null ${malformed} hides a valid interval`);
      await tab.getByRole('button', { name: 'Copy progress', exact: true }).click();
      const exported = JSON.parse(await tab.getByRole('textbox', { name: 'Progress data' }).inputValue());
      if (JSON.stringify(exported.reviews) !== JSON.stringify(expectedReviews) ||
          JSON.stringify(exported.items) !== JSON.stringify(expectedItems) ||
          JSON.stringify(exported.scores) !== JSON.stringify(save.scores) ||
          await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== JSON.stringify(save)) {
        fail(`loading a malformed ${malformed} changes valid history or overwrites the stored save`);
      } else pass(`a null ${malformed} does not block loading or change valid saved history`);
    }
    await context.close();
  }

  /* Topic, interval, and Arena reports use independent parts of the save. */
  for (const scenario of ['topic and Arena answers', 'legacy topic answers only', 'empty or unknown bands', 'legacy Arena answers only', 'zero Arena answers', 'fresh scores']) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    if (scenario === 'topic and Arena answers' || scenario === 'zero Arena answers') {
      save.scores.rules = { right: 6, total: 6, best: 6 };
      save.scores.gender = { right: 1, total: 2, best: 1 };
      save.reviews.new = { right: 7, wrong: 1 };
    }
    const legacyTopics = scenario === 'legacy topic answers only' || scenario === 'empty or unknown bands';
    if (legacyTopics) {
      delete save.reviews;
      save.scores.rules = { right: 5, total: 6, best: 83 };
      save.scores.sound = { right: 4, total: 6, best: 67 };
      save.scores.periphrasis = { right: 0, total: 6, best: 0 };
    }
    if (scenario === 'empty or unknown bands') {
      save.reviews = { new: { right: 0, wrong: 0 }, retired: { right: 7, wrong: 2 } };
      save.scores.suffix = { right: 0, total: 0 };
      save.scores.verbs = { total: 4 };
      save.scores.past = { right: 0, total: -1 };
      save.scores.subjunctive = { right: 1e308, total: 1e308 };
      save.scores.gender = { right: 0.5, total: 1 };
      save.scores.retired = { right: 2, total: 5 };
    }
    const hasArena = scenario === 'topic and Arena answers' || scenario === 'legacy Arena answers only' || scenario === 'empty or unknown bands';
    const arenaRight = scenario === 'legacy Arena answers only' ? 0 : 1;
    if (hasArena) save.scores.mixed = { right: arenaRight, total: 12, best: arenaRight };
    if (scenario === 'zero Arena answers') save.scores.mixed = { right: 0, total: 0, best: 0 };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    await tab.getByText('How the schedule is doing', { exact: true }).waitFor();
    const arena = tab.locator('.panel').filter({ has: tab.getByText('La Arena · mixed practice', { exact: true }) });
    const topicTable = tab.getByRole('table').filter({ has: tab.getByRole('columnheader', { name: 'Topic', exact: true }) });
    const rows = await topicTable.locator('tbody tr').evaluateAll((nodes) => nodes.map((row) => [...row.cells].map((cell) => cell.textContent)));
    const expectedRows = legacyTopics
      ? [['Los Atajos', '6', '0%'], ['El Oído', '6', '67%'], ['Los Cimientos', '6', '83%']]
      : save.scores.rules ? [['El o La', '2', '50%'], ['Los Cimientos', '6', '100%']] : [];
    if ((await arena.count()) !== Number(hasArena)) fail(`Lab shows the wrong Arena report for ${scenario}`);
    else if (hasArena && await arena.locator('.card-v').textContent() !== `12 answered · ${arenaRight ? 8 : 0}% correct`) fail(`Lab reports incorrect Arena totals for ${scenario}`);
    else pass(`Lab keeps Arena accuracy separate for ${scenario}`);
    if (await topicTable.count() !== Number(expectedRows.length > 0) || JSON.stringify(rows) !== JSON.stringify(expectedRows)) {
      fail(`Lab shows the wrong topic names, order, or totals for ${scenario}: ${JSON.stringify(rows)}`);
    }
    else pass(`Lab shows the expected topic rows for ${scenario}`);
    const hasBands = (save.reviews?.new?.right ?? 0) > 0;
    const interval = tab.getByRole('columnheader', { name: 'Scheduled interval', exact: true });
    const empty = tab.getByText(/^Nothing to report yet\./);
    if (await interval.count() !== Number(hasBands) || await empty.count() !== Number(!hasBands)) fail(`Lab shows the wrong interval state for ${scenario}`);
    if (legacyTopics && await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== JSON.stringify(save)) {
      fail('displaying legacy topic scores changes the saved progress');
    }
    await context.close();
  }

  /* Saved misses do not depend on review-interval totals. */
  for (const [lapses, hasBands] of [[3, false], [2, false], [3, true]]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.reviews = hasBands ? { new: { right: 0, wrong: 1 } } : {};
    save.items['snd:h'] = { right: 0, wrong: lapses, streak: 0, ease: 2.4, interval: 1, due: 1, last: 1, lapses };
    save.items['retired:snd'] = { ...save.items['snd:h'], wrong: 8, lapses: 8 };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    await tab.getByText('How the schedule is doing', { exact: true }).waitFor();
    const panel = tab.locator('.panel').filter({ hasText: 'How the schedule is doing' });
    const title = panel.getByText('Cards you keep missing', { exact: true });
    const expected = lapses >= 3 ? ['h · 3'] : [];
    const entries = await panel.locator('.requeue-l span').allTextContents();
    if (await title.count() !== Number(expected.length > 0) || JSON.stringify(entries) !== JSON.stringify(expected)) {
      fail(`Lab lists the wrong repeated misses with ${lapses} misses and interval totals ${hasBands ? 'present' : 'absent'}`);
    } else pass(`Lab lists the expected repeated misses with ${lapses} misses and interval totals ${hasBands ? 'present' : 'absent'}`);
    if (await panel.getByRole('columnheader', { name: 'Scheduled interval', exact: true }).count() !== Number(hasBands) ||
        await panel.getByText(/^Nothing to report yet\./).count() !== Number(!hasBands)) fail('repeated misses change the interval report');
    if (await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== JSON.stringify(save)) fail('displaying repeated misses changes the saved progress');
    await context.close();
  }

  /* Bare verb prompts in different tenses must have distinct Lab labels. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    for (const id of ['prets:tener', 'isf:tener', 'isf:hablar']) {
      save.items[id] = { right: 1, wrong: 5, streak: 0, ease: 2.4, interval: 1, due: 1, last: 1, lapses: id === 'isf:hablar' ? 4 : 3 };
    }
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    await tab.getByText('Cards you keep missing', { exact: true }).waitFor();
    const list = tab.locator('.lab-screen .panel').filter({ hasText: 'How the schedule is doing' }).locator('.requeue-l');
    const expected = ['hablar (imperfect subjunctive) · 4', 'tener (preterite) · 3', 'tener (imperfect subjunctive) · 3'];
    const entries = await list.locator('span').allTextContents();
    if (JSON.stringify(entries) !== JSON.stringify(expected)) fail(`Lab shows the wrong tense labels, counts, or order: ${entries.join(', ')}`);
    else pass('Lab distinguishes tener preterite from imperfect subjunctive and preserves miss counts and order');
    for (const scale of [100, 200]) {
      const fits = await list.evaluate((el, scale) => {
        const chips = [...el.querySelectorAll('span')];
        if (scale === 200) {
          for (const chip of chips) chip.style.fontSize = `${2 * parseFloat(getComputedStyle(chip).fontSize)}px`;
        }
        const listBox = el.getBoundingClientRect();
        return chips.every((chip) => {
          const range = document.createRange();
          range.selectNodeContents(chip);
          const box = chip.getBoundingClientRect();
          return box.left >= listBox.left - 1 && box.right <= listBox.right + 1 &&
            [...range.getClientRects()].every((text) => text.left >= box.left - 1 && text.right <= box.right + 1);
        });
      }, scale);
      if (!fits) fail(`Lab tense labels clip at 280px and ${scale}% text`);
    }
    await assertPageFixed(tab, 'Lab tense labels at 280×600');
    if (await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== JSON.stringify(save)) fail('Lab tense labels change saved progress');
    await context.close();
  }

  /* Lab labels shared suffix history by rule and excludes retired cards. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.reviews.new = { right: 1, wrong: 3 };
    const retired = Array.from({ length: 12 }, (_, i) => `retired:diagnostics:${i}`);
    for (const id of [...retired, "sfx:-tion", "rul:sfx:-tion"]) {
      save.items[id] = { right: 1, wrong: 8, streak: 0, ease: 2.4, interval: 1, due: 1, last: 1, lapses: id.startsWith("retired:") ? 8 : 3 };
    }
    await context.addInitScript((value) => localStorage.setItem("mx-pwa:mx:progress", value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + "/index.html");
    for (const draw of [0, 0.999999]) {
      await tab.evaluate((value) => { Math.random = () => value; }, draw);
      await tab.click('.dock-btn[aria-label^="Lab"]');
      await tab.getByText("Cards you keep missing", { exact: true }).waitFor();
      const entries = await tab.locator(".requeue-l span").allTextContents();
      if (entries.length !== 2 || !entries.includes("-tion → -ción · 3") || !entries.includes("-tion · 3")) {
        fail(`Lab did not list the suffix rule and the fixed prompt at draw ${draw}: ${entries.join(", ")}`);
      } else pass(`Lab lists the same suffix rule and fixed prompt without retired cards at draw ${draw}`);
      if (draw === 0) {
        await tab.click('.dock-btn[aria-label^="Ruta"]');
        await tab.locator('.map-screen').waitFor();
      }
    }
    const sound = tab.getByRole("button", { name: "Game sounds", exact: true, pressed: false });
    await sound.click();
    await tab.waitForFunction(() => JSON.parse(localStorage.getItem("mx-pwa:mx:progress")).game.settings.sound === true);
    const stored = await tab.evaluate(() => JSON.parse(localStorage.getItem("mx-pwa:mx:progress")).items);
    if (retired.some((id) => stored[id]?.lapses !== 8) || stored["sfx:-tion"]?.lapses !== 3) fail("Lab diagnostics changed saved lapse counts");
    else pass("Lab diagnostics preserve active and retired review history");
    await context.close();
  }

  /* Closing the progress field must return to its most recent opener. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => new Promise((resolve) => { window.finishProgressCopy = resolve; }) },
      });
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    const copy = 'Copy progress';
    const paste = 'Paste to restore';
    const button = (name) => tab.getByRole('button', { name, exact: true });
    const focused = (name) => button(name).evaluate((el) => el === document.activeElement);
    for (const [first, second, next] of [[copy, null, paste], [paste, null, 'Reset all'], [copy, paste, 'Reset all']]) {
      await button(first).press('Enter');
      if (second) await button(second).press('Enter');
      await tab.getByRole('textbox', { name: 'Progress data' }).waitFor();
      await button('Close').press('Enter');
      const opener = second ?? first;
      if (await tab.getByRole('textbox', { name: 'Progress data' }).count() || !await focused(opener)) {
        fail(`closing the progress field does not restore focus to ${opener}`);
      } else pass(`closing the progress field restores focus to ${opener}${second ? ' after switching openers' : ''}`);
      if (first === copy) await tab.evaluate(() => window.finishProgressCopy());
      await tab.keyboard.press('Tab');
      if (!await focused(next)) fail(`Tab after closing the progress field does not reach ${next}`);
    }
    if (await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== UNLOCKED) fail('opening and closing the progress field changes saved progress');
    await context.close();
  }

  /* A clipboard completion must not overwrite status from a newer action. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.progressCopies = [];
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => new Promise((resolve, reject) => window.progressCopies.push({ resolve, reject })) },
      });
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    const copy = tab.getByRole('button', { name: 'Copy progress', exact: true });
    const paste = tab.getByRole('button', { name: 'Paste to restore', exact: true });
    const panel = tab.locator('.panel').filter({ has: copy });
    const status = panel.getByRole('status');
    const field = panel.getByRole('textbox', { name: 'Progress data' });
    const settleCopy = (index, ok) => tab.evaluate(async ({ index, ok }) => {
      const { resolve, reject } = window.progressCopies[index];
      if (ok) resolve();
      else reject(new Error('Clipboard blocked by test'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, { index, ok });
    for (const [index, ok] of [[0, true], [1, false]]) {
      await copy.press('Enter');
      await paste.press('Enter');
      await settleCopy(index, ok);
      if (await status.textContent() !== '' || await field.inputValue() !== '' || !await paste.evaluate((el) => el === document.activeElement)) {
        fail(`a superseded Copy ${ok ? 'success' : 'failure'} changes the Paste status, field, or focus`);
      } else pass(`a superseded Copy ${ok ? 'success' : 'failure'} leaves Paste unchanged`);
    }
    await copy.press('Enter');
    await copy.press('Enter');
    await settleCopy(3, true);
    const latest = await status.textContent();
    await settleCopy(2, false);
    if (latest !== 'Copied to clipboard.' || await status.textContent() !== latest) fail('an older Copy replaces the newer Copy status');
    else pass('out-of-order Copy completion preserves the latest Copy status');
    await copy.press('Enter');
    await settleCopy(4, false);
    if (!(await status.textContent()).startsWith('Clipboard blocked') || !(await field.inputValue()).includes('"items"')) {
      fail('a current Copy failure no longer explains how to copy the export manually');
    } else pass('the latest Copy failure still offers manual export');
    if (await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== UNLOCKED) fail('clipboard status changes saved progress');
    await context.close();
  }

  /* Replacing a backup is destructive and needs an explicit second action. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.items.example = { right: 1, wrong: 0, streak: 1, ease: 2.4, interval: 3, due: 1, last: 1, lapses: 0 };
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html', { waitUntil: 'load' });
    await tab.waitForSelector('.map-screen');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    await tab.click('button:has-text("Paste to restore")');
    const input = tab.locator('textarea[aria-label="Progress data"]');
    await input.fill(JSON.stringify({ items: true }));
    await tab.click('button:has-text("Replace everything")');
    if (await tab.locator('button:has-text("Confirm replacement")').count()) fail('invalid items armed replacement');
    await input.fill(JSON.stringify({ items: {} }));
    await tab.click('button:has-text("Replace everything")');
    const before = await tab.evaluate(() => JSON.parse(localStorage.getItem('mx-pwa:mx:progress')));
    if (!before.items.example) fail('replacement changed the save before confirmation');
    else pass('replacement does not change the save before confirmation');
    if (!(await tab.locator('button:has-text("Cancel")').evaluate((el) => el === document.activeElement))) fail('replacement warning did not focus Cancel');
    await tab.keyboard.press('Tab');
    if (!(await tab.locator('button:has-text("Confirm replacement")').evaluate((el) => el === document.activeElement))) fail('Tab did not move from Cancel to Confirm');
    await tab.click('button:has-text("Cancel")');
    if (await tab.locator('button:has-text("Confirm replacement")').count()) fail('cancel did not disarm replacement');
    await tab.waitForFunction(() => document.activeElement?.textContent.includes('Replace everything'));
    await tab.click('button:has-text("Replace everything")');
    await input.fill(JSON.stringify({ items: { imported: { right: 2 } }, scores: {} }));
    if (await tab.locator('button:has-text("Confirm replacement")').count()) fail('editing the paste did not disarm replacement');
    await tab.click('button:has-text("Replace everything")');
    const other = await context.newPage();
    await other.goto(base + '/index.html', { waitUntil: 'load' });
    await other.evaluate(() => {
      const key = 'mx-pwa:mx:progress';
      localStorage.setItem(key, localStorage.getItem(key) + ' ');
    });
    await tab.waitForFunction(() => !document.querySelector('button[aria-describedby="replace-warning"]'));
    pass('another tab changing the save disarms replacement');
    await other.close();
    await tab.click('button:has-text("Replace everything")');
    await tab.click('button:has-text("Confirm replacement")');
    await tab.waitForFunction(() => {
      const items = JSON.parse(localStorage.getItem('mx-pwa:mx:progress')).items;
      return items.imported?.right === 2 && !items.example;
    });
    pass('confirmed replacement updates the save');
    await context.close();
  }

  /* Written h is usually silent; some loanwords retain a sound. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
    };
    const exception = (text) => /some loanwords.*hámster.*can have an audible h/i.test(text);
    await openRegion();
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'Consonants', exact: true }).click();
    const row = tab.getByRole('row').filter({ has: tab.getByRole('button', { name: 'Play h examples', exact: true }) });
    const reference = await row.textContent();
    if (!reference.includes('Usually silent') || !reference.includes('hola, hombre, hasta') || !exception(reference)) {
      fail('the Consonants Codex does not explain the usual h rule and the loanword exception');
    } else pass('the Consonants Codex teaches the usual h rule and the loanword exception');
    await openRegion();
    await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('sound', 'plain');
      const index = pool.findIndex((card) => card.id === 'snd:h');
      if (index < 0) throw new Error('missing saved h card ID');
      Math.random = () => (index + 0.5) / pool.length;
    });
    await tab.click('.stage-btn[data-mode="plain"]');
    const mission = tab.locator('.mission');
    await mission.locator('.opt').filter({ hasText: 'Usually silent' }).click();
    if (await mission.locator('.prompt').textContent() !== 'h' || !await mission.locator('.verdict-good').count() ||
        !exception(await mission.locator('.feedback .why').textContent())) {
      fail('the h drill does not accept the usual rule and explain the loanword exception');
    } else pass('the h drill accepts the usual rule and explains the loanword exception');
    await context.close();
  }

  /* A single r can also represent the trill inside a word. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.trillSpeech = [];
      window.speechSynthesis.speak = ({ text, lang }) => window.trillSpeech.push([text, lang]);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.getByRole('button', { name: /^El Oído,/ }).click();
    };
    const examples = 'perro, rojo, carro, enredo';
    const answer = 'Trilled — as is any r that starts a word';
    const note = 'Within a word, a single r is also trilled after n, l, or s, as in enredo.';
    await openRegion();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Consonants', exact: true }).click();
    const play = tab.getByRole('button', { name: 'Play rr examples', exact: true });
    const row = tab.getByRole('row').filter({ has: play });
    const cells = await row.getByRole('cell').allTextContents();
    if (cells[0] !== 'rr' || cells[1] !== `${answer}. ${note}` || !cells[2]?.includes(examples)) {
      fail('the rr Codex row does not contrast double rr, initial r, and r after n, l, or s');
    }
    await play.press('Enter');
    if (JSON.stringify(await tab.evaluate(() => window.trillSpeech)) !== JSON.stringify([[examples, 'es-MX']])) {
      fail('the rr Codex audio does not request all four examples');
    }
    await openRegion();
    await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('sound', 'plain');
      const index = pool.findIndex((card) => card.id === 'snd:rr');
      if (index < 0) throw new Error('missing rr drill fixture');
      Math.random = () => (index + 0.5) / pool.length;
    });
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== 'rr') fail('the trill test did not draw snd:rr');
    await mission.getByRole('button', { name: /Trilled — as is any r that starts a word$/ }).click();
    if (!await mission.locator('.verdict-good').count() ||
        await mission.locator('.feedback .why').textContent() !== `As in ${examples}. ${note}`) {
      fail('the rr drill does not keep the keyed answer and explain single r inside a word');
    } else pass('the rr Codex and drill explain single r after n, l, or s without changing the answer');
    await assertCardFits(tab, 'the rr feedback at 280×600');
    await context.close();
  }

  /* The taxi explanation distinguishes x between vowels from x before a consonant. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.taxiSpeech = [];
      window.speechSynthesis.speak = ({ text, lang }) => window.taxiSpeech.push([text, lang]);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.getByRole('button', { name: /^El Oído,/ }).click();
    };
    const note = 'In taxi and éxito, x is between vowels and sounds like ks. Before a consonant, as in experto, it can also sound like s.';
    await openRegion();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'The letter x', exact: true }).click();
    const play = tab.getByRole('button', { name: 'Play taxi', exact: true });
    const card = tab.locator('.codex .card.lift').filter({ has: play });
    if (await card.locator('.card-k').textContent() !== 'taxi, éxito, experto' ||
        await card.locator('.x-sound-label').textContent() !== 'ks' || await card.locator('.card-v').textContent() !== note) {
      fail('the ks Codex note does not explain the position of x in its examples');
    } else pass('the ks Codex note distinguishes between-vowel and pre-consonant x');
    await play.press('Enter');
    if (JSON.stringify(await tab.evaluate(() => window.taxiSpeech)) !== '[["taxi","es-MX"]]') fail('the ks Codex example does not request taxi');
    await assertPageFixed(tab, 'the letter x Codex chapter at 280×600');
    await openRegion();
    await tab.evaluate(async () => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('sound', 'plain');
      const index = pool.findIndex((card) => card.id === 'x:ks');
      if (index < 0) throw new Error('missing taxi drill fixture');
      Math.random = () => (index + 0.5) / pool.length;
    });
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    const choices = mission.locator('.opt');
    if (await mission.locator('.prompt').textContent() !== 'taxi' ||
        (await choices.allTextContents()).map((s) => s.replace(/^\d+\s*/, '')).sort().join('|') !== 'h|ks|s|sh') {
      fail('the taxi drill does not keep its prompt and four options');
    }
    await choices.filter({ hasText: /ks$/ }).click();
    if (!await mission.locator('.verdict-good').count() || await mission.locator('.feedback .why').textContent() !== note) {
      fail('the taxi drill does not accept ks and explain the position of x');
    } else pass('the taxi drill accepts ks and explains the position of x');
    await mission.getByRole('button', { name: 'Hear it', exact: true }).click();
    if (JSON.stringify(await tab.evaluate(() => window.taxiSpeech)) !== '[["taxi","es-MX"]]') fail('the taxi drill does not request the original audio');
    await assertCardFits(tab, 'the taxi drill feedback at 280×600');
    await context.close();
  }

  /* The y in yo is a consonant; the final y in hoy is part of the vowel sound. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.ySpeech = [];
      window.speechSynthesis.speak = (utterance) => window.ySpeech.push(utterance.text);
      window.speechSynthesis.cancel = () => {};
    }, UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
    };
    const examples = 'llamar, calle, yo';
    const cue = 'How do ll and consonant y, as in yo, sound in Mexico?';
    const note = /consonant y, as in yo.*final y in hoy is i-like, in the same syllable as o/s;
    await openRegion();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Consonants', exact: true }).click();
    const play = tab.getByRole('button', { name: 'Play ll / y examples', exact: true });
    const row = tab.getByRole('row').filter({ has: play });
    if (!note.test(await row.textContent())) fail('the consonants table does not distinguish consonant y from final y');
    await play.click();
    if ((await tab.evaluate(() => window.ySpeech)).join('|') !== examples) fail('the consonants table changed the ll / y speech examples');
    await openRegion();
    const selectCard = (mode, id) => tab.evaluate(async ({ mode, id }) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('sound', mode);
      const index = pool.findIndex((card) => card.id === id);
      if (index < 0) throw new Error(`missing saved sound card ID: ${id}`);
      Math.random = () => (index + 0.5) / pool.length;
    }, { mode, id });
    await selectCard('plain', 'snd:ll / y');
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== 'll / y' || await mission.locator('.prompt-sub').textContent() !== cue) {
      fail('the ll / y drill does not specify the consonant use before the answer');
    }
    await assertCardFits(tab, 'the ll / y consonant question at 280×600');
    await mission.locator('.opt').filter({ hasText: "English y — no Argentine 'sh'" }).click();
    if (!await mission.locator('.verdict-good').count() || !note.test(await mission.locator('.feedback .why').textContent())) {
      fail('the ll / y drill does not keep the keyed answer and explain the final y contrast');
    } else pass('the ll / y lesson and drill contrast yo and hoy without changing the keyed answer');
    await assertCardFits(tab, 'the ll / y feedback at 280×600');
    await openRegion();
    const sentence = 'Hace mucho calor hoy, ¿verdad?';
    await selectCard('ear', `dics:${sentence}`);
    await tab.locator('.stage-btn[data-mode="ear"]').click();
    await mission.getByRole('button', { name: 'Play dictation', exact: true }).click();
    const answer = mission.getByRole('textbox', { name: 'Your answer' });
    await answer.fill(sentence);
    await answer.press('Enter');
    if (!await mission.locator('.verdict-good').count() || !(await tab.evaluate(() => window.ySpeech)).includes(sentence)) {
      fail('By Ear no longer plays or accepts the hoy sentence');
    } else pass('By Ear still plays and accepts the hoy sentence');
    const hint = await mission.locator('.feedback .why').textContent();
    if (!hint.includes('h is silent in hace and hoy, so hace starts with an a sound. In Mexico, c before e sounds like s.')) {
      fail('By Ear does not identify the first sound in hace and the sound of c before e');
    } else pass('By Ear distinguishes the first sound in hace from c before e');
    const checkExplanationReachable = async (label) => {
      const explanation = mission.locator('.feedback .why');
      await explanation.scrollIntoViewIfNeeded();
      const readable = await explanation.evaluate((el) => {
        const frame = el.closest('.mission-body').getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()];
        return lines.length > 0 && lines.every((line) => line.left >= frame.left - 1 && line.right <= frame.right + 1 &&
          line.top >= frame.top - 1 && line.bottom <= frame.bottom + 1);
      });
      if (!readable) fail(`${label} explanation is not fully reachable at 280×600`);
    };
    await checkExplanationReachable('the hace dictation');
    const rain = 'Ya está lloviendo otra vez.';
    for (const [guess, verdict] of [[rain, 'good'], ['Ya esta lloviendo otra vez', 'good'], ['Yaestá lloviendo otra vez.', 'bad']]) {
      await openRegion();
      await selectCard('ear', `dics:${rain}`);
      await tab.locator('.stage-btn[data-mode="ear"]').click();
      await mission.getByRole('button', { name: 'Play dictation', exact: true }).click();
      if ((await tab.evaluate(() => window.ySpeech)).join('|') !== rain) fail('By Ear did not request the original rain sentence');
      await answer.fill(guess);
      await answer.press('Enter');
      if (!await mission.locator(`.verdict-${verdict}`).count()) fail(`By Ear does not grade ${guess} as ${verdict}`);
      const rainHint = "It's raining again. — In speech, ya and está can sound joined. In writing, keep them as two words. The v in vez sounds like b.";
      if (await mission.locator('.feedback .why').textContent() !== rainHint) {
        fail('By Ear does not distinguish linked ya está from written spacing');
      }
      await checkExplanationReachable('the ya está dictation');
    }
    pass('By Ear checks spaced and joined forms of ya está');
    await context.close();
  }

  /* Final consonant groups follow a different stress default from vowel + s. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    const openRegion = async () => {
      await tab.goto(base + '/index.html');
      await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
    };
    await openRegion();
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'Stress', exact: true }).click();
    const cases = [
      ['Ends in a vowel, n, or s', 'n or s after a vowel', 'LI-bros', 'Stress the second-to-last syllable'],
      ['Ends in any other consonant', 'a consonant group', 'ro-BOTS', 'Stress the last syllable'],
    ];
    for (const [, ending, example, answer] of cases) {
      // The Codex and drill use the same condition, answer, and example.
      const codex = tab.locator('.codex-body .card').filter({ hasText: example });
      const text = await codex.textContent();
      if (!text.includes(ending) || !text.includes(answer)) fail(`the El Oído Codex gives the wrong stress rule for ${example}`);
      else pass(`the El Oído Codex explains the stress in ${example}`);
    }
    for (const [key, ending, example, answer] of cases) {
      await openRegion();
      await tab.evaluate(async (key) => {
        const { poolFor } = await import('./src/lib/decks.js');
        const pool = poolFor('sound', 'plain');
        const index = pool.findIndex((card) => card.id === 'str:' + key);
        if (index < 0) throw new Error(`missing saved stress card ID: ${key}`);
        Math.random = () => (index + 0.5) / pool.length;
      }, key);
      await tab.click('.stage-btn[data-mode="plain"]');
      const mission = tab.locator('.mission');
      await mission.locator('.opt').filter({ hasText: answer }).click();
      if (!(await mission.locator('.prompt').textContent()).includes(ending) ||
          !await mission.locator('.verdict-good').count() ||
          !(await mission.locator('.feedback .why').textContent()).includes(example)) {
        fail(`the El Oído drill did not grade or explain the stress rule for ${example}`);
      } else pass(`the El Oído drill accepts and explains the stress rule for ${example}`);
    }
    await context.close();
  }

  /* The accent definition must explain the distinction tested by the card. */
  {
    const context = await browser.newContext({ viewport: { width: 320, height: 568 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    // With no review history, this roll selects the penultimate Rules card.
    await tab.evaluate(() => { Math.random = () => 0.98; });
    await tab.click('.stage-btn[data-mode="plain"]');
    await tab.getByText('tú / tu · él / el · sí / si · sé / se', { exact: true }).waitFor();
    await tab.locator('.mission .prompt-sub .term-link').filter({ hasText: /^accent$/ }).click();
    const meaning = await tab.locator('.gloss-what').innerText();
    const examples = await tab.locator('.gloss-ex').innerText();
    if (!/usual rules would not stress.*tell apart words/is.test(meaning) ||
        !/café has stress on the last syllable.*tú \(you\) and tu \(your\)/is.test(examples)) {
      fail('the accent glossary does not explain both uses with examples');
    } else pass('the accent glossary explains stress and word distinctions');
    const examplesFit = await tab.locator('.gloss-ex').evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      const dialog = el.closest('.gloss-card').getBoundingClientRect();
      return top >= Math.max(0, dialog.top) && bottom <= Math.min(innerHeight, dialog.bottom);
    });
    if (!examplesFit) fail('the accent glossary clips its examples at 320×568');
    await assertPageFixed(tab, 'the accent glossary');
    await tab.keyboard.press('Escape');
    await tab.locator('.gloss-card').waitFor({ state: 'hidden' });
    await tab.getByRole('button', { name: /Telling apart two words spelled the same/ }).click();
    if (!await tab.locator('.verdict-good').isVisible()) fail('the accent distinction card rejected its existing answer');
    else pass('the accent distinction card still accepts its existing answer');
    await context.close();
  }

  /* A trigger can point to different moods depending on its meaning. */
  {
    const context = await browser.newContext({ viewport: { width: 280, height: 360 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("El Subjuntivo")) .node');
    await tab.locator('.codex-link').click();
    for (const [phrase, mood] of [['cuando (still to happen)', 'Subjunctive'], ['cuando (routine or past)', 'Indicative']]) {
      const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: phrase, exact: true }) });
      if (await row.getByRole('cell', { name: mood, exact: true }).count() !== 1) fail(`the trigger table lost the ${mood} reading of ${phrase}`);
    }
    const moodLink = tab.locator('.codex-body .lede').getByRole('button', { name: 'subjunctive', exact: true }).first();
    await moodLink.press('Enter');
    const moodDialog = tab.getByRole('dialog', { name: 'subjunctive', exact: true });
    const moodExamples = await moodDialog.locator('.gloss-ex').textContent();
    if (!(await moodDialog.locator('.gloss-what').textContent()).includes('reactions to facts') ||
        !moodExamples.includes('Espero que venga — I hope he comes.') ||
        !moodExamples.includes("Me alegra que estés aquí — I'm glad you're here.")) {
      fail('the subjunctive glossary does not give both the hope and reaction examples');
    } else pass('the subjunctive glossary explains reactions to facts');
    const moodExample = moodDialog.locator('.gloss-ex');
    await moodExample.scrollIntoViewIfNeeded();
    if (!await moodExample.evaluate((el) => {
      const frame = el.closest('.gloss-card').getBoundingClientRect();
      const rect = el.getBoundingClientRect();
      return rect.top >= Math.max(0, frame.top) - 1 && rect.bottom <= Math.min(innerHeight, frame.bottom) + 1;
    })) fail('the subjunctive examples are not reachable at 280×360');
    await tab.keyboard.press('Escape');
    await moodDialog.waitFor({ state: 'hidden' });
    if (!await moodLink.evaluate((el) => el === document.activeElement)) fail('closing the subjunctive glossary does not return keyboard focus');
    await tab.getByRole('button', { name: 'In the past', exact: true }).press('Enter');
    const intro = await tab.locator('.codex-body .lede').textContent();
    if (!intro.includes('trigger already calls for the subjunctive') || !intro.includes('quería que vinieras') ||
        !intro.includes('A past main verb alone does not change the mood.')) {
      fail('the past-tense introduction overstates when the imperfect subjunctive applies');
    }
    const link = tab.getByRole('button', { name: 'trigger', exact: true });
    await link.press('Enter');
    const dialog = tab.getByRole('dialog', { name: 'trigger', exact: true });
    const definition = await dialog.locator('.gloss-what').textContent();
    const example = dialog.locator('.gloss-ex');
    const text = await example.textContent();
    if (!/Some require a particular mood.*meaning in context matters/s.test(definition) ||
        !/Cuando llegues, avísame.*future arrival → subjunctive.*Cuando llego a casa, ceno.*routine → indicative/s.test(text)) {
      fail('the trigger glossary does not distinguish required mood from context-dependent mood');
    } else pass('the trigger glossary contrasts future and habitual cuando without changing the table');
    await example.scrollIntoViewIfNeeded();
    const reachable = await example.evaluate((el) => {
      const frame = el.closest('.gloss-card').getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      const lines = [...range.getClientRects()];
      return lines.length > 0 && lines.every((rect) => rect.left >= frame.left - 1 && rect.right <= frame.right + 1 &&
        rect.top >= Math.max(0, frame.top) - 1 && rect.bottom <= Math.min(innerHeight, frame.bottom) + 1);
    });
    if (!reachable) fail('the trigger examples are not reachable at 280×360');
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    await close.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
    if (!await link.evaluate((el) => el === document.activeElement)) fail('closing the trigger glossary does not return keyboard focus');
    await assertPageFixed(tab, 'the trigger glossary');
    await tab.getByRole('button', { name: 'Where it turns up', exact: true }).press('Enter');
    const past = tab.getByRole('row').filter({ has: tab.getByText('Quería que vinieras.', { exact: true }) });
    const cells = await past.getByRole('cell').allTextContents();
    if (cells[0] !== 'a subjunctive trigger in a past context' || !cells[1]?.includes('I wanted you to come.') ||
        !cells[2]?.includes('the construction calls for the subjunctive and the clause is viewed from a past time') ||
        !cells[2]?.includes('Sabía que vivías en Guadalajara still uses the indicative.')) {
      fail('the past-trigger row does not distinguish subjunctive backshift from factual indicative');
    } else pass('the past-trigger row separates subjunctive backshift from factual indicative');
    await assertPageFixed(tab, 'the past-use table at 280×360');
    await tab.getByRole('button', { name: 'The triggers', exact: true }).press('Enter');
    const factual = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: 'sé que', exact: true }) });
    if (await factual.getByRole('cell', { name: 'Indicative', exact: true }).count() !== 1) fail('sé que no longer shows Indicative');
    else pass('the trigger table still lists sé que as Indicative');
    await context.close();
  }

  /* A long Los Cimientos card must not paint its choices over feedback.
     When space is short, the full feedback must be reachable by scrolling. */
  for (const viewport of [{ width: 360, height: 640 }, { width: 320, height: 568 }, { width: 740, height: 360 }]) {
    const context = await browser.newContext({ viewport });
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      let a = 12;
      Math.random = () => {
        a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
      };
    }, UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html', { waitUntil: 'load' });
    await tab.waitForSelector('.map-screen .node');
    await tab.click('.dock-btn[aria-label^="Ruta"]');
    await tab.waitForTimeout(120);
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    await tab.waitForSelector('.region-screen');
    await tab.click('.stage-btn:not([disabled])');
    await tab.waitForSelector('.mission');
    const prompt = await tab.$eval('.prompt', (el) => el.textContent);
    if (!prompt.includes('¿qué?')) fail(`seeded overlap test selected an unexpected card: ${prompt}`);
    await tab.click('.opt:not([disabled])');
    await settled(tab);
    const overlap = await tab.evaluate(() => {
      const options = [...document.querySelectorAll('.opts .opt')];
      const feedback = document.querySelector('.feedback');
      return Math.max(...options.map((el) => el.getBoundingClientRect().bottom)) - feedback.getBoundingClientRect().top;
    });
    if (overlap > 1) fail(`answered choices overlap feedback by ${Math.round(overlap)}px`);
    else if (await assertCardFits(tab, `long answered Los Cimientos card at ${viewport.width}×${viewport.height}`)) pass(`long answered choices do not overlap feedback at ${viewport.width}×${viewport.height}`);
    const needsScroll = await tab.$eval('.mission-body', (el) => el.scrollHeight > el.clientHeight + 1);
    if (needsScroll) {
      await tab.focus('.mission-body');
      await tab.keyboard.press('Space');
      await tab.waitForTimeout(300);
      const state = await tab.$eval('.mission-body', (el) => ({ scrolled: el.scrollTop > 0, answered: el.closest('.mission').dataset.answered }));
      if (!state.scrolled || state.answered !== 'true') fail(`Space did not scroll the answered card at ${viewport.width}×${viewport.height}`);
      const before = await tab.$eval('.mission-body', (el) => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop;
      });
      await tab.keyboard.press('Shift+Space');
      await tab.waitForFunction((before) => document.querySelector('.mission-body').scrollTop < before, before);
      if (await tab.locator('.mission').getAttribute('data-answered') !== 'true') fail('Shift+Space advanced instead of scrolling the feedback up');
      else pass('Shift+Space scrolls focused overflow feedback up without advancing');
    }
    const reached = await tab.$eval('.mission-body', (el) => {
      el.scrollTop = el.scrollHeight;
      const feedback = el.querySelector('.feedback').getBoundingClientRect();
      return feedback.bottom <= el.getBoundingClientRect().bottom + 1;
    });
    if (!reached) fail(`feedback cannot be reached at ${viewport.width}×${viewport.height}`);
    const footerVisible = await tab.$eval('.mission-foot button', (el) => {
      const r = el.getBoundingClientRect();
      return r.bottom <= innerHeight && r.top >= 0;
    });
    if (!footerVisible) fail(`Next button is not visible at ${viewport.width}×${viewport.height}`);
    await context.close();
  }

  /* Optional feedback audio must not offer a dead button without speech synthesis. */
  for (const [api, guess, verdict] of [['missing', 'nación', 'good'], ['missing', 'país', 'bad'], ['supported', 'nación', 'good']]) {
    const context = await browser.newContext({ viewport: { width: 280, height: 600 }, reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript(({ save, api }) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      Math.random = () => 0;
      window.feedbackSpeech = [];
      if (api === 'missing') delete window.speechSynthesis;
      else {
        window.speechSynthesis.cancel = () => {};
        window.speechSynthesis.speak = (utterance) => window.feedbackSpeech.push([utterance.text, utterance.lang]);
      }
    }, { save: UNLOCKED, api });
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.locator('.stage-btn[data-mode="plain"]').click();
    const mission = tab.locator('.mission');
    if (await mission.locator('.prompt').textContent() !== 'nation') fail('the optional speech test did not draw nation');
    const input = mission.getByRole('textbox', { name: 'Your answer' });
    await input.fill(guess);
    await input.press('Enter');
    const status = mission.getByRole('status').filter({ has: tab.locator('.verdict-text') });
    const hear = status.getByRole('button', { name: 'Hear it', exact: true });
    const note = status.getByText('Audio unavailable.', { exact: true });
    if (!await status.evaluate((el, kind) => el.classList.contains(`verdict-${kind}`), verdict)) fail(`${api} speech changed the grading verdict`);
    if (api === 'missing') {
      if (await hear.count() || !await note.isVisible()) fail('feedback offers unusable speech or omits the audio notice');
      else pass(`feedback explains missing optional audio after a ${verdict === 'good' ? 'correct' : 'wrong'} answer`);
    } else {
      if (await note.count()) fail('feedback says audio is unavailable with a supported API');
      await hear.press('Enter');
      if (JSON.stringify(await tab.evaluate(() => window.feedbackSpeech)) !== JSON.stringify([['nación', 'es-MX']])) {
        fail('the optional speech control did not request nación exactly once');
      } else pass('Hear it requests the canonical answer once when speech synthesis is supported');
    }
    await assertCardFits(tab, `feedback with ${api} audio at 280×600`);
    await mission.getByRole('button', { name: 'Next', exact: true }).press('Enter');
    if (await mission.locator('.prompt').textContent() !== 'decision' || await status.count()) fail('Next cannot leave the audio feedback');
    await context.close();
  }

  /* Recon can draw dictation; missing speech is a card-level warning. */
  for (const [speechAvailable, dictation] of [[false, true], [true, true], [false, false]]) {
    const context = await browser.newContext({ viewport: { width: 320, height: 640 } });
    await noWebfont(context);
    await context.addInitScript(({ save, speechAvailable }) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      if (!speechAvailable) delete window.speechSynthesis;
    }, { save: UNLOCKED, speechAvailable });
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    if (await tab.evaluate(() => 'speechSynthesis' in window) !== speechAvailable) throw new Error('incorrect speech API fixture');
    await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
    await tab.evaluate(async (listen) => {
      const { poolFor } = await import('./src/lib/decks.js');
      const pool = poolFor('sound', 'plain');
      const index = pool.findIndex((card) => !!card.listen === listen);
      if (index < 0) throw new Error('missing Recon speech fixture');
      Math.random = () => (index + 0.5) / pool.length;
    }, dictation);
    await tab.click('.stage-btn[data-mode="plain"]');
    const mission = tab.locator('.mission.mode-plain');
    await mission.waitFor();
    const warning = mission.locator('.no-voice');
    const showsDictation = await mission.getByRole('button', { name: 'Play dictation', exact: true }).count() === 1;
    if (showsDictation !== dictation) fail('Recon did not draw the expected speech fixture');
    else if (!speechAvailable && dictation) {
      if (!await warning.isVisible() || !/This browser has no speech synthesis\. Dictation cards need it to play the prompt\./.test(await warning.textContent())) {
        fail('Recon dictation does not explain the missing speech requirement');
      } else pass('Recon dictation explains the missing speech requirement');
    } else if (await warning.count()) fail('Recon shows the speech warning when it does not apply');
    else pass(`Recon omits the warning ${speechAvailable ? 'with the speech API' : 'on a non-dictation card'}`);
    await context.close();
  }

  /* Lesson audio is independent of the game sound effects setting. */
  {
    const context = await browser.newContext();
    await noWebfont(context);
    await context.addInitScript((save) => {
      localStorage.setItem('mx-pwa:mx:progress', save);
      window.lessonSpeech = [];
      window.activeLessonSpeech = null;
      window.lessonCancels = 0;
      window.speechSynthesis.speak = (utterance) => {
        window.activeLessonSpeech = utterance;
        window.lessonSpeech.push(utterance.text);
      };
      window.finishLessonSpeech = (event = 'onend') => {
        const utterance = window.activeLessonSpeech;
        window.activeLessonSpeech = null;
        utterance?.[event]?.();
      };
      window.speechSynthesis.cancel = () => {
        window.activeLessonSpeech = null;
        window.lessonCancels++;
      };
    }, UNLOCKED);

    const playDictation = (page) => page.getByRole('button', { name: 'Play dictation', exact: true });
    for (const [kind, roll, expected] of [
      ['word', 0, 'jamón'],
      ['sentence', 0.999999, 'Nos vemos el jueves en la esquina.'],
    ]) {
      const first = await context.newPage();
      await first.goto(base + '/index.html');
      await first.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
      // With no history, a low or high roll picks the first word or last sentence.
      await first.evaluate((value) => { Math.random = () => value; }, roll);
      await first.click('.stage-btn[data-mode="ear"]');
      await first.locator('.mission .listen').waitFor();
      const play = playDictation(first);
      if (!await play.count()) fail(`the first dictation ${kind} does not expose a Play dictation button`);
      else {
        if (await first.evaluate(() => window.lessonSpeech.length)) fail(`the first dictation ${kind} played automatically`);
        await play.click();
        const requests = await first.evaluate(() => window.lessonSpeech);
        if (requests.length !== 1 || requests[0] !== expected) fail(`Play dictation did not request the first ${kind}: ${requests.join(' | ')}`);
        else pass(`Play dictation requests the first ${kind} on demand`);
      }
      await first.close();
    }

    for (const [word, meaning, homophone] of [['hola', 'a greeting', 'ola'], ['vaca', 'a cow', 'baca']]) {
      for (const guess of [word, homophone]) {
        const first = await context.newPage();
        await first.setViewportSize({ width: 280, height: 600 });
        await first.goto(base + '/index.html');
        await first.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
        await first.evaluate((target) => {
          const { dictation, sentenceDictation } = window.MX;
          const index = dictation.findIndex(({ w }) => w === target);
          if (index < 0) throw new Error(`missing dictation card: ${target}`);
          // All By Ear cards have equal weight in this fresh save.
          Math.random = () => (index + 0.5) / (dictation.length + sentenceDictation.length);
        }, word);
        await first.click('.stage-btn[data-mode="ear"]');
        const prompt = first.locator('.mission .prompt-sub');
        if (await prompt.textContent() !== `Listen, then spell what you hear. Meaning: ${meaning}.`) {
          fail(`the ${word} dictation does not show only its meaning cue before the answer`);
        } else if (await assertCardFits(first, `${word} dictation before answering at 280px`)) {
          pass(`the ${word} dictation shows its meaning cue at 280px`);
        }
        await playDictation(first).click();
        const requests = await first.evaluate(() => window.lessonSpeech);
        if (requests.length !== 1 || requests[0] !== word) fail(`the ${word} dictation did not request the original word exactly once`);
        const input = first.locator('.answer-input');
        await input.fill(guess);
        await input.press('Enter');
        await first.locator('.feedback').waitFor();
        const verdict = guess === word ? 'good' : 'bad';
        if (!await first.locator(`.verdict-${verdict}`).isVisible()) fail(`the ${word} dictation graded ${guess} incorrectly`);
        else pass(`the ${word} dictation ${guess === word ? 'accepts' : 'rejects'} ${guess}`);
        await first.close();
      }
    }

    const regreso = 'Ahorita regreso, espérame tantito.';
    for (const guess of [regreso, regreso.replace('regreso', 'rregreso')]) {
      const first = await context.newPage();
      await first.setViewportSize({ width: 280, height: 600 });
      await first.goto(base + '/index.html');
      await first.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
      await first.evaluate((target) => {
        const { dictation, sentenceDictation } = window.MX;
        const index = sentenceDictation.findIndex(({ s }) => s === target);
        if (index < 0) throw new Error(`missing sentence dictation card: ${target}`);
        Math.random = () => (dictation.length + index + 0.5) / (dictation.length + sentenceDictation.length);
      }, regreso);
      await first.click('.stage-btn[data-mode="ear"]');
      await playDictation(first).click();
      const requests = await first.evaluate(() => window.lessonSpeech);
      if (requests.length !== 1 || requests[0] !== regreso) fail('the regreso dictation did not request the original sentence');
      const input = first.locator('.answer-input');
      await input.fill(guess);
      await input.press('Enter');
      const feedback = first.locator('.feedback');
      await feedback.waitFor();
      const verdict = guess === regreso ? 'good' : 'bad';
      if (!await feedback.locator(`.verdict-${verdict}`).isVisible() ||
          !/a trill spelled with one r at the start of regreso\b/i.test(await feedback.locator('.why').textContent())) {
        fail(`the regreso dictation does not grade or explain ${guess} correctly`);
      } else {
        pass(`the regreso dictation ${verdict === 'good' ? 'accepts regreso' : 'rejects rregreso'} and explains the initial r`);
      }
      await first.close();
    }

    const tab = await context.newPage();
    await tab.goto(base + '/index.html', { waitUntil: 'load' });
    await tab.click('.dock-btn[aria-label^="Lab"]');
    const toggle = tab.getByRole('button', { name: 'Game sounds', exact: true, pressed: false });
    const description = await toggle.getAttribute('aria-describedby', { timeout: 5000 });
    const help = tab.locator(`#${description}`);
    if (!await help.isVisible() || !/lesson audio.*automatically.*dictation/i.test(await help.textContent())) fail('Game sounds does not explain automatic lesson audio');
    await tab.click('.dock-btn[aria-label^="Ruta"]');
    await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
    await tab.click('.stage-btn[data-mode="ear"]');
    await tab.getByRole('button', { name: "I don't know" }).click();
    const before = await tab.evaluate(() => window.lessonSpeech.length);
    if (before !== 0) fail('the first By Ear card requested speech without Play');
    await tab.getByRole('button', { name: 'Next', exact: true }).click();
    await tab.waitForFunction((count) => window.lessonSpeech.length > count, before);
    pass('dictation still requests lesson audio with game sounds off');
    const play = playDictation(tab);
    const speech = () => tab.evaluate(() => ({ active: window.activeLessonSpeech?.text ?? null, requests: window.lessonSpeech.length, cancels: window.lessonCancels }));
    const beforeReplay = await speech();
    await play.click();
    const replay = await speech();
    if (!replay.active || replay.requests !== beforeReplay.requests + 1 || replay.cancels !== beforeReplay.cancels + 1) {
      fail('Play did not restart dictation audio on the current card');
    } else pass('Play still restarts dictation audio inside the mission');
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    await tab.waitForSelector('.region-screen');
    const left = await speech();
    if (left.active || left.cancels !== replay.cancels + 1) fail('leaving the mission did not cancel its active lesson speech exactly once');
    else pass('leaving the mission cancels active lesson speech');

    const ear = tab.locator('.stage-btn[data-mode="ear"]');
    const size = Number(await ear.locator('.stage-size').textContent());
    for (const state of ['active', 'onend', 'onerror']) {
      await ear.click();
      for (let i = 0; i < size; i++) {
        await tab.getByRole('button', { name: "I don't know", exact: true }).click();
        if (i + 1 < size) await tab.getByRole('button', { name: 'Next', exact: true }).click();
      }
      const beforeHearIt = await speech();
      await tab.getByRole('button', { name: 'Hear it', exact: true }).click();
      const replayed = await speech();
      if (!replayed.active || replayed.requests !== beforeHearIt.requests + 1 || replayed.cancels !== beforeHearIt.cancels + 1) {
        fail('Hear it does not replay the final dictation before results');
      }
      if (state !== 'active') await tab.evaluate((event) => window.finishLessonSpeech(event), state);
      const beforeResults = await speech();
      await tab.getByRole('button', { name: 'See results', exact: true }).click();
      const back = tab.getByRole('button', { name: 'Back to El Oído', exact: true });
      await back.waitFor();
      const results = await speech();
      if (results.active || results.requests !== beforeResults.requests || results.cancels !== beforeResults.cancels + Number(state === 'active')) {
        fail(`opening results does not cancel only active lesson speech (${state})`);
      } else pass(`opening results cancels only active lesson speech (${state})`);
      await back.click();
      await tab.waitForSelector('.region-screen');
      const leftResults = await speech();
      if (leftResults.active || leftResults.cancels !== beforeResults.cancels + Number(state === 'active')) {
        fail(`leaving results requests an unexpected cancellation (${state})`);
      }
    }

    const originalViewport = tab.viewportSize();
    await tab.setViewportSize({ width: 280, height: 600 });
    const blurb = await tab.locator('.region-blurb').textContent();
    if (!blurb.includes('five vowel sounds') || !blurb.includes('Unstressed vowels can sound weaker in some Mexican speech')) {
      fail('the El Oído briefing does not distinguish the five sounds from possible weakening');
    } else pass('the El Oído briefing allows for vowel weakening');
    await tab.locator('.codex-link').click();
    const vowelChapter = tab.locator('.codex');
    const lede = await vowelChapter.locator('.codex-body .lede').textContent();
    if (!await vowelChapter.getByRole('heading', { name: 'The five vowel sounds', exact: true }).isVisible() ||
        !lede.includes('five basic vowel sounds') || !lede.includes('In some Mexican speech, unstressed vowels can sound shorter or weaker') ||
        !lede.includes('does not routinely replace unstressed vowels with a schwa') || !lede.includes('the first sound in English about')) {
      fail('the Five vowels chapter misstates how unstressed vowels can sound');
    } else pass('the Five vowels chapter distinguishes weakening from routine English vowel reduction');
    const words = ['casa', 'mesa', 'vino', 'loco', 'luna'];
    if ((await vowelChapter.locator('.card-x').allTextContents()).join('|') !== words.join('|')) fail('the Five vowels chapter changed its examples');
    for (const word of words) {
      const example = vowelChapter.getByRole('button', { name: `Play ${word}`, exact: true });
      const before = await speech();
      await example.click();
      const after = await speech();
      if (after.active !== word || after.requests !== before.requests + 1) fail(`Play ${word} changed its vowel example speech`);
    }
    await assertPageFixed(tab, 'the Five vowels chapter at 280×600');
    await tab.setViewportSize(originalViewport);
    await tab.getByRole('button', { name: 'Consonants', exact: true }).click();
    const names = await tab.locator('.codex .speak').evaluateAll((buttons) => buttons.map((b) => b.getAttribute('aria-label')));
    if (names.length < 2 || names.some((name) => !name || name === 'Play audio') || new Set(names).size !== names.length) {
      fail('Consonants audio buttons do not have distinct example names');
    } else pass('Consonants audio buttons have distinct example names');
    for (const [label, expected] of [['Play h examples', 'hola, hombre, hasta'], ['Play j examples', 'jamón, trabajo, hijo']]) {
      const example = tab.getByRole('button', { name: label, exact: true });
      if (await example.count() !== 1) { fail(`Consonants has no unique ${label} button`); continue; }
      const before = await speech();
      await example.press('Enter');
      const after = await speech();
      if (after.active !== expected || after.requests !== before.requests + 1 || after.cancels !== before.cancels + 1) {
        fail(`${label} does not request its original audio and replace the previous request`);
      } else pass(`${label} requests its original audio`);
    }
    const beforeChapter = await speech();
    await tab.getByRole('button', { name: 'Consonants', exact: true }).press('Enter');
    if (JSON.stringify(await speech()) !== JSON.stringify(beforeChapter)) fail('selecting the current chapter changed active audio');
    await tab.getByRole('button', { name: 'Stress', exact: true }).press('Enter');
    const afterChapter = await speech();
    if (afterChapter.active || afterChapter.cancels !== beforeChapter.cancels + 1 || afterChapter.requests !== beforeChapter.requests) {
      fail('changing Codex chapters did not stop the previous example exactly once');
    } else pass('changing Codex chapters stops the previous example');
    await tab.getByRole('button', { name: 'Five vowels', exact: true }).click();
    if (JSON.stringify(await speech()) !== JSON.stringify(afterChapter)) fail('a chapter without owned audio changed the speech queue');
    await tab.getByRole('button', { name: 'Play casa', exact: true }).click();
    const beforeNext = await speech();
    await tab.locator('.codex .screen-foot').getByRole('button', { name: /^Next/ }).press('Enter');
    const afterNext = await speech();
    if (afterNext.active || afterNext.cancels !== beforeNext.cancels + 1 || afterNext.requests !== beforeNext.requests) {
      fail('the Codex footer Next did not stop the previous example exactly once');
    }
    await tab.getByRole('button', { name: 'Play h examples', exact: true }).click();
    const beforeBack = await speech();
    await tab.locator('.codex .screen-foot').getByRole('button', { name: /Back$/ }).press('Enter');
    const afterBack = await speech();
    if (afterBack.active || afterBack.cancels !== beforeBack.cancels + 1 || afterBack.requests !== beforeBack.requests) {
      fail('the Codex footer Back did not stop the previous example exactly once');
    } else pass('footer chapter controls stop the previous example');
    const casa = tab.getByRole('button', { name: 'Play casa', exact: true });
    if (await casa.count() !== 1) fail('Five vowels lost the Play casa name');
    const beforeCasa = await speech();
    await casa.click();
    const codex = await speech();
    if (codex.active !== 'casa' || codex.requests !== beforeCasa.requests + 1) fail('Play casa does not request its original audio');
    else pass('Play casa keeps its name and requests its original audio');
    const exitCodex = async () => {
      await tab.getByRole('button', { name: 'Back to the region', exact: true }).click();
      await tab.waitForSelector('.region-screen');
    };
    await exitCodex();
    const afterCodex = await speech();
    if (afterCodex.active || afterCodex.cancels !== codex.cancels + 1) fail('leaving the Codex did not cancel its active speech exactly once');
    else pass('leaving the Codex cancels its active speech');
    await ear.click();
    await play.waitFor();
    const firstMission = await speech();
    if (firstMission.active || firstMission.requests !== afterCodex.requests || firstMission.cancels !== afterCodex.cancels) {
      fail('the first By Ear card did not start with an empty speech queue after leaving the Codex');
    }
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    await tab.waitForSelector('.region-screen');

    // Native speech not started by either hook must survive both silent exits.
    await tab.evaluate(() => window.speechSynthesis.speak(new SpeechSynthesisUtterance('unowned speech')));
    const unrelated = await speech();
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'Stress', exact: true }).click();
    if (JSON.stringify(await speech()) !== JSON.stringify(unrelated)) fail('a silent chapter switch changed unrelated speech');
    await exitCodex();
    await ear.click();
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    await tab.waitForSelector('.region-screen');
    const afterSilent = await speech();
    if (afterSilent.active !== unrelated.active || afterSilent.cancels !== unrelated.cancels || afterSilent.requests !== unrelated.requests) {
      fail('a silent Codex or mission exit canceled or changed unrelated speech');
    } else pass('silent Codex and mission exits do not cancel unrelated speech');

    await tab.locator('.codex-link').click();
    await casa.click();
    await tab.evaluate(() => window.finishLessonSpeech());
    const ended = await speech();
    await tab.getByRole('button', { name: 'Consonants', exact: true }).click();
    if (JSON.stringify(await speech()) !== JSON.stringify(ended)) fail('a chapter switch canceled finished speech');
    await tab.getByRole('button', { name: 'Play h examples', exact: true }).click();
    await tab.evaluate(() => window.finishLessonSpeech());
    const endedBeforeExit = await speech();
    await exitCodex();
    if (JSON.stringify(await speech()) !== JSON.stringify(endedBeforeExit)) fail('leaving the Codex canceled speech that had already finished');
    else pass('leaving the Codex does not cancel finished speech');

    await tab.locator('.codex-link').click();
    await casa.click();
    const beforeDock = await speech();
    await tab.click('.dock-btn[aria-label^="Lab"]');
    await tab.locator('.codex').waitFor({ state: 'hidden' });
    const afterDock = await speech();
    if (afterDock.active || afterDock.cancels !== beforeDock.cancels + 1) fail('opening Lab did not cancel active Codex speech exactly once');
    else pass('opening Lab cancels active Codex speech');
    await context.close();
  }

  /* Small HUD text, table headers, and mission instructions need 4.5:1 in both themes. */
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: 'light', timezoneId: 'UTC' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.today.key = '2026-12-08';
    // This date draws ear4, flawless1, and boss1. Complete only ear4.
    Object.assign(save.game.today, { ear: 4, flawless: 0, boss: 0 });
    save.game.streak = { count: 3, best: 3, last: '2026-12-07', freezes: 1 };
    save.reviews.new = { right: 1, wrong: 0 };
    save.reviews['1-3'] = { right: 15, wrong: 4 };
    save.reviews['4-9'] = { right: 16, wrong: 4 };
    save.scores.rules = { right: 1, total: 1, best: 1 };
    for (const id of ['mex:carro', 'mex:celular']) {
      save.items[id] = { right: 0, wrong: 1, streak: 0, interval: 0, due: 0, last: 0, ease: 2.18, lapses: 1 };
    }
    await context.addInitScript((value) => localStorage.setItem('mx-pwa:mx:progress', value), JSON.stringify(save));
    const tab = await context.newPage();
    await tab.clock.setFixedTime(Date.parse('2026-12-08T12:00:00Z'));
    await tab.goto(base + '/index.html');
    const hudChips = [
      ['due count', tab.locator('.hud-chip.due'), '2 due', '2 items due'],
      ['at-risk streak count', tab.locator('.hud-chip.streak[data-risk="true"]'), '🔥 3', '3 day streak'],
    ];
    await tab.setViewportSize({ width: 280, height: 600 });
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      for (const [label, chip, count, accessibleLabel] of hudChips) {
        await chip.waitFor();
        const ratio = contrast(...await chip.evaluate(onSolidBackground));
        const result = `the top bar ${label} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (await chip.textContent() !== count || await chip.getAttribute('aria-label') !== accessibleLabel) fail(`the ${scheme} ${label} is wrong`);
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
    }
    await assertPageFixed(tab, 'Ruta with both HUD counts at 280×600');
    await tab.click('.map-cell:has(.node-label:text-is("La Calle")) .node');
    const regionDue = tab.locator('.region-screen .meter-legend .due-flag');
    if (await regionDue.textContent() !== '2 due') fail('the region mastery legend shows the wrong due count');
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      for (const [part, element] of [['number', regionDue.locator('b')], ['label', regionDue]]) {
        const ratio = contrast(...await element.evaluate(onSolidBackground));
        const result = `the region due ${part} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
    }
    await assertPageFixed(tab, 'La Calle region mastery legend at 280×600');
    const answers = await tab.evaluate(() => Object.fromEntries(window.MX.mexicanismos.map((row) => [row.en, row.mx])));
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      await tab.getByRole('button', { name: /^Reconocimiento/ }).click();
      const mission = tab.locator('.mission');
      const chip = mission.locator('.stat-chip[data-hot]');
      for (const count of [1, 2, 3]) {
        const prompt = await mission.locator('.prompt').textContent();
        if (!answers[prompt]) throw new Error(`missing La Calle answer for ${prompt}`);
        const input = mission.getByRole('textbox', { name: 'Your answer' });
        await input.fill(answers[prompt]);
        await input.press('Enter');
        if (count >= 2) {
          const hot = count === 3;
          if (await chip.textContent() !== `${count} in a row${hot ? ' ×2' : ''}` ||
              await chip.getAttribute('data-hot') !== String(hot) ||
              await mission.locator('.stat-chip.quiet').textContent() !== `${count} right`) {
            fail(`the ${scheme} mission shows the wrong combo or score at ${count} correct answers`);
          }
          await chip.evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));
          const ratio = contrast(...await chip.evaluate(onSolidBackground));
          const result = `the mission combo at ${count} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
          if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
          else pass(result);
        }
        if (count < 3) await mission.getByRole('button', { name: 'Next', exact: true }).click();
      }
      await assertPageFixed(tab, `La Calle with a hot combo in ${scheme} at 280×600`);
      await mission.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    }
    // Finish a real Recon from Level 1 to test the result status.
    const recon = tab.locator('.stage-btn[data-mode="plain"]');
    const size = Number(await recon.locator('.stage-size').textContent());
    await recon.click();
    const reconMission = tab.locator('.mission.mode-plain');
    for (let i = 0; i < size; i++) {
      const prompt = await reconMission.locator('.prompt').textContent();
      if (!answers[prompt]) throw new Error(`missing La Calle answer for ${prompt}`);
      const input = reconMission.getByRole('textbox', { name: 'Your answer' });
      await input.fill(answers[prompt]);
      await input.press('Enter');
      if (!await reconMission.locator('.verdict-good').count()) fail('the level-up fixture did not grade a correct answer');
      await reconMission.getByRole('button', { name: i + 1 < size ? 'Next' : 'See results', exact: true }).click();
    }
    const levelUp = tab.locator('.result-screen').getByRole('status').filter({ hasText: /^Level 2 — Turista$/ });
    if (await levelUp.count() !== 1) fail('a full correct Recon does not announce Level 2 and its title');
    else {
      for (const scheme of ['light', 'dark']) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
        for (const [part, element] of [['level', levelUp], ['title', levelUp.locator('b')]]) {
          const ratio = contrast(...await element.evaluate(onSolidBackground));
          const result = `the level-up ${part} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
          if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
          else pass(result);
        }
      }
      await assertCardFits(tab, 'Recon results with a level-up at 280×600');
    }
    // Restore the fixed progress snapshot before checking Today.
    await tab.reload();
    await tab.getByRole('button', { name: 'Hoy — Today', exact: true }).click();
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      for (const [done, label, count] of [['true', '4/4', 1], ['false', '0/1', 2]]) {
        const numbers = tab.locator(`.quest[data-done="${done}"] .quest-n`);
        const counts = await numbers.allTextContents();
        if (counts.length !== count || counts.some((text) => text !== label)) {
          fail(`Today shows the wrong quest counts for data-done=${done}`);
          continue;
        }
        const colors = await Promise.all((await numbers.all()).map((number) => number.evaluate(onSolidBackground)));
        const ratio = Math.min(...colors.map(([color, background]) => contrast(color, background)));
        const result = `Today quest progress ${label} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
    }
    const rankNames = tab.locator('.ranks .rank-key');
    const originalRanks = ['burnished', 'mature', 'solid', 'learning', 'shaky', 'unmet'];
    if (JSON.stringify(await rankNames.allTextContents()) !== JSON.stringify(originalRanks)) fail('Today shows the wrong mastery rank names or order');
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      for (const rank of await rankNames.all()) {
        await rank.scrollIntoViewIfNeeded();
        const ratio = contrast(...await rank.evaluate(onSolidBackground));
        const result = `Today mastery rank ${await rank.textContent()} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
    }
    await assertPageFixed(tab, 'Today with quest counts and mastery rank names at 280×600');
    await tab.click('.dock-btn[aria-label^="Ruta"]');
    await tab.click('.map-cell:has(.node-label:text-is("Los Cimientos")) .node');
    const enabledSizes = tab.locator('.stage-btn:not(:disabled) .stage-size');
    const lockedSizes = tab.locator('.stage-btn:disabled .stage-size');
    if ((await enabledSizes.allTextContents()).join(',') !== '6,8,14' || (await lockedSizes.allTextContents()).join(',') !== '10') {
      fail('Los Cimientos does not show the original enabled and locked mission counts');
    }
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      for (const size of await enabledSizes.all()) {
        await size.scrollIntoViewIfNeeded();
        const ratio = contrast(...await size.evaluate(onSolidBackground));
        const result = `Los Cimientos ${await size.textContent()}-card mission count has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
    }
    await assertPageFixed(tab, 'Los Cimientos mission counts at 280×600');
    await tab.setViewportSize({ width: 390, height: 844 });
    await tab.click('.codex-link');
    await tab.getByRole('button', { name: 'Suffix map', exact: true }).click();
    for (const [screen, selector, requiredHeader] of [
      ['Codex', '.codex', 'English'], ['Lab', '.lab-screen', 'Scheduled interval'],
    ]) {
      if (screen === 'Lab') await tab.click('.dock-btn[aria-label^="Lab"]');
      const headers = tab.locator(selector).getByRole('columnheader');
      await tab.locator(selector).getByRole('columnheader', { name: requiredHeader, exact: true }).waitFor();
      for (const scheme of ['light', 'dark']) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
        const colors = await headers.evaluateAll((els) => els.map((el) => {
          const { color, backgroundColor } = getComputedStyle(el);
          return [color, backgroundColor];
        }));
        const worst = Math.min(...colors.map(([color, background]) => contrast(color, background)));
        const result = `${screen} table headers have ${worst.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (!colors.length || worst < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
        if (screen === 'Lab') {
          for (const [band, total, label] of [['1–3 days', '19', '79% · too few'], ['4–9 days', '20', '80%']]) {
            const row = tab.getByRole('row').filter({ has: tab.getByRole('cell', { name: band, exact: true }) });
            const cells = row.getByRole('cell');
            if (await cells.nth(1).textContent() !== total || await cells.nth(2).textContent() !== label) {
              fail(`Lab does not show the expected count and Held label for ${band}`);
            }
            const ratio = contrast(...await cells.nth(2).evaluate(onSolidBackground));
            const result = `Lab ${label} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
            if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
            else pass(result);
          }
        }
      }
    }
    await tab.click('.dock-btn[aria-label^="Ruta"]');
    await tab.click('.map-cell:has(.node-label:text-is("El Oído")) .node');
    await tab.locator('.codex-link').click();
    await tab.getByRole('button', { name: 'The letter x', exact: true }).click();
    const sounds = tab.locator('.codex-body .pill-acc');
    if ((await sounds.allTextContents()).join(', ') !== 'h, ks, s, sh') fail('The letter x has the wrong sound labels');
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      for (const sound of await sounds.all()) {
        const ratio = contrast(...await sound.evaluate(onSolidBackground));
        const result = `The letter x label ${await sound.textContent()} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
        if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
        else pass(result);
      }
    }
    await tab.click('.dock-btn[aria-label^="Ruta"]');
    await tab.click('.map-cell:has(.node-label:text-is("La Fragua")) .node');
    await tab.click('.stage-btn[data-mode="plain"]');
    const instruction = tab.locator('.mission .prompt-sub').filter({ hasText: /^Type the Spanish word$/ });
    await instruction.waitFor();
    for (const scheme of ['light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
      const [color, background] = await instruction.evaluate(onSolidBackground);
      const ratio = contrast(color, background);
      const result = `mission instructions have ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
      if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
      else pass(result);
    }
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    await tab.getByRole('button', { name: 'Back to the map', exact: true }).click();
    await tab.click('.map-cell:has(.node-label:text-is("La Calle")) .node');
    await tab.click('.stage-btn[data-mode="plain"]');
    await tab.addStyleTag({ content: '.opt, .ambush-opt, .answer-input { transition: none !important; }' });
    const checkAnswerContrast = async (control, label, scheme) => {
      if (await control.count() !== 1 || !await control.isDisabled()) {
        fail(`${label} is missing or enabled after an answer`);
        return;
      }
      const colors = await control.evaluate((el) => {
        const style = getComputedStyle(el);
        return [style.webkitTextFillColor || style.color, style.backgroundColor];
      });
      const ratio = contrast(...colors);
      const result = `${label} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
      if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
      else pass(result);
    };
    const words = await tab.evaluate(() => Object.fromEntries(window.MX.mexicanismos.map((row) => [row.en, row.mx])));
    for (const isCorrect of [true, false]) {
      const prompt = await tab.locator('.mission .prompt').textContent();
      const answer = words[prompt];
      if (!answer) throw new Error(`missing La Calle answer for ${prompt}`);
      await tab.getByRole('textbox', { name: 'Your answer', exact: true }).fill(isCorrect ? answer : 'zzzz');
      await tab.getByRole('button', { name: 'Check', exact: true }).click();
      const state = isCorrect ? 'right' : 'wrong';
      const submitted = tab.locator(`.answer-input[data-s="${state}"]`);
      const message = tab.locator('.verdict-text');
      const expected = isCorrect ? 'Correct' : `The answer is ${answer}`;
      if (await message.textContent() !== expected) fail(`mission feedback does not say “${expected}”`);
      for (const scheme of ['light', 'dark']) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
        await checkAnswerContrast(submitted, `${state} submitted text`, scheme);
        const segments = isCorrect ? [message] : [message, message.locator('.mono')];
        for (const [i, segment] of segments.entries()) {
          const ratio = contrast(...await segment.evaluate(onSolidBackground));
          const result = `${expected}${i ? ' (answer text)' : ''} has ${ratio.toFixed(2)}:1 contrast in ${scheme} mode`;
          if (ratio < 4.5) fail(`${result}; need at least 4.5:1`);
          else pass(result);
        }
      }
      if (isCorrect) await tab.getByRole('button', { name: 'Next', exact: true }).click();
    }
    await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    await tab.getByRole('button', { name: 'Back to the map', exact: true }).click();
    await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    for (const [mode, selector] of [['plain', '.opt'], ['ambush', '.ambush-opt']]) {
      await tab.click(`.stage-btn[data-mode="${mode}"]`);
      const noun = await tab.locator('.mission .prompt').textContent();
      const article = await tab.evaluate((word) => window.MX.genderNouns.find(([noun]) => noun === word)?.[1], noun);
      if (!article) throw new Error(`missing gender article for ${noun}`);
      await tab.locator(selector).filter({ hasText: article === 'el' ? /la$/ : /el$/ }).click();
      for (const scheme of ['light', 'dark']) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.locator(`.app[data-theme="${scheme}"]`).waitFor();
        for (const state of ['right', 'wrong']) {
          await checkAnswerContrast(tab.locator(`${selector}[data-s="${state}"]`), `${mode} ${state} choice`, scheme);
        }
      }
      await tab.getByRole('button', { name: 'Leave this mission', exact: true }).click();
    }
    await context.close();
  }

  /* System and explicit theme choices remain distinct across media changes and reload. */
  {
    const context = await browser.newContext({ colorScheme: 'light', viewport: { width: 280, height: 600 } });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    await tab.waitForSelector('.map-screen');
    const theme = tab.locator('.app');
    if (await theme.getAttribute('data-theme') !== 'light') fail('the app did not start with the light system theme');
    for (const scheme of ['dark', 'light', 'dark']) {
      await tab.emulateMedia({ colorScheme: scheme });
      await tab.waitForSelector(`.app[data-theme="${scheme}"]`, { timeout: 5000 });
    }
    if (await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:theme') !== null)) fail('following the system wrote a manual theme');
    else pass('the app follows system theme changes without saving an override');

    const openLab = () => tab.click('.dock-btn[aria-label^="Lab"]');
    const choice = tab.getByRole('combobox', { name: 'Theme', exact: true });
    await openLab();
    if (!await choice.count()) fail('Lab has no theme choice that can restore System');
    else {
      if (await choice.inputValue() !== 'system' || (await choice.getByRole('option').allTextContents()).join('|') !== 'System|Light|Dark') {
        fail('the theme picker does not expose the current System choice and both manual choices');
      }
      const savedProgress = await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress'));
      await choice.selectOption('light');
      await tab.waitForFunction(() => localStorage.getItem('mx-pwa:mx:theme') === 'light');
      await tab.evaluate(() => {
        window.themeMediaChanges = 0;
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => window.themeMediaChanges++);
      });
      for (const [scheme, count] of [['light', 1], ['dark', 2]]) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.waitForFunction((expected) => window.themeMediaChanges === expected, count);
        await tab.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        if (await theme.getAttribute('data-theme') !== 'light') fail('a system theme change overrode the manual theme');
      }
      await tab.reload();
      await tab.waitForSelector('.map-screen');
      if (await theme.getAttribute('data-theme') !== 'light') fail('the saved light theme did not survive reload with a dark system theme');
      else pass('a manual theme overrides system changes and survives reload');

      await openLab();
      await choice.selectOption('dark');
      await tab.waitForFunction(() => localStorage.getItem('mx-pwa:mx:theme') === 'dark');
      await tab.emulateMedia({ colorScheme: 'light' });
      await tab.waitForFunction(() => !matchMedia('(prefers-color-scheme: dark)').matches);
      if (await theme.getAttribute('data-theme') !== 'dark') fail('the explicit Dark choice did not override the system');
      await tab.evaluate(() => localStorage.setItem('mx-pwa:mx-shortcuts:theme', 'dark'));
      await choice.press('Home');
      await tab.waitForFunction(() => localStorage.getItem('mx-pwa:mx:theme') === 'system');
      await tab.waitForSelector('.app[data-theme="light"]');
      if (await choice.inputValue() !== 'system' || !await choice.evaluate((el) => el === document.activeElement)) {
        fail('keyboard selection did not restore System and keep focus in the theme picker');
      }
      for (const scheme of ['dark', 'light']) {
        await tab.emulateMedia({ colorScheme: scheme });
        await tab.waitForSelector(`.app[data-theme="${scheme}"]`);
        if (await choice.inputValue() !== 'system') fail('a media change changed the selected theme preference');
      }
      await choice.scrollIntoViewIfNeeded();
      const choicesFit = await choice.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const frame = el.closest('.scroll-box').getBoundingClientRect();
        return rect.left >= frame.left - 1 && rect.right <= frame.right + 1 &&
          rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1;
      });
      if (!choicesFit) fail('the theme picker does not fit at 280×600');
      await assertPageFixed(tab, 'the Lab theme picker at 280×600');
      if (await tab.evaluate(() => localStorage.getItem('mx-pwa:mx:progress')) !== savedProgress ||
          await tab.evaluate(() => localStorage.getItem('mx-pwa:mx-shortcuts:theme')) !== 'dark') {
        fail('changing theme modified progress or the legacy theme key');
      }
      await tab.reload();
      await tab.waitForSelector('.map-screen');
      if (await theme.getAttribute('data-theme') !== 'light') fail('the legacy manual theme displaced System on reload');
      await tab.emulateMedia({ colorScheme: 'dark' });
      await tab.waitForSelector('.app[data-theme="dark"]');
      await openLab();
      if (await choice.inputValue() !== 'system') fail('restored System did not survive reload');
      else pass('System follows media again and survives reload without reviving the legacy choice');
    }

    await tab.evaluate(() => {
      localStorage.setItem('mx-pwa:mx:theme', 'invalid');
      localStorage.setItem('mx-pwa:mx-shortcuts:theme', 'light');
    });
    await tab.reload();
    await tab.waitForSelector('.map-screen');
    if (await theme.getAttribute('data-theme') !== 'light') fail('an invalid current theme hid the legacy manual choice');
    else pass('a valid legacy manual theme survives an invalid current value');
    await context.close();
  }

  /* A system preference change applies to the screen that is already open. */
  for (const savedMotion of ['full', 'reduced']) {
    const context = await browser.newContext({ reducedMotion: 'no-preference' });
    await noWebfont(context);
    const save = JSON.parse(UNLOCKED);
    save.game.settings.motion = savedMotion;
    await context.addInitScript((value) => {
      const key = 'mx-pwa:mx:progress';
      localStorage.setItem(key, value);
      window.progressWrites = 0;
      const setItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, data) {
        if (name === key) window.progressWrites++;
        return setItem.call(this, name, data);
      };
    }, JSON.stringify(save));
    const tab = await context.newPage();
    await tab.goto(base + '/index.html');
    const map = tab.locator('.map-screen');
    await map.waitFor();
    await map.evaluate((el) => { window.openMotionScreen = el; });
    if (await tab.locator('.app').getAttribute('data-motion') !== savedMotion) fail(`motion does not start from the saved ${savedMotion} setting`);
    for (const [system, expected] of [['reduce', 'reduced'], ['no-preference', savedMotion]]) {
      await tab.emulateMedia({ reducedMotion: system });
      try {
        await tab.waitForFunction(({ system, expected }) =>
          matchMedia('(prefers-reduced-motion: reduce)').matches === (system === 'reduce') &&
          document.querySelector('.app').dataset.motion === expected, { system, expected }, { timeout: 2500 });
      } catch (error) {
        if (error.name !== 'TimeoutError') throw error;
        fail(`an open screen does not use ${expected} motion with system ${system} and saved ${savedMotion}`);
      }
    }
    if (!await map.evaluate((el) => window.openMotionScreen === el) || await tab.evaluate(() => window.progressWrites) !== 0) {
      fail('changing system motion replaces the screen or writes the saved preference');
    } else pass(`system motion changes leave the open map and saved ${savedMotion} preference intact`);
    await context.close();
  }

  /* The motion control reports the saved preference, while the system's
     reduced-motion setting still wins. */
  {
    const context = await browser.newContext({ reducedMotion: 'reduce' });
    await noWebfont(context);
    await context.addInitScript((save) => localStorage.setItem('mx-pwa:mx:progress', save), UNLOCKED);
    const tab = await context.newPage();
    await tab.goto(base + '/index.html', { waitUntil: 'load' });
    await tab.waitForSelector('.map-screen');
    await tab.click('.dock-btn[aria-label^="Lab"]');
    const motion = tab.getByRole('button', { name: 'Motion' });
    const description = await motion.getAttribute('aria-describedby');
    const help = description ? await tab.locator(`#${description}`).textContent() : '';
    if (await tab.getByRole('button', { name: 'Motion', pressed: true }).count() !== 1 || await tab.locator('.app').getAttribute('data-motion') !== 'reduced' || !/reduced.motion.*priority/i.test(help || '')) fail('the system reduced-motion override is not represented');
    else pass('the system reduced-motion override takes priority over the saved setting');
    await motion.click();
    await motion.click();
    if (await tab.locator('.app').getAttribute('data-motion') !== 'reduced') fail('the Motion toggle defeated the system override');
    await context.close();
  }

  /* Phones keep :hover on whatever you last tapped — iOS especially — so a
     hover style there is not a hover, it is a mark left on the card. Chromium
     will not do that on its own, but CDP can force the pseudo-state, which asks
     the question directly: on a device with no real pointer, can an unanswered
     option be made to look chosen? Nothing here may change. */
  {
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true, isMobile: true,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    });
    await noWebfont(phone);
    await phone.addInitScript((save) => {
      try { localStorage.setItem("mx-pwa:mx:progress", save); } catch { /* private window */ }
    }, UNLOCKED);
    const tab = await phone.newPage();
    await tab.goto(base + "/index.html", { waitUntil: "load" });
    await tab.waitForSelector(".map-screen .node", { timeout: 15000 });
    await tab.click('.map-cell:has(.node-label:text-is("El o La")) .node');
    await tab.waitForSelector(".region-screen", { timeout: 5000 });
    await tab.click(".stage-btn:not([disabled])");
    await tab.waitForSelector(".opt", { timeout: 5000 });

    const coarse = await tab.evaluate(() => matchMedia("(hover: none) and (pointer: coarse)").matches);
    if (!coarse) fail("the emulated phone does not report a coarse pointer, so this check proves nothing");

    await assertCardFits(tab, "a card on a phone");

    const styleOfFirstOption = async () => {
      await tab.waitForTimeout(300); // the .16s transition has to finish, or this reads mid-fade
      return tab.$eval(".opt", (e) => {
        const cs = getComputedStyle(e);
        return { fill: cs.backgroundColor, border: cs.borderColor };
      });
    };

    const cdp = await phone.newCDPSession(tab);
    await cdp.send("DOM.enable");
    await cdp.send("CSS.enable");
    const { root } = await cdp.send("DOM.getDocument");
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".opt" });

    const resting = await styleOfFirstOption();
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    const stuck = await styleOfFirstOption();

    if (stuck.fill !== resting.fill) fail(`on a touch device a stuck :hover fills an unanswered option (${stuck.fill} against ${resting.fill})`);
    else if (stuck.border !== resting.border) fail(`on a touch device a stuck :hover outlines an unanswered option (${stuck.border} against ${resting.border})`);
    else pass("a stuck :hover on a phone leaves an unanswered option unmarked");

    await phone.close();
  }

  for (const e of errors) fail(e);

  await browser.close();
  server.close();

  if (failures) { console.error(`\n${failures} problem${failures === 1 ? "" : "s"} found`); process.exit(1); }
  console.log("\nsmoke OK");
})();
