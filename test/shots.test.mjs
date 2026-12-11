import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHOTS_META, shotsMeta, sameScreens, slug, markdownTable, NO_CHANGE_MARKER, NO_CHANGE_SENTENCE, screensToShow, parseArgs, darkToggle, cookiesFor, differs, orderFiles, sideBySideHtml, framesFor, FRAMES_SENTENCE } from '../agent/scripts/shots.mjs';

test('slug names routes', () => {
  assert.equal(slug('/'), 'accueil');
  assert.equal(slug('/habits/new/'), 'habits-new');
});

test('markdown table has one side-by-side image per screen', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['accueil--desktop.png'] });
  assert.match(md, /blob\/claude\/factory-assets\/pr-1\/t\/compare\/accueil--desktop\.png\?raw=true/);
  assert.match(md, /\| accueil · desktop \|/);
  assert.match(md, /\| Écran \| Avant \(gauche\) · Après \(droite\) \|/);
});

test('dark rows are named "sombre" and follow the light rows', () => {
  const md = markdownTable({
    repo: 'o/r', dir: 'd',
    files: ['accueil--desktop--sombre.png', 'accueil--desktop.png', 'accueil--mobile.png', 'accueil--mobile--sombre.png'],
  });
  const labels = md.split('\n').slice(3).map((l) => l.split('|')[1].trim());
  assert.deepEqual(labels, ['accueil · desktop', 'accueil · mobile', 'accueil · desktop · sombre', 'accueil · mobile · sombre']);
  assert.deepEqual(orderFiles(['b--mobile--sombre.png', 'a--mobile.png']), ['a--mobile.png', 'b--mobile--sombre.png']);
});

test('side-by-side image shows before left and after right', () => {
  const html = sideBySideHtml({ beforeUri: 'data:b', afterUri: 'data:a' });
  assert.ok(html.indexOf('data:b') < html.indexOf('data:a'));
  assert.doesNotMatch(html, /nouvel écran/);
});

test('side-by-side image marks a new screen instead of the before', () => {
  const html = sideBySideHtml({ beforeUri: null, afterUri: 'data:a' });
  assert.match(html, /nouvel écran/);
  assert.ok(html.indexOf('nouvel écran') < html.indexOf('data:a'));
});

test('parseArgs reads flags', () => {
  assert.deepEqual(parseArgs(['capture', '--out', 'x', '--flag']), { _: ['capture'], out: 'x', flag: true });
});

test('darkToggle reads how the app switches to dark', () => {
  assert.equal(darkToggle({}), null);
  assert.equal(darkToggle({ 'dark-class': true }), null);
  assert.deepEqual(darkToggle({ 'dark-class': 'dark' }), { kind: 'class', value: 'dark' });
  assert.deepEqual(darkToggle({ 'dark-attr': 'data-theme=night' }), { kind: 'attr', name: 'data-theme', value: 'night' });
  assert.deepEqual(darkToggle({ 'dark-attr': 'data-theme' }), { kind: 'attr', name: 'data-theme', value: 'dark' });
});

test('differs detects a page that looks the same in dark', () => {
  assert.equal(differs(Buffer.from('abc'), Buffer.from('abc')), false);
  assert.equal(differs(Buffer.from('abc'), Buffer.from('abd')), true);
});

test('cookiesFor turns --cookie into session cookies for the app being captured', () => {
  assert.deepEqual(cookiesFor('session=a=b, theme=dark', 'http://localhost:3000/x'), [
    { name: 'session', value: 'a=b', url: 'http://localhost:3000' },
    { name: 'theme', value: 'dark', url: 'http://localhost:3000' },
  ]);
  assert.deepEqual(cookiesFor(undefined, 'http://localhost:3000'), []);
  assert.deepEqual(cookiesFor(true, 'http://localhost:3000'), []);
});

test('screens identical before and after are listed, not shown, and the table still names the assets branch', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  for (const [f, b, a] of [['accueil--mobile.png', 'x', 'x'], ['reglages--mobile.png', 'x', 'y'], ['nouveau--mobile.png', null, 'z']]) {
    if (b) writeFileSync(join(before, f), b);
    writeFileSync(join(after, f), a);
  }
  const all = ['accueil--mobile.png', 'nouveau--mobile.png', 'reglages--mobile.png'];
  const same = sameScreens(before, after, all);
  assert.deepEqual(same, ['accueil--mobile.png']);
  assert.deepEqual(sameScreens(null, after, all), []);
  const md = markdownTable({ repo: 'o/r', dir: 'd', files: all.filter((f) => !same.includes(f)), unchanged: same });
  assert.match(md, /claude\/factory-assets/);
  assert.match(md, /identiques avant et après, non montrés : accueil · mobile/);
  assert.doesNotMatch(md, /\| accueil · mobile \|/);
  assert.match(markdownTable({ repo: 'o/r', dir: 'd', files: [], unchanged: same }), /aucun n'a changé d'apparence/);
});

test('the script runs from a folder whose path has a space', async () => {
  const { mkdtempSync, copyFileSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { spawnSync } = await import('node:child_process');
  const dir = join(mkdtempSync(join(tmpdir(), 'shots-')), 'a b');
  mkdirSync(dir);
  copyFileSync(new URL('../agent/scripts/shots.mjs', import.meta.url), join(dir, 'shots.mjs'));
  const run = spawnSync(process.execPath, [join(dir, 'shots.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /usage/);
});

test('the cloud session Chromium is used when it is there', async () => {
  const { launchOptions } = await import('../agent/scripts/shots.mjs');
  assert.deepEqual(launchOptions({ CHROMIUM_PATH: '/x/chrome' }, () => false), { executablePath: '/x/chrome' });
  assert.deepEqual(launchOptions({}, (p) => p === '/opt/pw-browsers/chromium'), { executablePath: '/opt/pw-browsers/chromium' });
  assert.deepEqual(launchOptions({}, () => false), {});
});

// A page that changes on every load if nothing is frozen: the time, a running animation, a focused field.
async function serveMovingPage(extra = '') {
  const { createServer } = await import('node:http');
  const html = `<!doctype html><meta charset="utf-8"><style>
@keyframes spin{to{transform:rotate(360deg)}} .s{width:60px;height:60px;background:#c33;animation:spin 1.3s linear infinite}
.f{width:60px;height:20px;background:#36c;animation:grow 2s ease-out forwards} @keyframes grow{from{width:0}to{width:200px}}
</style><p id="t"></p><div class="s"></div><div class="f"></div><input autofocus value="abc">${extra}
<script>document.getElementById('t').textContent = new Date().toISOString() + ' ' + Date.now();</script>`;
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('a screen that did not change gives the very same picture, even with an animation and the time on it', async () => {
  const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { capture } = await import('../agent/scripts/shots.mjs');
  const { server, url } = await serveMovingPage();
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  try {
    await capture({ baseUrl: url, routes: ['/'], out: before, toggle: null });
    await new Promise((ok) => setTimeout(ok, 700));
    await capture({ baseUrl: url, routes: ['/'], out: after, toggle: null });
    const files = readdirSync(after).sort();
    assert.deepEqual(sameScreens(before, after, files), files);
  } finally {
    server.close();
    for (const d of [before, after]) rmSync(d, { recursive: true, force: true });
  }
});

test('a real small change is still shown', async () => {
  const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { capture } = await import('../agent/scripts/shots.mjs');
  const a = await serveMovingPage();
  const b = await serveMovingPage('<p>,</p>');
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  try {
    await capture({ baseUrl: a.url, routes: ['/'], out: before, toggle: null });
    await capture({ baseUrl: b.url, routes: ['/'], out: after, toggle: null });
    const files = readdirSync(after).sort();
    assert.deepEqual(sameScreens(before, after, files), []);
  } finally {
    a.server.close(); b.server.close();
    for (const d of [before, after]) rmSync(d, { recursive: true, force: true });
  }
});

test('each shot hides the text caret and stops animations', async () => {
  const { FROZEN_SHOT } = await import('../agent/scripts/shots.mjs');
  assert.equal(FROZEN_SHOT.caret, 'hide');
  assert.equal(FROZEN_SHOT.animations, 'disabled');
});

test('when no screen changed, the output carries the no-change mark and only an information sentence, no question', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'd', files: [], unchanged: ['accueil--mobile.png'] });
  assert.ok(md.includes(NO_CHANGE_MARKER));
  assert.ok(md.includes(NO_CHANGE_SENTENCE));
  assert.doesNotMatch(md, /Répondez|\?/);
  assert.match(md, /claude\/factory-assets/);
});

test('when a screen changed, the output has no no-change mark', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'd', files: ['accueil--mobile.png'] });
  assert.ok(!md.includes(NO_CHANGE_MARKER));
});

test('no capture at all is an error, never reported as « no screen changed »', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const empty = mkdtempSync(join(tmpdir(), 'a-'));
  assert.throws(() => screensToShow(null, empty), /Aucune capture/);
});

test('identical captures before and after end in the no-change output, with nothing to show', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  for (const f of ['accueil--mobile.png', 'accueil--desktop.png']) { writeFileSync(join(before, f), 'x'); writeFileSync(join(after, f), 'x'); }
  const { files, unchanged } = screensToShow(before, after);
  assert.deepEqual(files, []);
  assert.deepEqual(unchanged, ['accueil--desktop.png', 'accueil--mobile.png']);
  assert.ok(markdownTable({ repo: 'o/r', dir: 'd', files, unchanged }).includes(NO_CHANGE_MARKER));
});

test('publish leaves the list of identical screens next to the images, for the factory that posts the table (#378)', () => {
  assert.equal(SHOTS_META, 'shots.json');
  assert.deepEqual(JSON.parse(shotsMeta({ files: ['a--desktop.png'], unchanged: ['b--mobile.png'] })), { files: ['a--desktop.png'], unchanged: ['b--mobile.png'] });
});

// Issue #375: a comment's screenshots table, retyped by hand, showed broken links instead of the dark images.
const BROKEN_373 = [
  '<!-- shots: claude/factory-assets -->',
  '| Écran | Avant (gauche) · Après (droite) |',
  '| --- | --- |',
  '| s · desktop | ![avant · après](https://github.com/o/r/blob/claude/factory-assets/pr-1/t/compare/s--desktop.png?raw=true) |',
  '| s · desktop · sombre | [avant · après](` https://github.com/o/r/blob/claude/factory-assets/pr-1/t/compare/s--desktop--sombre.png?raw=true `) |',
  '| s · mobile · sombre | [avant · après](`` https://github.com/o/r/blob/claude/factory-assets/pr-1/t/compare/s--mobile--sombre.png?raw=true ``) |',
].join('\n');

test('brokenShotRows finds every table row that is not a displayed image', async () => {
  const { brokenShotRows } = await import('../agent/scripts/shots.mjs');
  const rows = brokenShotRows(BROKEN_373);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.includes('sombre')));
});

test('brokenShotRows accepts the tool output as is, whatever is written around it', async () => {
  const { brokenShotRows } = await import('../agent/scripts/shots.mjs');
  const md = markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['a--desktop.png', 'a--desktop--sombre.png'], unchanged: ['b--mobile.png'] });
  assert.deepEqual(brokenShotRows(`<!-- factory-agent -->\nIntro.\n\n${md}\n\nRépondez « ok ».`), []);
  assert.deepEqual(brokenShotRows(markdownTable({ repo: 'o/r', dir: 'd', files: [] })), []);
  assert.deepEqual(brokenShotRows('| a | b |\n| --- | --- |\n| x | y |'), []); // no shots mark: not a screenshots message
});

test('brokenShotRows refuses a table with no image row, or a row with a missing image', async () => {
  const { brokenShotRows } = await import('../agent/scripts/shots.mjs');
  const md = '<!-- shots: claude/factory-assets -->\n| Écran | Avant (gauche) · Après (droite) |\n| --- | --- |\n| a · desktop | ![avant · après]() |';
  assert.equal(brokenShotRows(md).length, 1);
});

const SIZES = { red: 8, white: 2, text: 46 };

test('red frames are drawn over each side, outline only', () => {
  const html = sideBySideHtml({
    beforeUri: 'data:b', afterUri: 'data:a',
    frames: { before: [{ x: 10, y: 20, w: 100, h: 50 }], after: [{ x: 10, y: 60, w: 100, h: 50 }, { x: 0, y: 200, w: 40, h: 40 }], whole: false, sizes: SIZES },
  });
  assert.equal(html.match(/class="f"/g).length, 3);
  const at = html.indexOf('left:12px;top:22px;width:96px;height:46px;border-width:8px;outline-width:2px');
  assert.ok(at > 0 && at < html.indexOf('data:a'));
  assert.match(html, /#f00/);
  assert.match(html, /#fff/);
  assert.doesNotMatch(html.match(/\.f\{[^}]*\}/)[0], /background/);
  assert.doesNotMatch(html, /tout l'écran a changé/);
});

test('when the whole screen changed, a mention replaces the frames', () => {
  const html = sideBySideHtml({ beforeUri: 'data:b', afterUri: 'data:a', frames: { before: [], after: [], whole: true, sizes: SIZES } });
  assert.doesNotMatch(html, /class="f"/);
  const at = html.lastIndexOf("tout l'écran a changé");
  assert.ok(at > html.indexOf('Après') && at < html.indexOf('data:a'));
  assert.match(html.slice(html.indexOf('Après'), at), /font-size:46px/);
});

test('without frames the image is as before: a new screen has none', () => {
  const html = sideBySideHtml({ beforeUri: null, afterUri: 'data:a' });
  assert.doesNotMatch(html, /class="f"/);
  assert.doesNotMatch(html, /tout l'écran a changé/);
});

test('publish records the images that carry frames', () => {
  assert.deepEqual(JSON.parse(shotsMeta({ files: ['a--desktop.png'], unchanged: [], framed: ['a--desktop.png'] })).framed, ['a--desktop.png']);
  assert.ok(!('framed' in JSON.parse(shotsMeta({ files: ['a--desktop.png'], unchanged: [] }))));
  assert.equal(FRAMES_SENTENCE, 'Les cadres rouges entourent ce qui a changé.');
});

test('the published image carries red frames, the captures stay untouched, a new screen has none', async () => {
  const { mkdtempSync, readdirSync, readFileSync, copyFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { capture, compose } = await import('../agent/scripts/shots.mjs');
  const { decodePng } = await import('../agent/scripts/shot-frames.mjs');
  const a = await serveMovingPage();
  const b = await serveMovingPage('<p>,</p>');
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  const out = mkdtempSync(join(tmpdir(), 'o-'));
  try {
    await capture({ baseUrl: a.url, routes: ['/'], out: before, toggle: null });
    await capture({ baseUrl: b.url, routes: ['/'], out: after, toggle: null });
    copyFileSync(join(after, 'accueil--desktop.png'), join(after, 'nouveau--desktop.png'));
    const bytes = (dir) => Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(join(dir, f))]));
    const kept = { before: bytes(before), after: bytes(after) };
    const { framed } = await compose({ before, after, out });
    assert.deepEqual(framed.sort(), readdirSync(after).filter((f) => f !== 'nouveau--desktop.png').sort());
    assert.deepEqual(bytes(before), kept.before);
    assert.deepEqual(bytes(after), kept.after);
    const hasRed = (file) => {
      const { data } = decodePng(readFileSync(join(out, file)));
      for (let i = 0; i < data.length; i += 4) if (data[i] === 255 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 255) return true;
      return false;
    };
    assert.ok(hasRed('accueil--desktop.png'));
    assert.ok(!hasRed('nouveau--desktop.png'));
  } finally {
    a.server.close(); b.server.close();
    for (const d of [before, after, out]) rmSync(d, { recursive: true, force: true });
  }
});

test('a capture that cannot be read is published without frames', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const lib = await import('../agent/scripts/shot-frames.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'x-'));
  try {
    writeFileSync(join(dir, 'b.png'), Buffer.from('x'));
    writeFileSync(join(dir, 'a.png'), Buffer.from('y'));
    const lines = [];
    assert.equal(framesFor(join(dir, 'b.png'), join(dir, 'a.png'), lib, (l) => lines.push(l)), null);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /cadres rouges non calculés/);
    assert.equal(framesFor(null, join(dir, 'a.png'), lib, (l) => lines.push(l)), null);
    assert.equal(lines.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A page whose rows of text are not a whole number of pixels high (17px/1.5), with soft shadows and an inline svg.
async function serveFractionalPage(extra = '', title = 'Bonjour') {
  const { createServer } = await import('node:http');
  const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
body{margin:0;font:17px/1.5 system-ui,sans-serif;color:#222;background:#fafafa}header{background:#234;color:#fff;padding:12px 24px;display:flex;justify-content:space-between}
main{max-width:900px;margin:0 auto;padding:24px}.card{border:1px solid #ddd;border-radius:8px;padding:16px;margin:16px 0;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.1)}
svg{display:block;margin:12px 0}</style><header><b>Tableau de bord</b><span>Compte</span></header><main><h1>${title}</h1>
<p>Un premier paragraphe de texte assez long pour passer à la ligne sur un téléphone, avec des mots.</p>${extra}
<div class="card"><h2>Carte une</h2><p>Du contenu dans la carte, sur plusieurs lignes peut-être. Lorem ipsum dolor sit amet consectetur.</p><button>Exporter</button></div>
<svg width="200" height="60"><circle cx="30" cy="30" r="25" fill="#c33"/><path d="M70 50 L120 10 L190 45" stroke="#36c" stroke-width="3" fill="none"/></svg>
<div class="card"><h2>Carte deux</h2><p>Autre contenu. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p><ul><li>un</li><li>deux</li><li>trois</li></ul></div>
<div class="card"><h2>Carte trois</h2><p>Encore. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip.</p></div></main>`;
  const server = createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(html); });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('content pushed down by a fraction of a pixel is not framed, the block that pushed it is', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createRequire } = await import('node:module');
  const { capture, VIEWPORTS, launchOptions } = await import('../agent/scripts/shots.mjs');
  const lib = await import('../agent/scripts/shot-frames.mjs');
  const a = await serveFractionalPage();
  const b = await serveFractionalPage('<p id="added" style="width:fit-content;height:25.5px;margin:13.3px 0">Un bloc ajouté de hauteur fractionnaire.</p>');
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  const browser = await createRequire(import.meta.url)('playwright').chromium.launch(launchOptions());
  try {
    await capture({ baseUrl: a.url, routes: ['/'], out: before, toggle: null });
    await capture({ baseUrl: b.url, routes: ['/'], out: after, toggle: null });
    for (const [name, viewport] of Object.entries(VIEWPORTS)) {
      const page = await browser.newPage({ viewport });
      await page.goto(b.url);
      const p = await page.locator('#added').boundingBox();
      await page.close();
      const f = `accueil--${name}.png`;
      const frames = framesFor(join(before, f), join(after, f), lib);
      const { min, red, white, pad } = frames.sizes;
      const reach = min / 2 + red + white + pad + 2;
      assert.deepEqual(frames.before, [], f);
      assert.equal(frames.after.length, 1, `${f}: ${JSON.stringify(frames.after)}`);
      const [box] = frames.after;
      assert.ok(box.y <= p.y && box.y + box.h >= p.y + p.height && box.x <= p.x && box.x + box.w >= p.x + p.width, `${f}: the added block is framed`);
      assert.ok(box.y + box.h <= p.y + p.height + reach && box.x + box.w <= p.x + p.width + reach, `${f}: only the added block is framed, ${JSON.stringify(box)} for ${JSON.stringify(p)}`);
    }
  } finally {
    await browser.close();
    a.server.close(); b.server.close();
    for (const d of [before, after]) rmSync(d, { recursive: true, force: true });
  }
});

// Captures two versions of the fractional page; for each viewport, gives the frames and the bounding boxes of the
// selectors in the after version.
async function captureBoth(beforeArgs, afterArgs, selectors) {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createRequire } = await import('node:module');
  const { capture, VIEWPORTS, launchOptions } = await import('../agent/scripts/shots.mjs');
  const lib = await import('../agent/scripts/shot-frames.mjs');
  const a = await serveFractionalPage(...beforeArgs);
  const b = await serveFractionalPage(...afterArgs);
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  const browser = await createRequire(import.meta.url)('playwright').chromium.launch(launchOptions());
  try {
    await capture({ baseUrl: a.url, routes: ['/'], out: before, toggle: null });
    await capture({ baseUrl: b.url, routes: ['/'], out: after, toggle: null });
    const out = [];
    for (const [name, viewport] of Object.entries(VIEWPORTS)) {
      const page = await browser.newPage({ viewport });
      await page.goto(b.url);
      const boxes = [];
      for (const s of selectors) boxes.push(await page.locator(s).boundingBox());
      await page.close();
      const f = `accueil--${name}.png`;
      out.push({ f, frames: framesFor(join(before, f), join(after, f), lib), boxes });
    }
    return out;
  } finally {
    await browser.close();
    a.server.close(); b.server.close();
    for (const d of [before, after]) rmSync(d, { recursive: true, force: true });
  }
}

const framedBy = (boxes, p) => boxes.some((f) => f.x <= p.x && f.y <= p.y && f.x + f.w >= p.x + p.width && f.y + f.h >= p.y + p.height);

test('a plain bar added is framed in a real capture, even when the title changed too', async () => {
  const bar = '<div id="bar" style="height:4px;background:#36c;margin:8px 0"></div>';
  for (const { f, frames, boxes: [title, added] } of await captureBoth([], [bar, 'Bonsoir'], ['h1', '#bar'])) {
    assert.ok(framedBy(frames.after, added), `${f}: the bar is framed, ${JSON.stringify(frames.after)} for ${JSON.stringify(added)}`);
    assert.ok(frames.after.some((b) => b.y < title.y + title.height && b.y + b.h > title.y), `${f}: the title is framed`);
  }
});

test('a taller margin is framed in a real capture, even when the title changed too', async () => {
  const spacer = '<div id="gap" style="height:30px"></div>';
  for (const { f, frames, boxes: [title, gap] } of await captureBoth([], [spacer, 'Bonsoir'], ['h1', '#gap'])) {
    assert.ok(frames.after.some((b) => b.y < title.y + title.height && b.y + b.h > title.y), `${f}: the title is framed`);
    assert.ok(frames.after.some((b) => b.y < gap.y + gap.height && b.y + b.h > gap.y && b.w >= gap.width), `${f}: the margin is framed, ${JSON.stringify(frames.after)} for ${JSON.stringify(gap)}`);
  }
});

test('when the frames code cannot be loaded, the images are published without frames and one line says so', async () => {
  const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { capture, compose } = await import('../agent/scripts/shots.mjs');
  const a = await serveMovingPage();
  const b = await serveMovingPage('<p>,</p>');
  const before = mkdtempSync(join(tmpdir(), 'b-'));
  const after = mkdtempSync(join(tmpdir(), 'a-'));
  const out = mkdtempSync(join(tmpdir(), 'o-'));
  try {
    await capture({ baseUrl: a.url, routes: ['/'], out: before, toggle: null });
    await capture({ baseUrl: b.url, routes: ['/'], out: after, toggle: null });
    const lines = [];
    const { framed } = await compose({ before, after, out, loadFrames: () => Promise.reject(new Error('boom')), log: (l) => lines.push(l) });
    assert.deepEqual(framed, []);
    assert.deepEqual(readdirSync(out).sort(), readdirSync(after).sort());
    assert.equal(lines.length, 1);
    assert.match(lines[0], /cadres rouges/);
    assert.match(lines[0], /boom/);
  } finally {
    a.server.close(); b.server.close();
    for (const d of [before, after, out]) rmSync(d, { recursive: true, force: true });
  }
});

test('the second size is the desktop, or the tablet when asked; never a third, never an unknown one (issue #679)', async () => {
  const { viewportsFor, VIEWPORTS, TABLET_VIEWPORT } = await import('../agent/scripts/shots.mjs');
  assert.deepEqual(viewportsFor(), VIEWPORTS);
  assert.deepEqual(viewportsFor('tablet'), { tablet: { width: 768, height: 1024 }, mobile: VIEWPORTS.mobile });
  assert.deepEqual(TABLET_VIEWPORT, { width: 768, height: 1024 });
  assert.throws(() => viewportsFor('tv'), /Deuxième taille inconnue « tv »/);
  assert.throws(() => viewportsFor(true), /Deuxième taille inconnue/); // « --second » without a value
});

test('a tablet capture is titled « tablette », a route called tablet keeps its name', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['tablet--tablet.png', 'tablet--tablet--sombre.png'] });
  assert.match(md, /\| tablet · tablette \|/);
  assert.match(md, /\| tablet · tablette · sombre \|/);
  assert.match(md, /compare\/tablet--tablet\.png\?raw=true/);
});

test('the shared-element line names the other screens, cleaned, with or without a changed screen', () => {
  const md = markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['a--mobile.png'], also: 'Réglages, _Profil_ <!-- x' });
  const line = md.split('\n\n').at(-1);
  assert.match(line, /^_Même élément aussi présent sur : Réglages, Profil [^_<]*\._$/);
  assert.match(markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: [], also: 'Réglages' }), /Même élément aussi présent sur : Réglages\./);
  assert.doesNotMatch(markdownTable({ repo: 'o/r', dir: 'pr-1/t', files: ['a--mobile.png'], also: '  ' }), /Même élément/);
  assert.equal(JSON.parse(shotsMeta({ files: ['a--mobile.png'], also: 'Réglages' })).also, 'Réglages');
  assert.ok(!('also' in JSON.parse(shotsMeta({ files: ['a--mobile.png'] }))));
});

test('with no change, the sentence speaks of the screens touched by the request', async () => {
  const { NO_CHANGE_SENTENCE } = await import('../agent/scripts/shots.mjs');
  assert.equal(NO_CHANGE_SENTENCE, "J'ai comparé les écrans touchés par la demande, en clair et en sombre : aucun n'a changé d'apparence.");
});

test('a tablet project is captured on the phone and the tablet only (issue #679)', async () => {
  const { mkdtempSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { capture } = await import('../agent/scripts/shots.mjs');
  const a = await serveMovingPage();
  const out = mkdtempSync(join(tmpdir(), 't-'));
  try {
    await capture({ baseUrl: a.url, routes: ['/'], out, toggle: null, second: 'tablet' });
    assert.deepEqual(readdirSync(out).sort(), ['accueil--mobile.png', 'accueil--tablet.png']);
  } finally {
    a.server.close();
    rmSync(out, { recursive: true, force: true });
  }
});
