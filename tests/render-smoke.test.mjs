/**
 * Does the app actually render?
 *
 * Nothing else here answers that. While hoisting the extension tile out of the
 * render body I rewrote 17 call sites with an indentation-sensitive match, hit
 * only 2 of them, and shipped a build where searchQuery was undefined and the
 * grid was blank. All 94 tests stayed green, because none of them render
 * anything. I found it by opening the page.
 *
 * This mounts the real built bundle in jsdom and asserts the page came up. It
 * runs against dist/, not src/, for two reasons: the bundle is plain JS so no
 * JSX transform is needed, and it tests the artefact that actually ships. CI
 * builds before it tests, so dist/ is present.
 *
 * Deliberately shallow. It is a smoke test, not a UI suite: it answers "did the
 * page render and did anything throw", which is exactly the class of failure
 * that slipped through.
 */
import { test as nodeTest, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';

import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const bundlePath = path.join(dist, 'bundle.js');
const missingBuild = !fs.existsSync(bundlePath);
const test = missingBuild
  ? (name, fn) => nodeTest(name, { skip: 'dist/bundle.js is missing' }, fn)
  : nodeTest;

if (missingBuild) {
  nodeTest('the built bundle is present', () => {
    assert.fail('dist/bundle.js is missing — run `npm run build` first, then the tests');
  });
}

let dom;
const consoleErrors = [];

before(async () => {
  if (missingBuild) return;

  dom = new JSDOM(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true, // gives requestAnimationFrame, which React wants
    url: 'https://example.test/',
  });

  // Capture anything React complains about, so a render that "works" but throws
  // inside an effect still fails.
  dom.window.console.error = (...args) => consoleErrors.push(args.join(' '));

  // jsdom has no layout engine; the app scrolls and measures in places.
  dom.window.Element.prototype.scrollIntoView = () => {};
  dom.window.matchMedia ??= () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });

  dom.window.eval(fs.readFileSync(bundlePath, 'utf8'));

  // Let React flush its first commit.
  await new Promise((resolve) => setTimeout(resolve, 300));
});

test('the app mounts and puts something in #root', () => {
  const root = dom.window.document.getElementById('root');
  assert.ok(root, 'no #root element');
  assert.ok(root.children.length > 0, 'the app mounted nothing — the page is blank');
});

test('the extension grid renders every catalogue entry', () => {
  // The blank-grid bug left #root populated but the tiles missing, so counting
  // tiles is the assertion that would actually have caught it.
  const tiles = dom.window.document.querySelectorAll('.ext-tile');
  assert.ok(
    tiles.length > 200,
    `expected the full catalogue to render, found ${tiles.length} tiles`,
  );
});

test('the header, the counts and the builder control are present', () => {
  // Note the casing: the header labels are uppercased by CSS, so the DOM text
  // is "Extensions", not "EXTENSIONS". Assert the rendered text, not the styled
  // appearance.
  const text = dom.window.document.body.textContent;
  for (const expected of ['ISA Explorer', 'Extensions', 'ISA Configuration Builder']) {
    assert.ok(text.includes(expected), `page text is missing "${expected}"`);
  }

  // "RISC-V" is the wordmark rather than text, so it is not in textContent as
  // part of the title. Assert the accessible name instead: a screen reader
  // still announces "RISC-V ISA Explorer", and this catches the mark being
  // dropped or losing its label, which a text search never would.
  const marks = dom.window.document.querySelectorAll('svg[aria-label="RISC-V"]');
  assert.ok(marks.length >= 1, 'the RISC-V wordmark should be present with an accessible name');

  // The count comes from the catalogue, so this proves the data loaded rather
  // than merely that a shell painted.
  const tiles = dom.window.document.querySelectorAll('.ext-tile').length;
  assert.ok(
    text.includes(String(tiles)),
    `the header should report the ${tiles} extensions the grid rendered`,
  );
});

test('the catalogue exposes landmarks and valid tile actions', () => {
  const document = dom.window.document;
  assert.ok(document.querySelector('header'), 'the identity and controls need a banner landmark');
  assert.ok(
    document.querySelector('nav[aria-label="Explorer filters and tools"]'),
    'the filter and tool strip needs a navigation landmark',
  );
  assert.ok(document.querySelector('main#extension-grid'), 'the catalogue needs a main landmark');

  const tiles = [...document.querySelectorAll('.ext-tile')];
  assert.ok(tiles.every((tile) => tile.querySelector(':scope > .ext-tile-primary')));
  assert.equal(
    document.querySelectorAll('button button').length,
    0,
    'interactive controls must never be nested inside another button',
  );
  assert.ok(
    tiles.some((tile) => tile.textContent.includes('no opcodes')),
    'zero attributed opcodes should be an explicit data state',
  );
});

test('the footer names the release, linked to its notes', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(here, '..', 'package.json'), 'utf8'));
  const link = dom.window.document.querySelector('footer a[aria-label^="Version "]');
  assert.ok(link, 'the footer should show the version');
  assert.equal(link.textContent.trim(), `v${version}`);
  assert.equal(
    link.getAttribute('href'),
    `https://github.com/riscv/riscv-isa-explorer/releases/tag/v${version}`,
  );
});

test('nothing threw during the first render', () => {
  // React reports render errors through console.error rather than by throwing,
  // so a silent failure would otherwise look like a pass.
  const real = consoleErrors.filter((line) => !/DevTools|deprecat|not wrapped in act/i.test(line));
  assert.deepEqual(real, [], `console errors during render:\n  ${real.join('\n  ')}`);
});

/**
 * A second mount, at a comparison permalink.
 *
 * Going in through the URL rather than through synthetic clicks tests the whole
 * chain — parse, resolve, build model, render — and matches how a shared
 * comparison actually arrives.
 *
 * These exist because the suite above cannot see the comparison feature at all:
 * nothing on the landing page mounts CompareView, so a component that throws on
 * render passes 179 tests. One did. CompareTray had its React import removed as
 * "unused" — correct for the automatic JSX runtime, wrong here, because
 * webpack.config.js uses @babel/preset-react with runtime: 'classic' and so
 * compiles JSX to React.createElement. Lint and build both stayed green; the
 * page only broke when a comparison opened.
 */
/*
 * Polls until `predicate` holds or `timeout` ms pass. For assertions about
 * work the page does after mounting: a fixed sleep is long enough on a laptop
 * and too short on a busy CI runner, which is how the cfg-link test failed on
 * the first run of the weekly Sail/Spike sync.
 */
async function waitFor(predicate, timeout = 5000) {
  const start = Date.now();
  while (!predicate() && Date.now() - start < timeout) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

async function mountAt(url, { storage = {}, compact = false } = {}) {
  const win = new JSDOM(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url,
  });
  for (const [key, value] of Object.entries(storage)) win.window.localStorage.setItem(key, value);
  const errors = [];
  win.window.console.error = (...args) => errors.push(args.join(' '));
  win.window.Element.prototype.scrollIntoView = () => {};
  // jsdom has no matchMedia; `compact` matches the app's (max-width: 1024px) layout query.
  win.window.matchMedia ??= (query) => ({
    matches: compact && query === '(max-width: 1024px)',
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });
  win.window.eval(fs.readFileSync(bundlePath, 'utf8'));
  await new Promise((resolve) => setTimeout(resolve, 400));
  mounted.push(win);
  return { dom: win, errors };
}

/*
 * Each mount leaves a live jsdom window behind, and anything the app scheduled
 * inside it keeps running. A component that polls on an interval therefore
 * holds the event loop open and this file hangs instead of finishing. Close
 * them once the suite is done so a timer cannot outlive the test that made it.
 */
const mounted = [];
after(() => {
  for (const win of mounted) win.window.close();
});

const compareDialog = (d) =>
  d.window.document.querySelector('[role="dialog"][aria-labelledby="compare-view-title"]');

const realErrors = (errors) =>
  errors.filter((line) => !/DevTools|deprecat|not wrapped in act/i.test(line));

test('an extension comparison permalink opens the comparison', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?cmp=e:Zba,Zbb');
  const dialog = compareDialog(d);
  assert.ok(dialog, 'the comparison did not open');

  // One attribute-column header plus one per item.
  const headers = dialog.querySelectorAll('.compare-head');
  assert.equal(headers.length, 3, `expected 3 header cells, found ${headers.length}`);
  assert.ok(dialog.textContent.includes('Zba'));
  assert.ok(dialog.textContent.includes('Zbb'));

  assert.deepEqual(realErrors(errors), [], 'console errors while rendering the comparison');
});

test('the tray appears with a comparison and stays hidden without one', async () => {
  const withPins = await mountAt('https://example.test/?cmp=e:Zba,Zbb');
  assert.ok(
    withPins.dom.window.document.querySelector('[aria-label="Comparison tray"]'),
    'the tray should be docked when items are pinned',
  );
  assert.equal(
    dom.window.document.querySelector('[aria-label="Comparison tray"]'),
    null,
    'the tray must not render when nothing is pinned',
  );
});

test('SLLI across RV32I and RV64I renders exactly one differing bit', async () => {
  // RV64 widens shamt by one bit, so bit 25 goes from a fixed 0 to part of a
  // variable field. Keyed by (extId, mnemonic) precisely because SLLI is
  // defined by five different base ISAs.
  const { dom: d } = await mountAt('https://example.test/?cmp=i:RV32I.SLLI,RV64I.SLLI');
  const dialog = compareDialog(d);
  assert.ok(dialog, 'the comparison did not open');

  // Two encodings are drawn, each marking the same single differing position.
  const marked = dialog.querySelectorAll('[data-diff="1"]');
  assert.equal(marked.length, 2, `expected one marked bit per column, found ${marked.length}`);
  for (const cell of marked) {
    // Native title, not data-tooltip: the diagram renders inside overflow-hidden
    // containers, where a ::after tooltip is clipped at the edges.
    assert.ok(
      cell.getAttribute('title').startsWith('bit[25]'),
      `marked the wrong bit: ${cell.getAttribute('title')}`,
    );
    assert.ok(
      cell.getAttribute('title').endsWith('differs'),
      'a marked bit should say that it differs',
    );
    assert.equal(
      cell.getAttribute('data-tooltip'),
      null,
      'bit cells must not carry both tooltips, or the reader gets two',
    );
  }
});

test('a comparison permalink naming nothing real does not open a comparison', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?cmp=e:Zqqq,Zwww');
  assert.equal(compareDialog(d), null, 'opened a comparison with no resolvable items');
  assert.ok(
    d.window.document.getElementById('root').children.length > 0,
    'the page should still render',
  );
  assert.deepEqual(realErrors(errors), [], 'console errors on an unresolvable comparison');
});

test('a malformed comparison permalink does not break the page', async () => {
  for (const bad of ['?cmp=', '?cmp=x:Zba', '?cmp=:::', '?cmp=i:...']) {
    const { dom: d, errors } = await mountAt(`https://example.test/${bad}`);
    assert.ok(
      d.window.document.getElementById('root').children.length > 0,
      `the page went blank on ${bad}`,
    );
    assert.deepEqual(realErrors(errors), [], `console errors on ${bad}`);
  }
});

/**
 * Every other comparison test above arrives via a `?cmp=` URL, so nothing
 * ever exercises the click path: toggleCompareExt, removeCompareItem, the
 * tray's Compare button, or the auto-close effect when pins drop below two.
 * This drives it with real DOM events dispatched the way React's delegated
 * listeners expect, against a mount at the plain URL.
 */
test('clicking pins, opening Compare, and unpinning drives the whole tray/dialog flow', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/');
  const doc = d.window.document;

  const click = (el) => {
    el.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  };
  const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

  // 0. Switch compare mode on — the pins do not exist until it is.
  const modeToggle = doc.querySelector('.compare-mode-toggle');
  assert.ok(modeToggle, 'no compare mode toggle in the toolbar');
  assert.equal(modeToggle.getAttribute('aria-pressed'), 'false', 'mode should start off');
  assert.equal(
    doc.querySelectorAll('.ext-tile-compare').length,
    0,
    'pins must not render before the mode is on',
  );
  click(modeToggle);
  await tick();
  assert.equal(modeToggle.getAttribute('aria-pressed'), 'true', 'mode did not switch on');

  // 1. Pin two different extension tiles.
  const pins = doc.querySelectorAll('.ext-tile-compare');
  assert.ok(
    pins.length >= 2,
    `need at least 2 compare pins to drive this test, found ${pins.length}`,
  );
  click(pins[0]);
  await tick();
  click(pins[1]);
  await tick();

  // 2. The tray appears and its Compare button is enabled.
  const tray = doc.querySelector('[aria-label="Comparison tray"]');
  assert.ok(tray, 'the tray did not appear after pinning two tiles');
  const findCompareButton = () =>
    [...doc.querySelectorAll('[aria-label="Comparison tray"] button')].find((b) =>
      b.textContent.trim().startsWith('Compare ('),
    );
  const compareBtn = findCompareButton();
  assert.ok(compareBtn, 'no Compare button found in the tray');
  assert.equal(compareBtn.disabled, false, 'Compare button should be enabled with two pins');

  // 3. Click Compare; the dialog opens.
  click(compareBtn);
  await tick();
  const dialog = compareDialog(d);
  assert.ok(dialog, 'clicking Compare did not open the dialog');

  // 4. The URL gained a cmp parameter.
  const url = new d.window.URL(d.window.location.href);
  assert.ok(url.searchParams.get('cmp'), 'the URL should have gained a cmp parameter');

  // 5. Close the dialog, remove one pin via its tray chip, Compare disables again.
  const closeBtn = dialog.querySelector('[aria-label="Close comparison"]');
  assert.ok(closeBtn, 'no close button found on the dialog');
  click(closeBtn);
  await tick();
  assert.equal(compareDialog(d), null, 'the dialog should have closed');

  const removeBtn = doc.querySelector(
    '[aria-label="Comparison tray"] button[aria-label^="Remove "]',
  );
  assert.ok(removeBtn, 'no remove button found on a tray chip');
  click(removeBtn);
  await tick();

  const compareBtnAfter = findCompareButton();
  assert.ok(compareBtnAfter, 'Compare button missing from the tray after removing a pin');
  assert.equal(
    compareBtnAfter.disabled,
    true,
    'Compare button should be disabled again with fewer than two pins',
  );

  assert.deepEqual(
    realErrors(errors),
    [],
    'console errors while driving the pin/compare/remove flow',
  );
});

// The details panel's Compare button: pins the open extension and turns Compare mode on.
test('the details panel Compare button pins the extension and shows it in the tray', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zba');
  const doc = d.window.document;
  const modeToggle = doc.querySelector('.compare-mode-toggle');
  const pin = doc.querySelector('#detail-panel button[aria-label="Pin Zba to comparison"]');
  assert.ok(pin, 'no Compare button in the details panel');
  assert.equal(pin.textContent.trim(), 'Compare');
  assert.equal(modeToggle.getAttribute('aria-pressed'), 'false', 'mode should start off');

  pin.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await waitFor(() => doc.querySelector('[aria-label="Comparison tray"]'));

  assert.equal(modeToggle.getAttribute('aria-pressed'), 'true', 'Compare mode did not switch on');
  const tray = doc.querySelector('[aria-label="Comparison tray"]');
  assert.ok(tray, 'the tray did not appear');
  assert.ok(
    tray.querySelector('button[aria-label="Remove Zba from the comparison"]'),
    'the tray does not list Zba',
  );
  const pinned = doc.querySelector('#detail-panel button[aria-label="Remove Zba from comparison"]');
  assert.ok(pinned, 'the button did not switch to its pinned state');
  assert.equal(pinned.textContent.trim(), 'Pinned (1/6)');
  assert.equal(pinned.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(realErrors(errors), [], 'console errors while pinning from the panel');
});

test('compare mode is off by default, so no pins clutter the grid', () => {
  const tiles = dom.window.document.querySelectorAll('.ext-tile').length;
  assert.ok(tiles > 200, 'expected the catalogue to render');
  assert.equal(
    dom.window.document.querySelectorAll('.ext-tile-compare').length,
    0,
    'pins must stay hidden until compare mode is switched on',
  );
  assert.ok(
    dom.window.document.querySelector('.compare-mode-toggle'),
    'the compare mode toggle should be in the toolbar',
  );
});

test('with compare mode off, no pin of any kind is reachable', async () => {
  // Counting tile pins alone was not enough: the instruction-chip pin was
  // rendered regardless of the mode, so a reader could pin an instruction,
  // watch ?cmp=i:… appear in the URL, and have no tray to open it with. A
  // control that half-works is worse than one that is absent.
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zba');
  const doc = d.window.document;

  assert.equal(doc.querySelectorAll('.ext-tile-compare').length, 0, 'tile pins should be hidden');
  assert.equal(
    doc.querySelector('[aria-label="Comparison tray"]'),
    null,
    'the tray should be hidden',
  );

  // The detail panel is open for Zba, so its instruction chips are on screen.
  const chips = [...doc.querySelectorAll('button')].filter((b) =>
    /^Compare |^Remove .* from comparison$/.test(b.getAttribute('title') || ''),
  );
  assert.deepEqual(
    chips.map((b) => b.getAttribute('title')),
    [],
    'no instruction or profile pin may be reachable while compare mode is off',
  );
  assert.equal(
    doc.querySelector('button[aria-label="Open the side-by-side profile comparison"]'),
    null,
    'Compare profiles belongs to compare mode and must be hidden while it is off',
  );

  assert.deepEqual(realErrors(errors), [], 'console errors with compare mode off');
});

test('switching compare mode off hides the pins and tray but keeps the comparison', async () => {
  // The promise the mode makes: turning it off is never destructive. The pins
  // and the ?cmp= URL survive, so switching back on restores the same
  // comparison rather than making the user rebuild it.
  const { dom: d, errors } = await mountAt('https://example.test/');
  const doc = d.window.document;
  const click = (el) =>
    el.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

  const modeToggle = doc.querySelector('.compare-mode-toggle');
  click(modeToggle);
  await tick();

  const pins = doc.querySelectorAll('.ext-tile-compare');
  click(pins[0]);
  await tick();
  click(pins[1]);
  await tick();

  const pinnedUrl = d.window.location.search;
  assert.ok(pinnedUrl.includes('cmp='), `expected a cmp param, got ${pinnedUrl}`);
  assert.ok(doc.querySelector('[aria-label="Comparison tray"]'), 'tray should be docked');

  // Off: affordances gone, comparison retained.
  click(modeToggle);
  await tick();
  assert.equal(doc.querySelectorAll('.ext-tile-compare').length, 0, 'pins should be hidden');
  assert.equal(doc.querySelector('[aria-label="Comparison tray"]'), null, 'tray should be hidden');
  assert.equal(d.window.location.search, pinnedUrl, 'the comparison must survive in the URL');

  // On again: the same two pins are still there.
  click(modeToggle);
  await tick();
  const tray = doc.querySelector('[aria-label="Comparison tray"]');
  assert.ok(tray, 'tray should come back');
  const compareBtn = [...tray.querySelectorAll('button')].find((b) =>
    b.textContent.trim().startsWith('Compare ('),
  );
  assert.ok(
    compareBtn.textContent.includes('(2)'),
    `expected 2 pins retained: ${compareBtn.textContent}`,
  );

  assert.deepEqual(realErrors(errors), [], 'console errors while toggling compare mode');
});

test('a profile comparison permalink opens a membership matrix', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?cmp=p:RVA20,RVA22');
  const dialog = compareDialog(d);
  assert.ok(dialog, 'the profile comparison did not open');

  // One attribute-column header plus one per profile.
  assert.equal(dialog.querySelectorAll('.compare-head').length, 3);
  assert.ok(dialog.textContent.includes('RVA20'));
  assert.ok(dialog.textContent.includes('RVA22'));
  assert.ok(
    dialog.textContent.includes('as listed in the specification'),
    'the view should say which dependency mode it is in',
  );

  // Membership renders as words and a dash, never as the words true/false.
  assert.ok(!/\btrue\b|\bfalse\b/.test(dialog.textContent), 'a boolean leaked into the matrix');
  assert.ok(dialog.textContent.includes('Mandatory'), 'expected at least one Mandatory cell');
  assert.ok(
    dialog.querySelector('[aria-label="not in profile"]'),
    'RVA20 lacks extensions RVA22 mandates, so some cell must say so',
  );
  // The in-view picker lists every profile, with the two in the link pressed.
  const picked = [...dialog.querySelectorAll('[aria-label="Profiles to compare"] button')]
    .filter((b) => b.getAttribute('aria-pressed') === 'true')
    .map((b) => b.textContent);
  assert.deepEqual(picked, ['RVA20', 'RVA22']);

  assert.deepEqual(realErrors(errors), [], 'console errors rendering a profile comparison');
});

test('the header is an identity row plus one full-width toolbar', () => {
  // The header's shape is load-bearing, not decoration. Every clipping bug it
  // had came from packing its controls into a right-hand column narrower than
  // they needed, inside an overflow-x-hidden root that cuts rather than
  // scrolls. A single full-width toolbar wraps instead.
  const toolbar = dom.window.document.querySelector('.riscv-toolbar');
  assert.ok(toolbar, 'no header toolbar');
  assert.equal(
    toolbar.children.length,
    2,
    'toolbar should hold a filters group and an actions group',
  );

  const [, actions] = [...toolbar.children].map((g) =>
    [...g.querySelectorAll('button')].map((b) => b.textContent.trim()),
  );
  const profileSelect = toolbar.querySelector('select[aria-label="Highlight Profile"]');
  assert.ok(profileSelect, 'profile highlighting should be a named dropdown');
  const profileOptions = [...profileSelect.options].map((option) => option.textContent.trim());
  assert.equal(profileOptions[0], 'None', 'the profile dropdown needs a way to clear the filter');
  for (const profile of ['RVA20', 'RVA22', 'RVA23', 'RVB23', 'RVA23.1', 'RVB23.1']) {
    assert.ok(profileOptions.includes(profile), `${profile} missing from the profile dropdown`);
  }
  for (const action of ['Encoding Validator', 'Encoding Map']) {
    assert.ok(
      actions.some((t) => t.startsWith(action)),
      `${action} missing from the actions group`,
    );
  }
  const encodingMapButton = toolbar.querySelector('button[aria-label="Encoding Map"]');
  const compactEncodingMapWords = [
    ...encodingMapButton.querySelector('.riscv-toolbar-label-compact').childNodes,
  ]
    .map((node) => node.textContent.trim())
    .filter(Boolean);
  assert.deepEqual(
    compactEncodingMapWords,
    ['Encoding', 'Map'],
    'the responsive label must not restore the old Encoding Mapping copy',
  );
  assert.ok(
    actions.some((t) => t.startsWith('Compare')),
    'the Compare mode toggle should live in the actions group',
  );
});

test('the profile dropdown highlights a 23.1 profile and preserves its compare action', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/');
  const doc = d.window.document;
  const select = doc.querySelector('select[aria-label="Highlight Profile"]');
  const tick = () => new Promise((resolve) => setTimeout(resolve, 50));

  select.value = 'RVA23.1';
  select.dispatchEvent(new d.window.Event('change', { bubbles: true }));
  await tick();
  assert.ok(doc.body.textContent.includes('Highlighting RVA23.1'));

  doc
    .querySelector('.compare-mode-toggle')
    .dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await tick();
  assert.ok(
    doc.querySelector('button[title="Pin RVA23.1 to comparison"]'),
    'the selected profile should remain pinnable in Compare mode',
  );

  select.value = '';
  select.dispatchEvent(new d.window.Event('change', { bubbles: true }));
  await tick();
  assert.ok(!doc.body.textContent.includes('Highlighting RVA23.1'));
  assert.deepEqual(realErrors(errors), [], 'console errors while using the profile dropdown');
});

/*
 * Share links (#407). A profile link highlights on first paint; a configuration
 * link opens the builder, unless the visitor already has a different
 * configuration saved, in which case it asks first.
 */
const BUILDER_KEY = 'riscv-landscape-builder-state';
const builderStudio = (d) =>
  d.window.document.querySelector('[role="dialog"][aria-label="ISA Configuration Builder Studio"]');
const sharedBanner = (d) =>
  d.window.document.querySelector('[role="region"][aria-label="Shared configuration"]');

test('an extension link brings its tile into view and focuses it, as search does', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=RERI');
  // jsdom has no layout, so the scroll itself is checked in a browser; focus
  // moving to the tile is what this can see.
  const tile = d.window.document.getElementById('ext-RERI');
  assert.ok(tile, 'RERI has no tile');
  // Focus moves after mount, so wait for it instead of relying on mountAt's
  // fixed delay, which a slower machine can outrun (#557).
  await waitFor(
    () => d.window.document.activeElement?.getAttribute('aria-label') === 'View RERI details',
  );
  assert.equal(
    d.window.document.activeElement?.getAttribute('aria-label'),
    'View RERI details',
    'focus should be on the linked extension',
  );
  assert.deepEqual(realErrors(errors), []);
});

test('a profile link highlights that profile, whatever its case', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?profile=rva23.1');
  const doc = d.window.document;
  // The URL is rewritten to the canonical case after mount; wait for it (#557).
  await waitFor(
    () => new d.window.URL(d.window.location.href).searchParams.get('profile') === 'RVA23.1',
  );
  assert.equal(doc.querySelector('select[aria-label="Highlight Profile"]').value, 'RVA23.1');
  assert.ok(doc.body.textContent.includes('Highlighting RVA23.1'));
  assert.equal(new d.window.URL(d.window.location.href).searchParams.get('profile'), 'RVA23.1');

  const select = doc.querySelector('select[aria-label="Highlight Profile"]');
  select.value = '';
  select.dispatchEvent(new d.window.Event('change', { bubbles: true }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(!d.window.location.search.includes('profile='), 'clearing must drop the parameter');
  assert.deepEqual(realErrors(errors), []);
});

test('an unknown profile in a link highlights nothing', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?profile=RVA99');
  assert.equal(d.window.document.querySelector('select[aria-label="Highlight Profile"]').value, '');
  assert.deepEqual(realErrors(errors), []);
});

test('a configuration link opens the builder when nothing is saved', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?cfg=1;p:RVB23;a:Zbc');
  // WorkspacePanel is a lazy chunk, which jsdom cannot load (see the note on
  // React.lazy in risc_v_visualizer.jsx), so the open studio is checked in a
  // browser. What this can see is that the configuration was taken.
  await waitFor(() => !d.window.location.search.includes('cfg='));
  assert.equal(sharedBanner(d), null);
  assert.ok(!d.window.location.search.includes('cfg='), 'the link must be consumed');
  const saved = JSON.parse(d.window.localStorage.getItem(BUILDER_KEY));
  assert.equal(saved.seedProfile, 'RVB23');
  assert.ok(saved.workspaceIds.includes('Zbc'));
  assert.deepEqual(realErrors(errors), []);
});

test('a rejected -march import preserves the builder and a valid import replaces it', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?cfg=1;p:RVI20U64;a:Zba;u');
  await loadLazyChunks(d);
  await waitFor(() => builderStudio(d));
  const studio = builderStudio(d);
  assert.ok(studio, 'the builder did not open');

  const saved = () => JSON.parse(d.window.localStorage.getItem(BUILDER_KEY));
  const before = saved();
  assert.deepEqual(before.workspaceIds, ['RV64I', 'Zba']);
  assert.equal(before.seedProfile, 'RVI20U64');
  assert.equal(before.baselineLocked, false);

  const button = (label) =>
    [...studio.querySelectorAll('button')].find((el) => el.textContent.trim() === label);
  button('Decode / Import').click();
  await waitFor(() => button('Parse'));
  const input = studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr"]');
  assert.ok(input, 'the decoder input did not render');
  const setValue = Object.getOwnPropertyDescriptor(
    d.window.HTMLInputElement.prototype,
    'value',
  ).set;
  const parse = (march) => {
    setValue.call(input, march);
    input.dispatchEvent(new d.window.Event('input', { bubbles: true }));
    button('Parse').click();
  };

  const conflict = 'Architecturally Invalid: Zcf is incompatible with RV64I';
  parse('rv64i_zcf');
  await waitFor(() => d.window.document.body.textContent.includes(conflict));
  assert.ok(d.window.document.body.textContent.includes(conflict), 'the conflict should be shown');
  assert.deepEqual(saved(), before, 'a rejected import must preserve the saved configuration');
  assert.match(studio.textContent, /Profile: RVI20U64/);
  assert.doesNotMatch(studio.textContent, /loaded to\s+builder/i);

  parse('rv32im');
  await waitFor(() => saved().workspaceIds.includes('RV32I'));
  assert.deepEqual(saved().workspaceIds, ['RV32I', 'M', 'Zmmul']);
  assert.equal(saved().seedProfile, null);
  assert.equal(saved().baselineLocked, true);
  assert.match(studio.textContent, /loaded to\s+builder/i);
  assert.deepEqual(realErrors(errors), []);
});

test('a configuration link asks before replacing a different saved one', async () => {
  const mine = JSON.stringify({
    workspaceIds: ['RV64I', 'M'],
    seedProfile: null,
    customFromProfile: null,
    paramChoices: {},
    baselineLocked: true,
    builderMode: true,
  });
  const { dom: d, errors } = await mountAt('https://example.test/?cfg=1;p:RVB23', {
    storage: { [BUILDER_KEY]: mine },
  });
  const banner = sharedBanner(d);
  assert.ok(banner, 'expected the shared-configuration banner');
  assert.ok(banner.textContent.includes('RVB23'));
  assert.equal(builderStudio(d), null, 'must not open over the visitor before they choose');
  assert.deepEqual(JSON.parse(d.window.localStorage.getItem(BUILDER_KEY)).workspaceIds, [
    'RV64I',
    'M',
  ]);

  const keep = [...banner.querySelectorAll('button')].find((b) => b.textContent === 'Keep mine');
  keep.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sharedBanner(d), null);
  assert.ok(!d.window.location.search.includes('cfg='));
  assert.deepEqual(JSON.parse(d.window.localStorage.getItem(BUILDER_KEY)).workspaceIds, [
    'RV64I',
    'M',
  ]);
  assert.deepEqual(realErrors(errors), []);
});

test('opening a shared configuration from the banner loads it', async () => {
  const mine = JSON.stringify({ workspaceIds: ['RV64I', 'M'], builderMode: true });
  const { dom: d, errors } = await mountAt('https://example.test/?cfg=1;p:RVB23', {
    storage: { [BUILDER_KEY]: mine },
  });
  const open = [...sharedBanner(d).querySelectorAll('button')].find(
    (b) => b.textContent === 'Open shared configuration',
  );
  open.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(sharedBanner(d), null);
  assert.equal(JSON.parse(d.window.localStorage.getItem(BUILDER_KEY)).seedProfile, 'RVB23');
  assert.deepEqual(realErrors(errors), []);
});

test('the page declares itself a tech preview and offers somewhere to report', () => {
  // Both are promises to the reader, not decoration: the caveat says the data
  // is not the ratified reference, and the link is where findings go. A silent
  // regression in either is worse than a visual one.
  const doc = dom.window.document;
  const tag = doc.querySelector('.riscv-preview-sup');
  assert.ok(tag, 'no Tech Preview mark in the header');
  assert.equal(tag.textContent.trim(), 'Tech Preview');
  assert.equal(tag.tagName, 'SUP', 'the caveat should ride the title as an exponent');
  assert.ok(
    doc.querySelector('h1').contains(tag),
    'it must live inside the h1 so it tracks the title at any size',
  );

  const link = doc.querySelector('a[href="https://github.com/riscv/riscv-isa-explorer/issues"]');
  assert.ok(link, 'no link to the issue tracker');
  assert.equal(link.target, '_blank', 'the issue tracker should open in a new tab');
  assert.match(link.rel, /noreferrer/, 'external link needs rel=noreferrer');
  assert.match(link.rel, /noopener/, 'external link needs rel=noopener');
});

test('the header and the footer link to Learn RISC-V', () => {
  // The sister site on the same origin: where a newcomer learns the ISA this
  // page catalogues. Same tab, because it is the same site.
  const doc = dom.window.document;
  const links = [...doc.querySelectorAll('a[href="/learn/"]')];
  assert.equal(
    links.length,
    2,
    'expected one Learn RISC-V link in the header and one in the footer',
  );
  assert.ok(
    links.every((a) => /Learn RISC-V/.test(a.textContent)),
    'both links should read Learn RISC-V',
  );
  assert.ok(
    doc.querySelector('footer').contains(links[1]),
    'the second link belongs to the footer',
  );
  assert.ok(
    links.every((a) => !a.target),
    'a same-site link opens in the same tab',
  );
});

/*
 * Desktop Esc closes the details panel from a window capture listener, which runs before
 * every other key handler, so it has to step aside wherever Esc belongs to something else.
 */
const escapeKey = (d, init = {}) =>
  new d.window.KeyboardEvent('keydown', {
    key: 'Escape',
    bubbles: true,
    cancelable: true,
    composed: true,
    ...init,
  });
const panelOpen = (d) =>
  d.window.document.getElementById('detail-panel').classList.contains('panel-open');
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

test('desktop Esc closes the details panel, whatever the event target', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zba');
  const doc = d.window.document;
  const tile = doc.querySelector('button[aria-label^="View Zba details"]');
  const closedHost = doc.createElement('div');
  closedHost.attachShadow({ mode: 'closed' });
  const targets = [
    ['body', () => doc.body],
    ['window', () => d.window],
    ['document', () => doc],
    ['a text node', () => doc.body.appendChild(doc.createTextNode(''))],
    // A closed shadow root reads as shadowRoot === null, so the kapa check is a no-op.
    [
      'body, with a closed kapa root',
      () => {
        closedHost.id = 'kapa-widget-container';
        doc.body.append(closedHost);
        return doc.body;
      },
    ],
  ];
  for (const [name, target] of targets) {
    if (!panelOpen(d)) tile.click();
    await waitFor(() => panelOpen(d));
    assert.ok(panelOpen(d), `the panel did not reopen before Esc on ${name}`);
    target().dispatchEvent(escapeKey(d));
    await waitFor(() => !panelOpen(d));
    assert.equal(panelOpen(d), false, `Esc on ${name} left the panel open`);
  }
  assert.deepEqual(realErrors(errors), [], 'console errors around desktop Esc');
});

test('desktop Esc leaves the details panel open while Esc belongs to something else', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zba');
  const doc = d.window.document;
  const editable = doc.createElement('div');
  editable.setAttribute('contenteditable', 'true');
  editable.innerHTML = '<b>text</b>';
  doc.body.append(editable);
  // kapa renders Ask AI in an open shadow root on this host. Its modal starts hidden,
  // the way kapa leaves it, still mounted, once it has been closed.
  const host = doc.createElement('div');
  host.id = 'kapa-widget-container';
  doc.body.append(host);
  const kapa = host.attachShadow({ mode: 'open' });
  kapa.innerHTML =
    '<section role="dialog" aria-modal="true" style="display: none"><textarea></textarea></section>';
  const kapaModal = kapa.querySelector('section');
  // Browsers take the checkVisibility() branch; this suite covers the display fallback.
  assert.equal(kapaModal.checkVisibility, undefined, 'jsdom gained checkVisibility()');
  // A second, shown modal rather than a style toggle: jsdom caches computed style in shadow trees.
  const shownModal = kapaModal.cloneNode();
  shownModal.removeAttribute('style');
  const builderMenu = doc.createElement('div');
  builderMenu.className = 'builder-menu';

  const cases = [
    { name: 'from the search input', target: doc.querySelector('input[type="search"]') },
    { name: 'from a select', target: doc.querySelector('select[aria-label="Highlight Profile"]') },
    { name: 'from inside a contenteditable', target: editable.firstChild },
    { name: 'from the Ask AI textarea', target: kapa.querySelector('textarea') },
    { name: 'during IME composition', init: { isComposing: true } },
    { name: 'once another handler took it', cancelled: true },
    {
      name: 'with a builder popover open',
      open: () => doc.body.append(builderMenu),
      close: () => builderMenu.remove(),
    },
    {
      name: 'with the Ask AI modal open',
      open: () => kapa.append(shownModal),
      close: () => shownModal.remove(),
    },
  ];
  for (const { name, target = doc.body, init, cancelled, open, close } of cases) {
    assert.ok(target, `no element to send Esc ${name}`);
    open?.();
    const event = escapeKey(d, init);
    if (cancelled) event.preventDefault();
    target.dispatchEvent(event);
    await settle();
    assert.ok(panelOpen(d), `Esc ${name} closed the details panel`);
    close?.();
  }

  // Control: with all of that closed, and kapa's hidden modal still mounted, Esc closes.
  doc.body.dispatchEvent(escapeKey(d));
  await waitFor(() => !panelOpen(d));
  assert.equal(panelOpen(d), false, 'Esc did not close the panel once nothing else was open');
  assert.deepEqual(realErrors(errors), [], 'console errors around desktop Esc');
});

test('compact mode keeps its own Esc handling', async () => {
  // A tile click opens the sheet as a modal: Esc closes it and focus returns to the tile.
  const { dom: d, errors } = await mountAt('https://example.test/', { compact: true });
  const doc = d.window.document;
  const tile = doc.querySelector('button[aria-label^="View Zba details"]');
  tile.focus();
  tile.click();
  await waitFor(() => doc.querySelector('#detail-panel[aria-modal="true"]'));
  assert.equal(doc.getElementById('detail-panel').getAttribute('role'), 'dialog');
  const dismiss = doc.querySelector('#detail-panel button[aria-label="Close details panel"]');
  dismiss.focus();
  dismiss.dispatchEvent(escapeKey(d));
  await waitFor(() => !panelOpen(d));
  assert.equal(panelOpen(d), false, 'Esc did not close the compact sheet');
  assert.equal(doc.activeElement, tile, 'focus did not return to the tile that opened the sheet');

  // A link opens it inline, not as a modal, and compact mode has never closed that on Esc.
  const { dom: linked } = await mountAt('https://example.test/?ext=Zba', { compact: true });
  const ldoc = linked.window.document;
  assert.ok(panelOpen(linked), 'the linked extension did not open the panel');
  assert.notEqual(ldoc.getElementById('detail-panel').getAttribute('aria-modal'), 'true');
  ldoc.body.dispatchEvent(escapeKey(linked));
  await settle();
  assert.ok(panelOpen(linked), 'Esc closed the inline compact panel');
  assert.deepEqual(realErrors(errors), [], 'console errors in compact mode');
});

/* ─── Instruction links (#633) ───────────────────────────────────────────── */
const detailsFor = (d, mnemonic) =>
  d.window.document.querySelector(`[aria-label="Instruction details: ${mnemonic}"]`);
const panelExt = (d) =>
  d.window.document
    .querySelector('#detail-panel button[aria-label^="Share "][aria-label$=": copy a link to it"]')
    ?.getAttribute('aria-label')
    .replace(/^Share (.*): copy a link to it$/, '$1');
const query = (d) => new d.window.URL(d.window.location.href).searchParams;

test('an instruction link opens its details, under the first extension that lists it', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?insn=c.jal');
  await waitFor(() => detailsFor(d, 'C.JAL'));
  assert.ok(detailsFor(d, 'C.JAL'), 'the C.JAL details did not open');
  // The extension's Share button comes first in the panel; the card's has the mnemonic.
  assert.equal(panelExt(d), 'C', 'C.JAL should open under C, the first extension listing it');
  await waitFor(() => query(d).get('insn') === 'C.JAL');
  assert.equal(query(d).get('ext'), 'C', 'the address bar should carry the extension');
  assert.equal(
    query(d).get('insn'),
    'C.JAL',
    'the address bar should spell the mnemonic as listed',
  );
  assert.equal(d.window.location.search, '?ext=C&insn=C.JAL', 'ext should come before insn');
  assert.ok(
    d.window.document.querySelector('button[aria-label="Share C.JAL: copy a link to it"]'),
    'the instruction card has no Share button',
  );
  assert.deepEqual(realErrors(errors), [], 'console errors while following an instruction link');
});

test('with ?ext= too, the instruction opens under that extension', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=Zca&insn=C.JAL');
  await waitFor(() => detailsFor(d, 'C.JAL'));
  assert.equal(panelExt(d), 'Zca');
});

test('an instruction the linked extension does not list opens the extension alone', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=Zba&insn=C.JAL');
  await waitFor(() => !query(d).has('insn'));
  assert.equal(panelExt(d), 'Zba', 'the extension should still open');
  assert.equal(detailsFor(d, 'C.JAL'), null, 'no instruction should open');
  assert.equal(query(d).has('insn'), false, 'the unresolved insn should leave the address bar');
});

test('an unknown instruction is ignored, and closing the details drops insn', async () => {
  const unknown = await mountAt('https://example.test/?insn=NOT.AN.INSN');
  await waitFor(() => !query(unknown.dom).has('insn'));
  assert.equal(query(unknown.dom).has('insn'), false);
  assert.equal(panelExt(unknown.dom), undefined, 'nothing should be selected');

  const { dom: d } = await mountAt('https://example.test/?insn=c.jal');
  await waitFor(() => detailsFor(d, 'C.JAL'));
  const close = d.window.document.querySelector(
    'button[aria-label="Close the instruction details"]',
  );
  close.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await waitFor(() => !query(d).has('insn'));
  assert.equal(query(d).get('ext'), 'C', 'closing the instruction keeps the extension');
  assert.equal(query(d).has('insn'), false);
});

/*
 * Highlighting a profile, or a volume, is a new view (#640). An extension left
 * selected from before kept its tile active and its panel open, and read as
 * part of what was highlighted.
 */
const activeTiles = (d) =>
  [...d.window.document.querySelectorAll('.ext-tile-active')].map((tile) => tile.id);

test('highlighting a profile closes the extension selected before it', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zba');
  const doc = d.window.document;
  await waitFor(() => panelOpen(d));
  assert.ok(panelOpen(d), 'the Zba details did not open');
  assert.ok(activeTiles(d).length > 0, 'the Zba tile is not selected');

  const select = doc.querySelector('select[aria-label="Highlight Profile"]');
  select.value = 'RVA23';
  select.dispatchEvent(new d.window.Event('change', { bubbles: true }));
  await waitFor(() => !panelOpen(d));
  assert.ok(doc.body.textContent.includes('Highlighting RVA23'));
  assert.equal(panelOpen(d), false, 'the details panel stayed open');
  assert.deepEqual(activeTiles(d), [], 'a tile is still selected');
  assert.equal(query(d).has('ext'), false, 'the address bar kept ?ext=');
  assert.equal(query(d).get('profile'), 'RVA23');
  assert.deepEqual(realErrors(errors), [], 'console errors while highlighting a profile');
});

test('choosing a volume closes the extension selected before it', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=Zba');
  await waitFor(() => panelOpen(d));
  const volume = [...d.window.document.querySelectorAll('button[aria-pressed]')].find(
    (button) => button.textContent.trim() === 'Vol I',
  );
  assert.ok(volume, 'no Vol I button');
  volume.click();
  await waitFor(() => !panelOpen(d));
  assert.equal(panelOpen(d), false, 'the details panel stayed open');
  assert.deepEqual(activeTiles(d), [], 'a tile is still selected');
  assert.equal(volume.getAttribute('aria-pressed'), 'true');
});

test('under Vol II, searching mret and mie opens Sm', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/');
  const volume = [...d.window.document.querySelectorAll('button[aria-pressed]')].find(
    (button) => button.textContent.trim() === 'Vol II',
  );
  assert.ok(volume, 'no Vol II button');
  volume.click();
  await waitFor(() => volume.getAttribute('aria-pressed') === 'true');
  assert.equal(volume.getAttribute('aria-pressed'), 'true');

  pasteSearch(d, 'mret');
  await waitFor(() => panelExt(d) === 'Sm' && query(d).get('insn') === 'MRET');
  assert.equal(panelExt(d), 'Sm', 'mret should open Sm');
  assert.equal(query(d).get('insn'), 'MRET', 'the MRET instruction should be selected');

  pasteSearch(d, 'mie');
  await waitFor(() => selectedCsr(d) === 'MIE' && !query(d).has('insn'));
  assert.equal(panelExt(d), 'Sm', 'mie should open Sm');
  assert.equal(selectedCsr(d), 'MIE', 'the MIE register details should open');
  assert.equal(query(d).has('insn'), false, 'no instruction should be selected');
  assert.deepEqual(realErrors(errors), [], 'console errors while searching');
});

/*
 * Upstream history (#649). The full data is a lazy chunk jsdom does not load,
 * so these cover what the bundle itself carries: the link that opens the
 * dialog, Esc, the address bar, the Linux chip, and Previous and Next.
 */
const historyDialog = (d) =>
  d.window.document.querySelector('[role="dialog"][aria-labelledby="history-title"]');
const escapeOnWindow = (d) =>
  d.window.dispatchEvent(new d.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

test('?history=linux opens the history over the extension, and Esc closes only it', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zawrs&history=linux');
  await waitFor(() => historyDialog(d));
  assert.ok(historyDialog(d), 'the history dialog did not open');
  assert.match(d.window.document.getElementById('history-title').textContent, /Zawrs/);
  assert.ok(panelOpen(d), 'the details panel should stay open underneath');
  escapeOnWindow(d);
  await waitFor(() => !historyDialog(d));
  assert.equal(historyDialog(d), null, 'Esc left the dialog open');
  assert.ok(panelOpen(d), 'Esc closed the panel as well');
  assert.equal(query(d).has('history'), false, 'closing should drop ?history=');
  assert.equal(query(d).get('ext'), 'Zawrs');
  assert.deepEqual(realErrors(errors), []);
});

test('a ?history= value that names no project is dropped, even an Object.prototype name', async () => {
  // A plain lookup let these through, and the page rendered nothing.
  for (const value of ['constructor', 'toString', '__proto__', 'binutils']) {
    const { dom: d, errors } = await mountAt(`https://example.test/?ext=Zawrs&history=${value}`);
    const panel = () => d.window.document.getElementById('detail-panel');
    await waitFor(() => panel()?.classList.contains('panel-open') && !query(d).has('history'));
    assert.ok(
      panel()?.classList.contains('panel-open'),
      `${value}: the details panel did not open`,
    );
    assert.equal(historyDialog(d), null, `${value}: no history dialog should open`);
    assert.equal(query(d).has('history'), false, `${value}: ?history= should be dropped`);
    assert.equal(query(d).get('ext'), 'Zawrs', value);
    assert.deepEqual(realErrors(errors), [], value);
  }
});

test('closing the history returns focus to what opened it, and a click outside closes it', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=Zawrs');
  await waitFor(() => panelOpen(d));
  const chip = [...d.window.document.querySelectorAll('#detail-panel button')].find((b) =>
    /^Linux /.test(b.textContent.trim()),
  );
  chip.focus();
  chip.click();
  await waitFor(() => historyDialog(d));
  escapeOnWindow(d);
  await waitFor(() => !historyDialog(d));
  assert.equal(d.window.document.activeElement, chip, 'focus should return to the Linux chip');

  chip.click();
  await waitFor(() => historyDialog(d));
  const layer = historyDialog(d).parentElement; // the full-screen layer around the card
  layer.dispatchEvent(new d.window.MouseEvent('click', { bubbles: true }));
  await waitFor(() => !historyDialog(d));
  assert.equal(historyDialog(d), null, 'a click outside the card closes the dialog');
});

test('the Linux chip opens the history, and the address bar follows', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=Zawrs');
  await waitFor(() => panelOpen(d));
  const chip = [...d.window.document.querySelectorAll('#detail-panel button')].find((b) =>
    /^Linux /.test(b.textContent.trim()),
  );
  assert.ok(chip, 'the Linux chip should be a button for an extension with a history');
  chip.click();
  await waitFor(() => historyDialog(d));
  assert.ok(historyDialog(d));
  assert.equal(query(d).get('history'), 'linux');
});

test('the QEMU chip opens the QEMU history, and the dialog switches between projects (#700)', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zawrs');
  await waitFor(() => panelOpen(d));
  const panel = d.window.document.getElementById('detail-panel');
  // Each project's path is in its chip's tooltip, not on a line of its own (#742).
  assert.doesNotMatch(panel.textContent, /First (Linux|QEMU) patch/);
  assert.equal(panel.querySelector('button[aria-label="View the QEMU history"]'), null);
  const chip = [...panel.querySelectorAll('button')].find((b) =>
    /^QEMU /.test(b.textContent.trim()),
  );
  assert.ok(chip, 'the QEMU chip should be a button for an extension with a QEMU history');
  assert.match(chip.title, /Upstream: First QEMU patch \d{4}-\d{2}/);
  const linux = [...panel.querySelectorAll('button')].find((b) =>
    /^Linux /.test(b.textContent.trim()),
  );
  assert.match(linux.title, /Upstream: First Linux patch/);
  chip.focus();
  chip.click();
  await waitFor(() => historyDialog(d));
  const title = () => d.window.document.getElementById('history-title').textContent;
  assert.match(title(), /Upstream history · QEMU/);
  assert.equal(query(d).get('history'), 'qemu');
  const radio = (name) =>
    [...historyDialog(d).querySelectorAll('[role="radio"]')].find((b) => b.textContent === name);
  assert.equal(radio('QEMU').getAttribute('aria-checked'), 'true');
  radio('Linux').click();
  await waitFor(() => /· Linux/.test(title()));
  assert.match(title(), /Upstream history · Linux/);
  assert.equal(query(d).get('history'), 'linux', 'the address bar follows the switch');
  escapeOnWindow(d);
  await waitFor(() => !historyDialog(d));
  // A boolean, not the elements: a failing assert would print a whole jsdom tree.
  assert.ok(d.window.document.activeElement === chip, 'focus should return to the QEMU chip');
  assert.deepEqual(realErrors(errors), []);
});

test('?history=qemu opens the QEMU history, and an experimental switch says so', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Svukte&history=qemu');
  await waitFor(() => historyDialog(d));
  assert.match(d.window.document.getElementById('history-title').textContent, /QEMU/);
  const chip = [...d.window.document.querySelectorAll('#detail-panel button')].find((b) =>
    /^QEMU /.test(b.textContent.trim()),
  );
  assert.match(chip.title, /still experimental \(x-\)/);
  assert.deepEqual(realErrors(errors), []);
});

test('an extension with a history but no chips keeps its Upstream lines', async () => {
  // Sv39 has no -march token, so no chip can carry its history.
  const { dom: d } = await mountAt('https://example.test/?ext=Sv39');
  await waitFor(() => panelOpen(d));
  const panel = d.window.document.getElementById('detail-panel');
  await waitFor(() => panel.querySelector('button[aria-label^="View the "]'));
  assert.ok(panel.querySelector('button[aria-label^="View the "]'));
});

test("a bundle's QEMU and Linux chips say what their own history counts (#742)", async () => {
  // B: QEMU emulated Zba, Zbb and Zbs from 7.0, but its own `b` switch came
  // later; the tooltip carries both, so the chip and the history agree.
  const { dom: d } = await mountAt('https://example.test/?ext=B');
  await waitFor(() => panelOpen(d));
  const chip = (name) =>
    [...d.window.document.querySelectorAll('#detail-panel button')].find((b) =>
      new RegExp(`^${name} `).test(b.textContent.trim()),
    );
  await waitFor(() => chip('QEMU'));
  assert.match(
    chip('QEMU').title,
    /QEMU 7\.0 and later.*Upstream: First QEMU patch .*until QEMU 9\.1/,
  );
  assert.match(chip('Linux').title, /Upstream: Detected through Zba \(6\.5\), Zbb \(6\.3\)/);
});

test('a bundle steps through its parts with the arrow keys', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=B&history=linux');
  await waitFor(() => historyDialog(d));
  const title = () => d.window.document.getElementById('history-title').textContent;
  const nav = () => d.window.document.querySelector('nav[aria-label="B parts"]');
  assert.ok(nav(), 'a bundle should have Previous and Next');
  assert.match(nav().textContent, /1 of 4/);
  const step = (key) =>
    d.window.dispatchEvent(new d.window.KeyboardEvent('keydown', { key, bubbles: true }));
  step('ArrowRight');
  await waitFor(() => /Zba/.test(title()));
  assert.match(title(), /B›Zba/, 'the title keeps the way back to B');
  step('ArrowRight');
  step('ArrowRight');
  step('ArrowRight');
  await waitFor(() => /Zbs/.test(title()));
  assert.match(nav().textContent, /4 of 4/, 'the last part stops there');
  step('ArrowLeft');
  await waitFor(() => /Zbb/.test(title()));
  assert.match(title(), /Zbb/);
});

/**
 * Runs the lazy chunks webpack asked for. It loads a chunk by adding a
 * <script src>, which jsdom here does not execute; the chunk only calls
 * webpackChunk.push, so evaluating the built file is what a browser would do.
 */
async function loadLazyChunks(d) {
  const done = new Set();
  for (let round = 0; round < 20; round += 1) {
    const scripts = [...d.window.document.querySelectorAll('script[src]')]
      .map((s) => s.getAttribute('src'))
      .filter(
        (src) =>
          // webpack's own lazy chunks, served from the page's origin and built
          // into dist/; not kapa's widget, nor the main bundle
          new d.window.URL(src, d.window.location.href).origin === d.window.location.origin &&
          /^\d+\.bundle\.js$/.test(path.basename(src)) &&
          fs.existsSync(path.join(dist, path.basename(src))) &&
          !done.has(src),
      );
    for (const src of scripts) {
      done.add(src);
      d.window.eval(fs.readFileSync(path.join(dist, path.basename(src)), 'utf8'));
    }
    if (!scripts.length && done.size) return done.size;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return done.size;
}

test('the history body renders from the real data: stats, timeline, people and a cited summary', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zawrs&history=linux');
  await waitFor(() => historyDialog(d));
  assert.ok((await loadLazyChunks(d)) >= 1, 'the history chunk was never requested');
  await waitFor(() => /TIMELINE|Timeline/.test(historyDialog(d)?.textContent ?? ''));
  const dialog = historyDialog(d);
  const text = dialog.textContent;
  assert.match(text, /Linux 6\.11/, 'the release');
  assert.match(text, /first release with it/);
  assert.match(text, /first patch to Linux 6\.11/, 'the duration ends at the release that counts');
  assert.match(text, /found on linux-riscv/, 'the count claims what was found, not completeness');
  assert.match(text, /Applied by /, 'the applied row of the timeline');
  assert.match(text, /Andrew Jones/, 'a series author');
  assert.ok(dialog.querySelector('svg[role="img"]'), 'the Progression chart');
  // The timeline's own version links, not the summary's citations.
  const historyData = JSON.parse(
    fs.readFileSync(path.join(here, '..', 'src', 'upstream-history.json'), 'utf8'),
  );
  const zawrs = historyData.series[historyData.extensions.Zawrs.series];
  const versionLinks = [...dialog.querySelectorAll('ol a.font-mono')].map((a) =>
    a.getAttribute('href'),
  );
  assert.deepEqual(
    versionLinks.slice(0, zawrs.versions.length),
    zawrs.versions.map((v) => v.href),
    'each version links to its own lore thread',
  );
  assert.match(text, /AI summary/);
  assert.doesNotMatch(text, /Claude Haiku/, 'the header does not name the model');
  const citations = [...dialog.querySelectorAll('sup a[href^="https://lore.kernel.org/all/"]')];
  assert.ok(citations.length >= 2, 'the summary links its citations to the messages');
  assert.doesNotMatch(text, /Could not load the history/);
  assert.deepEqual(realErrors(errors), [], 'console errors while rendering the history');
});

test('a bundle lists its parts, and extensions that landed together point at each other', async () => {
  const bundle = await mountAt('https://example.test/?ext=B&history=linux');
  await waitFor(() => historyDialog(bundle.dom));
  await loadLazyChunks(bundle.dom);
  await waitFor(() =>
    /detects B through its parts/.test(historyDialog(bundle.dom)?.textContent ?? ''),
  );
  const text = historyDialog(bundle.dom).textContent;
  assert.match(text, /available once all of them are: Linux 6\.5/, 'complete with its last part');
  for (const part of ['Zba', 'Zbb', 'Zbs']) assert.match(text, new RegExp(part));
  assert.deepEqual(realErrors(bundle.errors), []);

  const pair = await mountAt('https://example.test/?ext=Zicfiss&history=linux');
  await waitFor(() => historyDialog(pair.dom));
  await loadLazyChunks(pair.dom);
  await waitFor(() =>
    /Landed in the same commit as/.test(historyDialog(pair.dom)?.textContent ?? ''),
  );
  const other = [...historyDialog(pair.dom).querySelectorAll('button')].find(
    (b) => b.textContent.trim() === 'Zicfilp',
  );
  assert.ok(other, 'Zicfiss should offer Zicfilp');
  other.click();
  await waitFor(() =>
    /Zicfiss›Zicfilp|Zicfiss.*Zicfilp/.test(
      pair.dom.window.document.getElementById('history-title').textContent,
    ),
  );
  assert.match(pair.dom.window.document.getElementById('history-title').textContent, /Zicfilp/);
  assert.deepEqual(realErrors(pair.errors), []);
});

test('an extension Linux does not support shows the series in review for it', async () => {
  const historyData = JSON.parse(
    fs.readFileSync(path.join(here, '..', 'src', 'upstream-history.json'), 'utf8'),
  );
  // One with earlier attempts, so the timeline names the series' state.
  const [id, p] = Object.entries(historyData.pending)
    .filter(([, x]) => !x.merged)
    .sort(([, a], [, b]) => b.earlier.length - a.earlier.length)[0];
  const { dom: d, errors } = await mountAt(`https://example.test/?ext=${id}&history=linux`);
  await waitFor(() => historyDialog(d));
  await loadLazyChunks(d);
  await waitFor(() => /Not in Linux yet/.test(historyDialog(d)?.textContent ?? ''));
  const text = historyDialog(d).textContent;
  assert.match(text, /Not in Linux yet/, 'the banner says it has not landed');
  assert.match(text, /last posted/);
  assert.doesNotMatch(text, /Applied by|Released in Linux/, 'no applied or released rows');
  if (p.earlier.length) {
    assert.match(text, /The series in review: /);
    assert.doesNotMatch(text, /The series that landed/);
  }
  assert.ok(text.includes(p.authors[0]), 'the series author');
  assert.ok(historyDialog(d).querySelector('svg[role="img"]'), 'the Progression lane');
  assert.deepEqual(realErrors(errors), []);
});

test('an extension merged before a release shows it applied, not in review', async () => {
  const historyData = JSON.parse(
    fs.readFileSync(path.join(here, '..', 'src', 'upstream-history.json'), 'utf8'),
  );
  const found = Object.entries(historyData.pending).find(([, x]) => x.merged);
  if (!found) return; // nothing is between merge and release this week
  const [id, p] = found;
  const { dom: d, errors } = await mountAt(`https://example.test/?ext=${id}&history=linux`);
  await waitFor(() => historyDialog(d));
  await loadLazyChunks(d);
  await waitFor(() => /Merged on/.test(historyDialog(d)?.textContent ?? ''));
  const dialog = historyDialog(d);
  assert.match(dialog.textContent, /Merged, not in a Linux release yet/, 'the applied row');
  assert.doesNotMatch(dialog.textContent, /Not in Linux yet|still in review/);
  assert.ok(dialog.textContent.includes(p.merged.commit));
  const label = dialog.querySelector('svg[role="img"]').getAttribute('aria-label');
  assert.match(label, /not in a release yet/);
  assert.doesNotMatch(dialog.textContent, /Linux release(?! yet)/, 'no release in the legend');
  assert.deepEqual(realErrors(errors), []);
});

test('Clang and GCC chips open LLVM and GCC histories and switch between all four projects (#841)', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zawrs');
  await waitFor(() => panelOpen(d));
  const panel = d.window.document.getElementById('detail-panel');
  const chip = (name) =>
    [...panel.querySelectorAll('button')].find((b) =>
      new RegExp(`^${name} `).test(b.textContent.trim()),
    );
  const gccChip = chip('GCC');
  const clangChip = chip('Clang');
  assert.ok(gccChip, 'the GCC chip should open its upstream history');
  assert.ok(clangChip, 'the Clang chip should open the LLVM upstream history');
  assert.match(gccChip.title, /Upstream: First GCC patch \d{4}-\d{2}/);
  assert.match(
    clangChip.title,
    /Upstream: First LLVM patch \d{4}-\d{2}.*experimental until LLVM 17/,
  );
  assert.doesNotMatch(clangChip.title, /experimental \(x-\)/);

  gccChip.focus();
  gccChip.click();
  await waitFor(() => historyDialog(d));
  const title = () => d.window.document.getElementById('history-title').textContent;
  assert.match(title(), /Upstream history · GCC/);
  assert.equal(query(d).get('history'), 'gcc');
  const radio = (name) =>
    [...historyDialog(d).querySelectorAll('[role="radio"]')].find((b) => b.textContent === name);
  for (const name of ['Linux', 'QEMU', 'GCC', 'LLVM']) {
    assert.ok(radio(name), `${name} missing from project switch`);
  }
  assert.equal(radio('GCC').getAttribute('aria-checked'), 'true');

  radio('LLVM').click();
  await waitFor(() => /· LLVM/.test(title()));
  assert.match(title(), /Upstream history · LLVM/);
  assert.equal(query(d).get('history'), 'llvm');
  escapeOnWindow(d);
  await waitFor(() => !historyDialog(d));
  assert.ok(d.window.document.activeElement === gccChip, 'focus should return to the GCC chip');
  assert.deepEqual(realErrors(errors), []);
  d.window.close();
});

test('GCC and LLVM histories show collected facts without committed AI summaries (#841)', async () => {
  const gccData = JSON.parse(
    fs.readFileSync(path.join(here, '..', 'src', 'upstream-history-gcc.json'), 'utf8'),
  );
  const llvmData = JSON.parse(
    fs.readFileSync(path.join(here, '..', 'src', 'upstream-history-llvm.json'), 'utf8'),
  );

  // Landed GCC history: facts + links only, no committed AI summary.
  const gcc = await mountAt('https://example.test/?ext=Zawrs&history=gcc');
  await waitFor(() => historyDialog(gcc.dom));
  await loadLazyChunks(gcc.dom);
  await waitFor(() => /TIMELINE|Timeline/.test(historyDialog(gcc.dom)?.textContent ?? ''));
  const gccDialog = historyDialog(gcc.dom);
  const gccText = gccDialog.textContent;
  const zawrsGcc = gccData.series[gccData.extensions.Zawrs.series];
  assert.match(gccText, /GCC 13/);
  assert.match(gccText, /found on gcc-patches/);
  assert.match(gccText, /Christoph/);
  assert.match(gccText, /Applied by Philipp Tomsich/);
  assert.doesNotMatch(gccText, /AI summary|cited messages|written by an AI model|No summary/);
  assert.ok(!gccText.includes(zawrsGcc.ai.summary.slice(0, 60)), 'GCC summary must not appear');
  const gccLinks = [...gccDialog.querySelectorAll('ol a.font-mono')].map((a) =>
    a.getAttribute('href'),
  );
  assert.deepEqual(
    gccLinks.slice(0, zawrsGcc.versions.length),
    zawrsGcc.versions.map((v) => v.href),
  );

  // Switch to graduated LLVM history: facts + links + non-QEMU experimental wording, no AI summary.
  const llvmRadio = [...gccDialog.querySelectorAll('[role="radio"]')].find(
    (b) => b.textContent === 'LLVM',
  );
  llvmRadio.click();
  await loadLazyChunks(gcc.dom);
  await waitFor(() => /found on Phabricator/.test(historyDialog(gcc.dom)?.textContent ?? ''));
  const llvmDialog = historyDialog(gcc.dom);
  const llvmText = llvmDialog.textContent;
  const zawrsLlvm = llvmData.series[llvmData.extensions.Zawrs.series];
  assert.match(llvmText, /LLVM 17/);
  assert.match(llvmText, /Experimental in 16/);
  assert.match(llvmText, /found on Phabricator/);
  assert.match(llvmText, /Philip Reames/);
  assert.match(llvmText, /Graduated from experimental/);
  assert.match(llvmText, /Released as non-experimental in LLVM 17/);
  assert.doesNotMatch(
    llvmText,
    /x- switch|plain switch|AI summary|cited messages|written by an AI model|No summary/,
  );
  assert.ok(!llvmText.includes(zawrsLlvm.ai.summary.slice(0, 60)), 'LLVM summary must not appear');
  const llvmLinks = [...llvmDialog.querySelectorAll('ol a.font-mono')].map((a) =>
    a.getAttribute('href'),
  );
  assert.deepEqual(
    llvmLinks.slice(0, zawrsLlvm.versions.length),
    zawrsLlvm.versions.map((v) => v.href),
  );
  assert.deepEqual(realErrors(gcc.errors), []);
  gcc.dom.window.close();

  // Pending merged GCC history also hides its committed AI summary.
  const gccPending = await mountAt('https://example.test/?ext=Sdext&history=gcc');
  await waitFor(() => historyDialog(gccPending.dom));
  await loadLazyChunks(gccPending.dom);
  await waitFor(() => /Merged on /.test(historyDialog(gccPending.dom)?.textContent ?? ''));
  const pendingText = historyDialog(gccPending.dom).textContent;
  assert.match(pendingText, /Merged on 2026-12-11/);
  assert.match(pendingText, /gcc-patches/);
  assert.doesNotMatch(pendingText, /AI summary|cited messages|written by an AI model|No summary/);
  assert.ok(!pendingText.includes(gccData.pending.Sdext.ai.summary.slice(0, 60)));
  assert.deepEqual(realErrors(gccPending.errors), []);
  gccPending.dom.window.close();

  // Still-experimental LLVM extension without -march chips keeps an Upstream line and GitHub source.
  const llvmP = await mountAt('https://example.test/?ext=P&history=llvm');
  await waitFor(() => historyDialog(llvmP.dom));
  await loadLazyChunks(llvmP.dom);
  await waitFor(() => /TIMELINE|Timeline/.test(historyDialog(llvmP.dom)?.textContent ?? ''));
  const pPanel = llvmP.dom.window.document.getElementById('detail-panel');
  assert.ok(pPanel.querySelector('button[aria-label="View the LLVM history"]'));
  const pText = historyDialog(llvmP.dom).textContent;
  assert.match(pText, /since LLVM 21/);
  assert.doesNotMatch(pText, /enable with|Applied by\s+·|AI summary|written by an AI model/);
  assert.match(pText, /found on GitHub/);
  assert.deepEqual(realErrors(llvmP.errors), []);
  llvmP.dom.window.close();
});

const pasteSearch = (d, text) => {
  const input = d.window.document.querySelector('input[type="search"]');
  const setValue = Object.getOwnPropertyDescriptor(
    d.window.HTMLInputElement.prototype,
    'value',
  ).set;
  setValue.call(input, text);
  input.dispatchEvent(new d.window.Event('input', { bubbles: true }));
};
const selectedCsr = (d) =>
  d.window.document
    .querySelector('#detail-panel section[aria-label$=" CSR details"]')
    ?.getAttribute('aria-label')
    .replace(/ CSR details$/, '')
    .toUpperCase();

test('after a search, the standard and compressed equivalents open', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/');
  const open = (tooltip) =>
    [...d.window.document.querySelectorAll('#detail-panel button')]
      .filter((el) => el.getAttribute('data-tooltip') === tooltip)
      .at(-1)
      .click();
  const at = () => `${query(d).get('ext')} ${query(d).get('insn')}`;

  pasteSearch(d, 'c.addi');
  await waitFor(() => at() === 'C C.ADDI');
  assert.equal(at(), 'C C.ADDI');
  open('Open standard instruction details');
  await waitFor(() => at() === 'RV32I ADDI');
  assert.equal(at(), 'RV32I ADDI', 'the standard equivalent should open');
  assert.equal(d.window.document.querySelector('input[type="search"]').value, '');

  pasteSearch(d, 'addw');
  await waitFor(() => at() === 'RV64I ADDW');
  open('Open C.ADDW details');
  await waitFor(() => at() === 'C C.ADDW');
  assert.equal(at(), 'C C.ADDW', 'the compressed equivalent should open');
  assert.deepEqual(realErrors(errors), []);
});

test('Zcd, Zcf, Zcb and Zicfiss instructions link to their standard equivalents (#768)', async () => {
  const tooltips = (d) =>
    [...d.window.document.querySelectorAll('#detail-panel button')].map((el) =>
      el.getAttribute('data-tooltip'),
    );
  for (const [ext, insn, compressed] of [
    ['D', 'FLD', ['C.FLD', 'C.FLDSP']],
    ['D', 'FSD', ['C.FSD', 'C.FSDSP']],
    ['F', 'FLW', ['C.FLW', 'C.FLWSP']],
    ['F', 'FSW', ['C.FSW', 'C.FSWSP']],
    ['RV32I', 'LBU', ['C.LBU']],
    ['RV32I', 'LH', ['C.LH']],
    ['RV32I', 'LHU', ['C.LHU']],
    ['RV32I', 'SB', ['C.SB']],
    ['RV32I', 'SH', ['C.SH']],
    ['Zicfiss', 'SSPUSH', ['C.SSPUSH']],
    ['Zicfiss', 'SSPOPCHK', ['C.SSPOPCHK']],
  ]) {
    const { dom: d, errors } = await mountAt(`https://example.test/?ext=${ext}&insn=${insn}`);
    await waitFor(() => tooltips(d).includes(`Open ${compressed[0]} details`));
    for (const c of compressed) {
      assert.ok(tooltips(d).includes(`Open ${c} details`), `${insn} should list ${c}`);
    }
    assert.deepEqual(realErrors(errors), []);
  }

  const { dom: d, errors } = await mountAt('https://example.test/?ext=Zcd&insn=C.FLD');
  const at = () => `${query(d).get('ext')} ${query(d).get('insn')}`;
  await waitFor(() => tooltips(d).includes('Open standard instruction details'));
  [...d.window.document.querySelectorAll('#detail-panel button')]
    .filter((el) => el.getAttribute('data-tooltip') === 'Open standard instruction details')
    .at(-1)
    .click();
  await waitFor(() => at() === 'D FLD');
  assert.equal(at(), 'D FLD', 'C.FLD should open its standard equivalent');
  assert.deepEqual(realErrors(errors), []);
});

test('pasting "vector" opens V, with no register selected', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/');
  pasteSearch(d, 'vector');
  await waitFor(() => panelExt(d) === 'V' && query(d).get('ext') === 'V');
  assert.equal(panelExt(d), 'V', 'the details panel should open V');
  assert.equal(query(d).get('ext'), 'V', 'the address bar should carry ?ext=V');
  assert.equal(selectedCsr(d), undefined, 'no register should be selected');
  assert.deepEqual(realErrors(errors), [], 'console errors while searching');
});

test('pasting "counter" does not open H', async () => {
  const { dom: d } = await mountAt('https://example.test/');
  pasteSearch(d, 'counter');
  await waitFor(() => panelExt(d) !== undefined);
  assert.ok(panelExt(d), 'the search should open an extension');
  assert.notEqual(panelExt(d), 'H', 'a register description should not decide the extension');
  assert.equal(selectedCsr(d), undefined, 'no register should be selected');
});

test('pasting "mstatus" still opens the MSTATUS register', async () => {
  const { dom: d } = await mountAt('https://example.test/');
  pasteSearch(d, 'mstatus');
  await waitFor(() => selectedCsr(d) === 'MSTATUS' && query(d).get('ext') === 'Sm');
  assert.equal(selectedCsr(d), 'MSTATUS', 'the MSTATUS register details should open');
  assert.equal(query(d).has('insn'), false, 'no instruction should be selected');
});

test('pasting "Zba" still opens Zba', async () => {
  const { dom: d } = await mountAt('https://example.test/');
  pasteSearch(d, 'Zba');
  await waitFor(() => panelExt(d) === 'Zba' && query(d).get('ext') === 'Zba');
  assert.equal(panelExt(d), 'Zba');
  assert.equal(query(d).get('ext'), 'Zba');
  assert.equal(query(d).has('insn'), false, 'no instruction should be selected');
});

test('an exact id search closes the instruction that was open', async () => {
  const { dom: d } = await mountAt('https://example.test/?ext=RV32I&insn=ADD');
  await waitFor(() => query(d).get('insn') === 'ADD');
  pasteSearch(d, 'Zba');
  await waitFor(() => panelExt(d) === 'Zba' && query(d).get('ext') === 'Zba');
  assert.equal(panelExt(d), 'Zba');
  assert.equal(query(d).get('ext'), 'Zba');
  assert.equal(query(d).has('insn'), false, 'the open instruction should be closed');
});

const SANDBOX_KEY = 'riscv-landscape-sandbox';
const seededSandbox = {
  [SANDBOX_KEY]: JSON.stringify([
    {
      id: 'Xext1',
      opcode: 0x0b,
      instructions: [
        {
          mnemonic: 'XQWOP',
          encoding: '0000000----------000-----0001011',
          match: '0x0000000b',
          mask: '0xfe00707f',
          format: 'R',
        },
      ],
    },
  ]),
};
const tileClasses = (d, id) => d.window.document.getElementById(`ext-${id}`)?.classList;

test('pasting "Xext1" opens the sandbox extension and highlights its tile', async () => {
  const { dom: d, errors } = await mountAt('https://example.test/', { storage: seededSandbox });
  assert.ok(tileClasses(d, 'Xext1'), 'the sandbox tile should render');
  pasteSearch(d, 'Xext1');
  await waitFor(() => panelExt(d) === 'Xext1' && query(d).get('ext') === 'Xext1');
  assert.equal(panelExt(d), 'Xext1', 'the details panel should open Xext1');
  assert.equal(query(d).get('ext'), 'Xext1', 'the address bar should carry ?ext=Xext1');
  assert.equal(query(d).has('insn'), false, 'no instruction should be selected');
  assert.ok(tileClasses(d, 'Xext1').contains('ext-tile-active'), 'the Xext1 tile should be marked');
  assert.deepEqual(realErrors(errors), [], 'console errors while searching');
});

test('pasting a sandbox mnemonic opens its extension', async () => {
  const { dom: d } = await mountAt('https://example.test/', { storage: seededSandbox });
  pasteSearch(d, 'XQWOP');
  await waitFor(() => panelExt(d) === 'Xext1' && query(d).get('ext') === 'Xext1');
  assert.equal(panelExt(d), 'Xext1', 'the details panel should open Xext1');
  assert.equal(query(d).get('ext'), 'Xext1');
});

test('with a sandbox extension saved, pasting "Zba" still opens Zba', async () => {
  const { dom: d } = await mountAt('https://example.test/', { storage: seededSandbox });
  pasteSearch(d, 'Zba');
  await waitFor(() => panelExt(d) === 'Zba' && query(d).get('ext') === 'Zba');
  assert.equal(panelExt(d), 'Zba');
  assert.equal(query(d).get('ext'), 'Zba');
  assert.ok(!tileClasses(d, 'Xext1').contains('ext-tile-highlighted'));
});

test('a sandbox tile is highlighted when it matches but another extension opens', async () => {
  const { dom: d } = await mountAt('https://example.test/', { storage: seededSandbox });
  pasteSearch(d, 'V');
  await waitFor(() => panelExt(d) === 'V' && query(d).get('ext') === 'V');
  assert.equal(panelExt(d), 'V', 'the details panel should open V');
  assert.ok(
    tileClasses(d, 'Xext1').contains('ext-tile-highlighted'),
    'the Xext1 tile should be highlighted as a search match',
  );
});
