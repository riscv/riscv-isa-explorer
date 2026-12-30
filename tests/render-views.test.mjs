/**
 * Every view opens, and opens with its parts in place.
 *
 * render-smoke.test.mjs answers "did the page come up". This answers it for
 * each screen behind a click: the extension details panel, the instruction and
 * CSR details inside it, the Evolution dialog with both charts, the Encoding
 * Map, the Extension Sandbox, the About dialog and the builder. Several of them
 * are lazy-loaded chunks, which the smoke harness never loads (it evaluates
 * bundle.js alone), so until this file the Encoding Map, the builder and the
 * Evolution charts had never been rendered by any test.
 *
 * Same contract as the smoke test: the real built bundle in jsdom, shallow
 * assertions that the view rendered its key parts, and no console errors.
 */
import { test as nodeTest, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { backupFile } from '../src/paramLog.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, '..', 'dist');
const missingBuild = !fs.existsSync(path.join(dist, 'bundle.js'));
const test = missingBuild
  ? (name, fn) => nodeTest(name, { skip: 'dist/bundle.js is missing' }, fn)
  : nodeTest;

if (missingBuild) {
  nodeTest('the built bundle is present', () => {
    assert.fail('dist/bundle.js is missing — run `npm run build` first, then the tests');
  });
}

const mounted = [];

after(() => {
  for (const win of mounted) win.window.close();
});

/*
 * Mounts the bundle and serves its lazy chunks. webpack loads a chunk by
 * appending <script src="NNN.bundle.js"> to <head> and waiting for its load
 * event; jsdom fetches nothing here, so the append is intercepted, the file
 * read from dist/ and evaluated, and load fired, which is what a browser does.
 */
async function mount(url) {
  assert.ok(
    fs.existsSync(path.join(dist, 'bundle.js')),
    'dist/bundle.js is missing — run `npm run build` first',
  );
  const dom = new JSDOM(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url,
  });
  const { window } = dom;
  const errors = [];
  window.console.error = (...args) => errors.push(args.join(' '));
  window.Element.prototype.scrollIntoView = () => {};
  window.Element.prototype.scrollTo = () => {};
  window.matchMedia ??= () => ({
    matches: false,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
  });
  const append = window.HTMLHeadElement.prototype.appendChild;
  window.HTMLHeadElement.prototype.appendChild = function appendChild(node) {
    const chunk = node?.tagName === 'SCRIPT' && node.src?.match(/([^/]+\.bundle\.js)$/)?.[1];
    if (!chunk) return append.call(this, node);
    window.eval(fs.readFileSync(path.join(dist, chunk), 'utf8'));
    setTimeout(() => node.onload?.({ type: 'load', target: node }), 0);
    return node;
  };
  window.eval(fs.readFileSync(path.join(dist, 'bundle.js'), 'utf8'));
  mounted.push(dom);
  await waitFor(() => window.document.querySelector('[id^="ext-"]'));
  // An ?ext= link focuses its tile on a short timer after mount. Let it land
  // first: on a slow runner it otherwise fires mid-test and takes the focus a
  // test is checking (CI caught exactly that).
  if (new URL(url).searchParams.has('ext')) {
    await waitFor(() => window.document.activeElement?.classList?.contains('ext-tile-primary'));
  }
  return { window, document: window.document, errors };
}

async function waitFor(find, timeout = 5000) {
  const start = Date.now();
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() - start > timeout) return null;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const button = (root, text) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
const byLabel = (root, label) => root.querySelector(`[aria-label="${label}"]`);
const noErrors = (errors) => assert.deepEqual(errors, [], `console errors:\n${errors.join('\n')}`);

test('the extension details panel shows the name, status, spec link and toolchain rows', async () => {
  const { document, errors } = await mount('https://example.test/?ext=Zvbb');
  const panel = await waitFor(() => document.querySelector('#detail-panel .riscv-spec-link'));
  assert.ok(panel, 'Read Online link missing');
  const detail = document.querySelector('#detail-panel');
  assert.match(detail.textContent, /Zvbb/);
  assert.match(detail.textContent, /Ratified/i);
  const heading = [...detail.querySelectorAll('h3')].find((h) =>
    /Toolchain support/i.test(h.textContent),
  );
  assert.ok(heading, 'toolchain section missing');
  // A tool with an upstream history (Linux, for Zvbb) is a button that opens it.
  const chips = [...heading.parentElement.querySelectorAll('span[title], button')].map((c) =>
    c.textContent.trim(),
  );
  for (const tool of ['Clang', 'GCC', 'binutils', 'QEMU', 'Linux']) {
    assert.ok(
      chips.some((c) => c.startsWith(tool)),
      `${tool} chip missing: ${chips}`,
    );
  }
  noErrors(errors);
});

test('picking an instruction shows its details, references and encoding, and Close returns', async () => {
  const { document, errors } = await mount('https://example.test/?ext=F');
  const chip = await waitFor(() => button(document.querySelector('#detail-panel'), 'FCVT.L.S'));
  assert.ok(chip, 'FCVT.L.S chip missing');
  chip.click();
  const details = await waitFor(() =>
    document.querySelector('[aria-label^="Instruction details"]'),
  );
  assert.ok(details, 'instruction details did not open');
  assert.equal(document.activeElement, details, 'focus did not move to the details');
  const links = [...details.querySelectorAll('a')].map((a) => a.textContent.trim());
  for (const name of ['Sail', 'Spike']) assert.ok(links.includes(name), `${name} link missing`);
  assert.match(details.textContent, /Implementations and tests/);
  assert.match(details.textContent, /ACT/);
  assert.ok(details.querySelector('svg, [class*="encoding"], table'), 'encoding diagram missing');
  // Three titled sections, each a real heading, with jump links that move focus.
  const headings = [...details.querySelectorAll('section h4')].map((h) => h.textContent.trim());
  assert.deepEqual(headings, ['Write it', 'Encoding', 'Implementations and tests']);
  button(details.querySelector('nav'), 'Encoding').click();
  assert.equal(document.activeElement?.id, 'insn-encoding', 'the jump link did not move focus');
  button(details, 'Close').click();
  await waitFor(() => !document.querySelector('[aria-label^="Instruction details"]'));
  // Waited for, not read at once: on a slow runner the re-render that removes
  // the details can land after the click returns.
  await waitFor(() => document.activeElement?.textContent.trim() === 'F');
  assert.equal(
    document.activeElement?.textContent.trim(),
    'F',
    `focus did not return to the name; it is on ${document.activeElement?.outerHTML.slice(0, 160)}`,
  );
  noErrors(errors);
});

const profileStatus = (root) =>
  [...root.querySelectorAll('div')]
    .map((d) => d.textContent.trim())
    .find((t) => /^(Not required|Required|Mandatory|Implied|Optional) in /.test(t));

test('the details panel and expanded view say how a highlighted profile includes the extension', async () => {
  const expected = {
    Zba: 'Mandatory in RVA23',
    Zca: 'Implied in RVA23 by C, Zcb, Zcmop',
    Zfh: 'Optional in RVA23',
    Zfinx: 'Not required in RVA23',
  };
  const shown = {};
  for (const id of Object.keys(expected)) {
    const { document, errors } = await mount(`https://example.test/?profile=RVA23&ext=${id}`);
    const detail = await waitFor(() => document.querySelector('#detail-panel'));
    shown[id] = profileStatus(detail);
    noErrors(errors);
  }
  assert.deepEqual(shown, expected, 'details panel');

  const sm = await mount('https://example.test/?profile=RVA23&ext=Sm');
  const smDetail = await waitFor(() => sm.document.querySelector('#detail-panel'));
  const smRow = [...smDetail.querySelectorAll('div')].find((d) =>
    /^Implied in RVA23 by /.test(d.textContent.trim()),
  );
  assert.ok(smRow, 'Sm status row missing');
  const sentence = [...smRow.childNodes].filter(
    (n) =>
      !(n.nodeType === 1 && n.classList.contains('rounded-full')) &&
      !(n.nodeType === 3 && !n.textContent.trim()),
  );
  assert.equal(sentence.length, 1, 'Sm status sentence is split into several children');
  assert.equal(sentence[0].nodeType, 1, 'Sm status sentence is not an element');
  assert.match(sentence[0].textContent, /^Implied in RVA23 by /);
  assert.equal(sentence[0].textContent.trim(), smRow.textContent.trim());
  noErrors(sm.errors);

  const { document, errors } = await mount('https://example.test/?profile=RVA23&ext=Zca');
  const chip = await waitFor(() => button(document.querySelector('#detail-panel'), 'C.ADDI'));
  assert.ok(chip, 'C.ADDI chip missing');
  chip.click();
  const expand = await waitFor(() => byLabel(document, 'Expand instruction details to full view'));
  assert.ok(expand, 'Expand button missing');
  expand.click();
  const dialog = await waitFor(() =>
    document.querySelector('[aria-labelledby="instr-expand-title"]'),
  );
  assert.ok(dialog, 'expanded view did not open');
  assert.equal(profileStatus(dialog), 'Implied in RVA23 by C, Zcb, Zcmop', 'expanded view for Zca');
  noErrors(errors);
});

test('an RV32 width row is written with its base mnemonic', async () => {
  // Zilsd lists only LD.RV32 and SD.RV32; the syntax is UDB's ld.
  const { document, errors } = await mount('https://example.test/?ext=Zilsd');
  const chip = await waitFor(() => button(document.querySelector('#detail-panel'), 'LD.RV32'));
  assert.ok(chip, 'LD.RV32 chip missing');
  chip.click();
  const details = await waitFor(() =>
    document.querySelector('[aria-label="Instruction details: LD.RV32"]'),
  );
  assert.ok(details, 'LD.RV32 details did not open');
  const write = await waitFor(() => details.querySelector('#insn-write'));
  assert.ok(write, 'Write it section missing');
  assert.match(write.textContent, /ld rd, imm\(rs1\)/);
  assert.match(write.textContent, /ld a0, 16\(a1\)/);
  assert.doesNotMatch(write.textContent, /No assembly syntax/);
  assert.ok(
    [...write.querySelectorAll('a')].some((a) => /Compiler Explorer/.test(a.textContent)),
    'Compiler Explorer link missing',
  );
  noErrors(errors);
});

/*
 * What each width row shows, read against the ISA manual. UDB has one text per
 * mnemonic, and it can describe RV64 only, so a new row, or a text that UDB
 * changes, fails here until someone reads it for that width. A row with no name
 * is in RV64_FORM_TEXT: its UDB text is wrong for RV32.
 */
const RV64_FORM = 'The riscv-unified-db text describes the RV64 form: ';
const WIDTH_ROW_TEXT = {
  'ZEXT.H.RV32': [
    'Zero-extend halfword',
    "Zero-extends the least-significant halfword of the source to XLEN by inserting 0's into all of the bits more significant than 15.",
  ],
  'C.SLLI.RV32': [
    'Shift left logical immediate',
    'Shift the value in xd left by shamt, and store the result back in xd. C.SLLI expands into slli xd, xd, shamt.',
  ],
  'C.SRLI.RV32': [
    'Shift right logical immediate',
    'Shift the value in xd right by shamt, and store the result back in xd. The xd register index should be used as xd+8 (registers x8-x15). C.SRLI expands into srli xd, xd, shamt.',
  ],
  'C.SRAI.RV32': [
    'Shift right arithmetical immediate',
    'Arithmetic shift (the original sign bit is copied into the vacated upper bits) the value in xd right by shamt, and store the result in xd. The xd register index should be used as xd+8 (registers x8-x15). C.SRAI expands into srai xd, xd, shamt.',
  ],
  'C.LD.RV32': [
    'Load double',
    'For RV32, if the Zclsd extension is enabled, this instruction loads a 64-bit value into registers xd and xd+1. It computes an effective address by adding the zero-extended imm, scaled by 8, to the base address in register xs1.',
  ],
  'C.SD.RV32': [
    'Store double',
    'For RV32 with Zclsd extension, store a 64-bit value from the combined values in register pair [xs2, xs2+1] to memory. It computes an effective address by adding the zero-extended offset, scaled by 8, to the base address in register xs1. It expands to sd xs2, offset(xs1).',
  ],
  'LD.RV32': [
    'Load doubleword',
    'For RV32, Loads a 64-bit value into registers xd and xd+1. The effective address is obtained by adding register xs1 to the sign-extended 12-bit offset.',
  ],
  'SD.RV32': ['Store doubleword', 'For RV32, store doubleword from even/odd register pair.'],
  'C.LDSP.RV32': [null, `${RV64_FORM}it calls C.LDSP an RV64C/RV128C-only instruction.`],
  'C.SDSP.RV32': [null, `${RV64_FORM}it names one register, not the RV32 register pair.`],
  'REV8.RV32': ['Byte-reverse register', 'Reverses the order of the bytes in xs1.'],
};

/** Opens an instruction's link and returns the text block of its card and expanded view. */
const openInstruction = async (mnemonic) => {
  const { window, document, errors } = await mount(`https://example.test/?insn=${mnemonic}`);
  const card = await waitFor(() =>
    document.querySelector(`[aria-label="Instruction details: ${mnemonic}"]`),
  );
  assert.ok(card, `${mnemonic} details did not open`);
  byLabel(card, 'Expand instruction details to full view').click();
  const dialog = await waitFor(() =>
    document.querySelector('[aria-labelledby="instr-expand-title"]'),
  );
  assert.ok(dialog, `${mnemonic} expanded view did not open`);
  const views = Object.entries({ card, dialog }).map(([view, root]) => {
    const source = [...root.querySelectorAll('a')].find((a) =>
      /^(?:Source: riscv-unified-db|Unified DB source)$/.test(a.textContent.trim()),
    );
    const block = source?.parentElement;
    return {
      where: `${mnemonic} ${view}`,
      facts: root.textContent,
      name: block?.querySelector('h3, .font-semibold')?.textContent ?? null,
      text: block?.querySelector('p')?.textContent,
      source: source?.href,
    };
  });
  noErrors(errors);
  window.close();
  return views;
};

test('every width row shows a description read for its width, or says why not (#908)', async () => {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(here, '..', 'src', 'riscv_extensions.json'), 'utf8'),
  );
  const rows = Object.values(catalog)
    .flat()
    .flatMap((ext) => Object.keys(ext.instructions || {}))
    .filter((mnemonic) => /\.RV(?:32|64)$/i.test(mnemonic));
  assert.deepEqual([...new Set(rows)].sort(), Object.keys(WIDTH_ROW_TEXT).sort());

  for (const [mnemonic, [name, text]] of Object.entries(WIDTH_ROW_TEXT)) {
    const base = mnemonic.toLowerCase().replace(/\.rv(?:32|64)$/, '');
    for (const view of await openInstruction(mnemonic)) {
      assert.equal(view.name, name, view.where);
      assert.equal(view.text, text, view.where);
      assert.ok(view.source.endsWith(`/${base}.yaml`), `${view.where}: ${view.source}`);
      if (name) assert.doesNotMatch(`${view.name} ${view.text}`, /RV64|RV128/, view.where);
      assert.match(view.facts, /RV32 only/, view.where);
    }
  }
});

test('a width row keeps the constant-time flag, and plain rows are unchanged (#908)', async () => {
  for (const view of await openInstruction('C.SLLI')) {
    assert.equal(view.text, WIDTH_ROW_TEXT['C.SLLI.RV32'][1], view.where);
    assert.match(view.facts, /data-independent timing/, view.where);
    assert.doesNotMatch(view.facts, /RV32 only/, view.where);
  }
  for (const view of await openInstruction('LD')) {
    assert.equal(view.name, 'Load doubleword', view.where);
    assert.equal(
      view.text,
      'For RV64, load 64 bits of data into register xd from an address formed by adding xs1 to a signed offset.',
      view.where,
    );
    assert.doesNotMatch(view.facts, /RV32 only|data-independent timing/, view.where);
  }
  for (const view of await openInstruction('REV8')) {
    assert.equal(view.name, 'Byte-reverse register (RV64 encoding)', view.where);
    assert.equal(view.text, WIDTH_ROW_TEXT['REV8.RV32'][1], view.where);
    assert.doesNotMatch(view.facts, /RV32 only/, view.where);
  }
  for (const view of await openInstruction('C.SLLI.RV32')) {
    assert.match(view.facts, /data-independent timing/, view.where);
  }
});

test('a CSR chip opens its details', async () => {
  const { document, errors } = await mount('https://example.test/?ext=F');
  const chip = await waitFor(() => button(document.querySelector('#detail-panel'), 'FCSR'));
  assert.ok(chip, 'FCSR chip missing');
  chip.click();
  const csr = await waitFor(
    () => byLabel(document, 'FCSR CSR details') || byLabel(document, 'fcsr CSR details'),
  );
  assert.ok(csr, 'CSR details did not open');
  noErrors(errors);
});

test('a CSR expands to a full-width dialog and Escape closes it', async () => {
  const { window, document, errors } = await mount('https://example.test/?ext=Sm');
  const chip = await waitFor(() => button(document.querySelector('#detail-panel'), 'MSTATUS'));
  assert.ok(chip, 'MSTATUS chip missing');
  chip.click();
  const expand = await waitFor(() => byLabel(document, 'Expand MSTATUS details to full view'));
  assert.ok(expand, 'Expand button missing');
  // The width chosen in the panel carries over to the expanded view.
  button(document.querySelector('[aria-label="mstatus CSR details"]'), 'RV32').click();
  expand.click();
  const dialog = await waitFor(() =>
    document.querySelector('[aria-labelledby="csr-expand-title"]'),
  );
  assert.ok(dialog, 'expanded dialog did not open');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(document.activeElement, dialog, 'focus did not move into the dialog');
  assert.match(document.getElementById('csr-expand-title').textContent, /MSTATUS/);
  assert.ok(dialog.querySelector('.riscv-csr-diagram'), 'register diagram missing');
  assert.equal(
    button(dialog, 'RV32').getAttribute('aria-pressed'),
    'true',
    'the expanded view lost the RV32 choice',
  );
  assert.equal(
    byLabel(dialog, 'Expand MSTATUS details to full view'),
    null,
    'the expanded view offers Expand again',
  );
  window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  await waitFor(() => !document.querySelector('[aria-labelledby="csr-expand-title"]'));
  assert.equal(document.querySelector('[aria-labelledby="csr-expand-title"]'), null);
  assert.ok(
    document.querySelector('[aria-label="mstatus CSR details"]'),
    'closing the dialog closed the CSR too',
  );
  noErrors(errors);
});

test('RV32-only CSRs such as pmpcfg1 and mcycleh show a 32-bit layout without an RV64 toggle and list availability', async () => {
  const { document, errors } = await mount('https://example.test/?ext=Sm');
  const panel = document.querySelector('#detail-panel');
  const familyBtn = await waitFor(() =>
    [...panel.querySelectorAll('button')].find((b) => b.textContent.startsWith('PMPCFG0')),
  );
  assert.ok(familyBtn, 'PMPCFG family chip missing');
  familyBtn.click();
  const pmpcfg1Btn = await waitFor(() => byLabel(panel, 'PMPCFG1'));
  assert.ok(pmpcfg1Btn, 'PMPCFG1 chip missing');
  pmpcfg1Btn.click();

  const pmpcfg1 = await waitFor(() => byLabel(panel, 'pmpcfg1 CSR details'));
  assert.ok(pmpcfg1, 'pmpcfg1 details did not open');
  assert.equal(
    Boolean(button(pmpcfg1, 'RV64')),
    false,
    'RV64 toggle should not appear for pmpcfg1',
  );
  assert.equal(
    Boolean(button(pmpcfg1, 'RV32')),
    false,
    'RV32 toggle should not appear for pmpcfg1',
  );
  assert.match(pmpcfg1.textContent, /MXLEN \(32 bits\)/);
  assert.match(pmpcfg1.textContent, /Present when/);
  assert.match(pmpcfg1.textContent, /RV32/);
  assert.match(pmpcfg1.textContent, /NUM_PMP_ENTRIES > 0/);
  const diagram = pmpcfg1.querySelector('.riscv-csr-diagram');
  assert.ok(diagram, 'pmpcfg1 diagram missing');
  assert.match(diagram.getAttribute('aria-label'), /^PMPCFG1 bit layout, 32 bits:/);
  assert.equal(pmpcfg1.querySelectorAll('.riscv-csr-row').length, 1);

  const mcyclehBtn = await waitFor(() => button(panel, 'MCYCLEH'));
  assert.ok(mcyclehBtn, 'MCYCLEH chip missing');
  mcyclehBtn.click();
  const mcycleh = await waitFor(() => byLabel(panel, 'mcycleh CSR details'));
  assert.ok(mcycleh, 'mcycleh details did not open');
  assert.equal(
    Boolean(button(mcycleh, 'RV64')),
    false,
    'RV64 toggle should not appear for mcycleh',
  );
  assert.match(mcycleh.textContent, /Present when/);
  assert.match(mcycleh.textContent, /RV32/);
  assert.match(mcycleh.textContent, /Sm/);
  noErrors(errors);
});

test('the Evolution dialog draws the ratification chart and the toolchain timeline', async () => {
  const { document, errors } = await mount('https://example.test/');
  button(document, 'Evolution').click();
  const timeline = await waitFor(() => document.querySelector('.riscv-tl'));
  assert.ok(document.querySelector('.riscv-evo__curve'), 'ratification chart missing');
  assert.ok(timeline, 'toolchain timeline missing');
  assert.equal(
    timeline.querySelectorAll('.riscv-tl__tool').length,
    5,
    'expected one line per tool',
  );
  assert.ok(timeline.querySelector('.riscv-tl__ref'), 'ratified reference line missing');
  noErrors(errors);
});

test('the Encoding Map opens', async () => {
  const { document, errors } = await mount('https://example.test/');
  byLabel(document, 'Encoding Map').click();
  const map = await waitFor(() => document.querySelector('[aria-labelledby="encoding-map-title"]'));
  assert.ok(map, 'Encoding Map dialog missing');
  assert.ok(map.textContent.length > 100, 'Encoding Map rendered nothing');
  noErrors(errors);
});

test('the Extension Sandbox opens', async () => {
  const { document, errors } = await mount('https://example.test/');
  byLabel(document, 'Extension Sandbox').click();
  const sandbox = await waitFor(() => document.querySelector('[aria-labelledby="sandbox-title"]'));
  assert.ok(sandbox, 'Sandbox dialog missing');
  noErrors(errors);
});

/*
 * Each field's name, as a screen reader reads it, from the <label> tied to it.
 * A visible label that is a <div>, or a <label> tied to nothing, leaves a field
 * named by its placeholder ("e.g. MYOP", "-----------------000-----1100111"),
 * and the Sandbox's opcode <select> named by nothing at all.
 */
const fieldLabels = (root) =>
  [...root.querySelectorAll('input, select')].map(
    (field) => field.labels?.[0]?.textContent.replace(/\s+/g, ' ').trim() ?? null,
  );

test('the Encoder Validator fields are named by their visible labels', async () => {
  const { document, errors } = await mount('https://example.test/');
  byLabel(document, 'Encoding Validator').click();
  const dialog = await waitFor(() =>
    document.querySelector('[aria-labelledby="encoder-validator-title"]'),
  );
  assert.ok(dialog, 'Encoder Validator dialog missing');
  assert.deepEqual(fieldLabels(dialog), [
    'Proposed Mnemonic (optional)',
    'Encoding (required if no match/mask)',
    'Match (hex)',
    'Mask (hex)',
  ]);
  noErrors(errors);
});

test('the Sandbox editor fields are named by their visible labels', async () => {
  const { document, errors } = await mount('https://example.test/');
  byLabel(document, 'Extension Sandbox').click();
  const sandbox = await waitFor(() => document.querySelector('[aria-labelledby="sandbox-title"]'));
  assert.ok(sandbox, 'Sandbox dialog missing');
  const click = async (match) => {
    const target = await waitFor(() =>
      [...document.querySelectorAll('button')].find((b) => match.test(b.textContent.trim())),
    );
    assert.ok(target, `no button matching ${match}`);
    target.click();
  };
  await click(/^\+ Custom Extension/);
  await click(/^Create Custom Extension/i);
  await click(/^Add Format$/);
  await click(/^RR-type/);
  await waitFor(() => sandbox.querySelector('input[placeholder="XMYOP"]'));
  assert.deepEqual(fieldLabels(sandbox), [
    'Extension ID',
    'Description',
    'Opcode Space',
    'Mnemonic',
    'Notes',
  ]);
  noErrors(errors);
});

test('the About dialog opens', async () => {
  const { document, errors } = await mount('https://example.test/');
  button(document, 'About').click();
  const about = await waitFor(() => document.querySelector('[role="dialog"]'));
  assert.ok(about, 'About dialog missing');
  noErrors(errors);
});

test('the builder opens from a configuration link and shows what accepts the -march', async () => {
  const { document, errors } = await mount('https://example.test/?cfg=1;p:RVA23');
  // With nothing saved the link opens the builder directly; with a different
  // configuration saved, a banner asks first. A fresh jsdom has nothing saved.
  byLabel(document, 'Open the builder panel')?.click();
  const label = await waitFor(() =>
    [...document.querySelectorAll('span')].find((s) => s.textContent.trim() === 'Accepted by'),
  );
  assert.ok(label, '"Accepted by" row missing');
  const chips = [...label.parentElement.querySelectorAll('span[title]')].map((c) => c.textContent);
  assert.equal(chips.length, 3, `expected Clang, GCC and binutils: ${chips}`);
  noErrors(errors);
});

test('the builder catalog updates instructions and clears stale row selection across RV32 and RV64', async () => {
  const { window, document, errors } = await mount('https://example.test/?cfg=1;a:RV32I,C,Zbb');
  byLabel(document, 'Open the builder panel')?.click();
  const studio = await waitFor(() => byLabel(document, 'ISA Configuration Builder Studio'));
  assert.ok(studio, 'builder dialog did not open');

  const mnemonics = () =>
    [...studio.querySelectorAll('button span:first-child')]
      .map((s) => s.textContent.trim())
      .filter((t) => /^[A-Z][A-Z0-9.]+$/.test(t));
  const rowButton = (name) =>
    [...studio.querySelectorAll('button')].find(
      (b) => b.querySelector('span:first-child')?.textContent.trim() === name,
    );

  await waitFor(() => rowButton('C.JAL'));
  assert.ok(mnemonics().includes('ZEXT.H.RV32'), 'RV32 ZEXT.H.RV32 missing');
  assert.ok(!mnemonics().includes('ZEXT.H'), 'RV64 ZEXT.H leaked into RV32');
  assert.ok(!mnemonics().includes('C.ADDIW'), 'RV64 C.ADDIW leaked into RV32');
  for (const name of ['C.SLLI', 'C.SRLI', 'C.SRAI']) {
    assert.ok(mnemonics().includes(`${name}.RV32`), `RV32 ${name}.RV32 missing`);
    assert.ok(!mnemonics().includes(name), `RV64 ${name} leaked into RV32`);
  }

  rowButton('C.SLLI.RV32').click();
  await waitFor(() => studio.textContent.includes('Instruction: C.SLLI.RV32'));
  assert.ok(studio.textContent.includes('0xf003'), 'RV32 C.SLLI mask should be 0xf003');
  assert.ok(studio.querySelector('[title="bit[12] — fixed"]'), 'RV32 C.SLLI bit 12 fixed');
  assert.ok(studio.querySelector('[title="bit[11] — xd"]'), 'RV32 C.SLLI bit 11 xd');
  assert.ok(studio.querySelector('[title="bit[6] — shamt"]'), 'RV32 C.SLLI bit 6 shamt');
  assert.ok(studio.querySelector('[title="bit[2] — shamt"]'), 'RV32 C.SLLI bit 2 shamt');
  assert.ok(!studio.textContent.includes('shamt (12|6-2)'), 'RV32 C.SLLI must not claim bit 12');

  rowButton('C.JAL').click();
  await waitFor(() => studio.textContent.includes('Instruction: C.JAL'));

  button(studio, 'Decode / Import').click();
  const marchInput = await waitFor(() =>
    studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr"]'),
  );
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setValue.call(marchInput, 'rv64ic_zbb');
  marchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  button(studio, 'Parse').click();

  await waitFor(() => rowButton('C.ADDIW'));
  assert.ok(!mnemonics().includes('C.JAL'), 'RV32 C.JAL leaked into RV64');
  assert.ok(!mnemonics().includes('ZEXT.H.RV32'), 'RV32 ZEXT.H.RV32 leaked into RV64');
  assert.ok(mnemonics().includes('ZEXT.H'), 'RV64 ZEXT.H missing');
  for (const name of ['C.SLLI', 'C.SRLI', 'C.SRAI']) {
    assert.ok(!mnemonics().includes(`${name}.RV32`), `RV32 ${name}.RV32 leaked into RV64`);
    assert.ok(mnemonics().includes(name), `RV64 ${name} missing`);
  }
  assert.ok(
    !studio.textContent.includes('Instruction: C.JAL'),
    'stale C.JAL inspector remained visible after switching to RV64',
  );
  noErrors(errors);
});

test('the builder catalog pages through sorted and filtered instructions', async () => {
  const { window, document, errors } = await mount('https://example.test/?cfg=1;p:RVA23');
  byLabel(document, 'Open the builder panel')?.click();
  const pagination = await waitFor(() => byLabel(document, 'Instruction catalog pagination'));
  assert.ok(pagination, 'catalog pagination did not render');
  const studio = byLabel(document, 'ISA Configuration Builder Studio');
  const rows = pagination.previousElementSibling;
  const range = pagination.querySelector('[role="status"]');
  const previous = button(pagination, 'Previous');
  const next = button(pagination, 'Next');
  const firstRow = rows.firstElementChild.textContent;
  assert.match(range.textContent, /Showing 1–200 of /);
  assert.equal(rows.childElementCount, 200);
  assert.ok(previous.disabled);

  rows.scrollTop = 300;
  next.click();
  await waitFor(() => range.textContent.includes('Showing 201–400 of '));
  assert.match(range.textContent, /Showing 201–400 of /);
  assert.equal(rows.childElementCount, 200);
  assert.notEqual(rows.firstElementChild.textContent, firstRow);
  assert.equal(rows.scrollTop, 0);
  previous.click();
  await waitFor(() => previous.disabled);
  assert.equal(rows.firstElementChild.textContent, firstRow);

  next.click();
  await waitFor(() => !previous.disabled);
  button(studio, 'Mnemonic').click();
  await waitFor(() => previous.disabled);
  assert.match(range.textContent, /Showing 1–200 of /);
  assert.notEqual(rows.firstElementChild.textContent, firstRow);

  next.click();
  await waitFor(() => !previous.disabled);
  const filter = studio.querySelector('input[placeholder="Filter mnemonic, extension, match..."]');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setValue.call(filter, 'V');
  filter.dispatchEvent(new window.Event('input', { bubbles: true }));
  await waitFor(() => previous.disabled);
  const filteredTotal = Number(range.textContent.split(' of ')[1].replaceAll(',', ''));
  assert.ok(filteredTotal > 200);
  assert.match(range.textContent, /Showing 1–200 of /);
  for (let start = 200; start < filteredTotal; start += 200) {
    const end = Math.min(start + 200, filteredTotal);
    const expected = `Showing ${start + 1}–${end} of ${filteredTotal.toLocaleString()}`;
    next.click();
    await waitFor(() => range.textContent === expected);
    assert.equal(range.textContent, expected);
    assert.equal(rows.childElementCount, end - start);
  }
  assert.ok(next.disabled);

  byLabel(studio, 'Clear catalog filter').click();
  await waitFor(() => previous.disabled);
  assert.match(range.textContent, /Showing 1–200 of /);

  setValue.call(filter, 'VWMUL.VV');
  filter.dispatchEvent(new window.Event('input', { bubbles: true }));
  await waitFor(() => !pagination.isConnected);
  assert.equal(rows.childElementCount, 1);
  assert.match(rows.textContent, /VWMUL\.VV/);

  byLabel(studio, 'Clear catalog filter').click();
  const restored = await waitFor(() => byLabel(studio, 'Instruction catalog pagination'));
  button(restored, 'Next').click();
  await waitFor(() => restored.textContent.includes('Showing 201–400 of '));
  button(studio, 'Decode / Import').click();
  const marchInput = await waitFor(() =>
    studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr"]'),
  );
  setValue.call(marchInput, 'rv64iv');
  marchInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  button(studio, 'Parse').click();
  await waitFor(() => button(restored, 'Previous').disabled);
  assert.match(restored.textContent, /Showing 1–200 of /);
  noErrors(errors);
});

test('a -march string pasted on the empty builder shows the Decode notes (#798)', async () => {
  // The start page parsed the string but only the Decode tab rendered the
  // result, so a string it could not read and a dropped extension said nothing.
  const { window, document, errors } = await mount('https://example.test/');
  byLabel(document, 'ISA Configuration Builder mode').click();
  (await waitFor(() => byLabel(document, 'Open the builder panel'))).click();
  const studio = await waitFor(() => byLabel(document, 'ISA Configuration Builder Studio'));
  assert.ok(studio, 'builder dialog did not open');
  const input = studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr_zifencei"]');
  const box = input.parentElement.parentElement;
  // The live regions are there before the first Parse, so a note added to them is announced.
  const alert = box.querySelector('[role="alert"]');
  assert.ok(alert, 'no alert region before Parse');
  assert.equal(alert.textContent, '');
  assert.ok(box.querySelector('[role="status"]'), 'no status region before Parse');
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const type = (march) => {
    setValue.call(input, march);
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
  };

  type('-march=rv64imac_zicsr');
  button(studio, 'Parse').click();
  await waitFor(() => alert.textContent);
  assert.match(alert.textContent, /Expected string to start with "rv"/);

  type('rv64imac_zicsr_zbbb');
  await waitFor(() => !alert.textContent);
  assert.equal(alert.textContent, '', 'the alert stayed after the string changed');
  button(studio, 'Parse').click();
  const status = await waitFor(() =>
    [...studio.querySelectorAll('[role="status"]')].find((s) =>
      s.textContent.includes('Not in catalog'),
    ),
  );
  assert.ok(status, 'no status note for the dropped extension');
  assert.match(status.textContent, /Not in catalog \(1\)zbbb/);
  // The loaded string opens the Decode tab, whose input points at the notes it now shows.
  const decodeInput = studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr"]');
  const notes = document.getElementById(decodeInput.getAttribute('aria-describedby'));
  assert.equal(notes?.parentElement, status, 'the Decode input does not describe the notes');
  assert.ok(
    await waitFor(() => document.activeElement === decodeInput),
    'Decode input not focused',
  );

  // Clearing the builder brings the start page back without the loaded string's notes.
  button(studio, 'Clear all').click();
  const emptyInput = await waitFor(() =>
    studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr_zifencei"]'),
  );
  assert.ok(emptyInput, 'the start page did not come back');
  const emptyBox = emptyInput.parentElement.parentElement;
  for (const role of ['status', 'alert']) {
    assert.equal(emptyBox.querySelector(`[role="${role}"]`)?.textContent, '', `stale ${role} note`);
  }

  // The Decode tab was already open, and a new paste still moves focus to its input.
  setValue.call(emptyInput, 'rv64imac');
  emptyInput.dispatchEvent(new window.Event('input', { bubbles: true }));
  button(studio, 'Parse').click();
  const focused = await waitFor(
    () =>
      document.activeElement?.placeholder === 'e.g. rv64gc_zba_zbb_zicsr' && document.activeElement,
  );
  assert.ok(focused, 'focus did not move to the Decode input');

  // Clearing again and parsing the same string, unedited, moves focus once more.
  // Let the last focus timer run first, and click the way a pointer does, so
  // focus starts on the button rather than the input.
  await new Promise((resolve) => setTimeout(resolve, 200));
  const clear = button(studio, 'Clear all');
  clear.focus();
  clear.click();
  const againInput = await waitFor(() =>
    studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr_zifencei"]'),
  );
  assert.equal(againInput.value, 'rv64imac');
  const parse = button(studio, 'Parse');
  parse.focus();
  parse.click();
  assert.ok(
    await waitFor(
      () =>
        document.activeElement?.placeholder === 'e.g. rv64gc_zba_zbb_zicsr' &&
        document.activeElement,
    ),
    'focus did not move to the Decode input after the same string was parsed again',
  );

  // A profile picked after Clear all does not bring back the pasted string's notes.
  button(studio, 'Clear all').click();
  const profile = await waitFor(() =>
    [...studio.querySelectorAll('button')].find((b) => b.textContent.startsWith('RVA22')),
  );
  profile.click();
  await waitFor(() => studio.querySelector('input[placeholder="e.g. rv64gc_zba_zbb_zicsr"]'));
  assert.equal(document.getElementById('march-parse-notes'), null, 'stale notes after a profile');
  noErrors(errors);
});

test('Locked RVA23 pins conditional Zcd, Ssccfg/Smcdeleg remove together, and Zve32x respects Zvl128b', async () => {
  const { document, errors } = await mount('https://example.test/');
  byLabel(document, 'ISA Configuration Builder mode').click();
  const addRv64 = await waitFor(() => document.querySelector('#ext-RV64I .workspace-tile-btn'));
  addRv64.click();
  byLabel(document, 'Open the builder panel').click();
  const studio = await waitFor(() => byLabel(document, 'ISA Configuration Builder Studio'));

  // 1. Start from RVA23 -> Zcd is added via requiresWhen and stays locked.
  button(studio, 'Profile: Custom Base').click();
  const rva23Btn = await waitFor(() =>
    [...studio.querySelectorAll('button')].find(
      (b) => b.textContent.includes('RVA23') && !b.textContent.includes('23.1'),
    ),
  );
  rva23Btn.click();
  const zcdLocked = await waitFor(() =>
    [...studio.querySelectorAll('span[title]')].find(
      (s) => s.textContent.includes('Zcd') && /Required by C/.test(s.getAttribute('title')),
    ),
  );
  assert.ok(zcdLocked, 'Zcd should be locked by C under Locked RVA23');
  assert.equal(byLabel(studio, 'Remove Zcd'), null, 'Remove Zcd should not be enabled');

  // 2. Ssccfg + Smcdeleg: neither locks the other and removing one drops both.
  const openCfg = async (cfg) => {
    const res = await mount(`https://example.test/?cfg=${cfg}`);
    byLabel(res.document, 'Open the builder panel')?.click();
    return {
      doc: res.document,
      panel: await waitFor(() => byLabel(res.document, 'ISA Configuration Builder Studio')),
      errs: res.errors,
    };
  };

  const co = await openCfg('1;a:RV64I,Ssccfg,Smcdeleg,S,Sm,U,Sscsrind');
  const rmSsccfg = await waitFor(() => byLabel(co.panel, 'Remove Ssccfg'));
  assert.ok(rmSsccfg, 'Ssccfg should be removable');
  assert.ok(byLabel(co.panel, 'Remove Smcdeleg'), 'Smcdeleg should be removable');
  rmSsccfg.click();
  await waitFor(() => !byLabel(co.panel, 'Remove Ssccfg'));
  assert.equal(
    byLabel(co.panel, 'Remove Smcdeleg'),
    null,
    'Smcdeleg should be removed with Ssccfg',
  );

  // 3. Zve32x + Zvl128b: Zve32x is locked until Zvl128b and Zvl64b are removed.
  const v = await openCfg('1;a:RV64I,Zve32x,Zvl128b,Zvl64b,Zvl32b,Zicsr');
  await waitFor(() => byLabel(v.panel, 'Remove Zvl128b'));
  assert.equal(byLabel(v.panel, 'Remove Zve32x'), null, 'Zve32x should be locked by Zvl128b');
  byLabel(v.panel, 'Remove Zvl128b').click();
  const rmZvl64 = await waitFor(() => byLabel(v.panel, 'Remove Zvl64b'));
  rmZvl64.click();
  const rmZve32x = await waitFor(() => byLabel(v.panel, 'Remove Zve32x'));
  assert.ok(rmZve32x, 'Zve32x should unlock once Zvl128b and Zvl64b are gone');
  rmZve32x.click();
  await waitFor(() => !byLabel(v.panel, 'Remove Zve32x'));
  assert.equal(byLabel(v.panel, 'Remove Zvl32b'), null, 'Zvl32b should be removed with Zve32x');
  byLabel(v.panel, 'Close ISA Configuration Builder').click();
  (await waitFor(() => v.doc.querySelector('#ext-M .workspace-tile-btn'))).click();
  await waitFor(() => v.doc.querySelector('#ext-M')?.style.borderColor);
  assert.doesNotMatch(v.doc.body.textContent, /Architecturally Incomplete/);
  noErrors([...errors, ...co.errs, ...v.errs]);
});

test('the builder ring shows only while builder mode is on', async () => {
  // With builder mode off the tile's +/- button is hidden, so a ring left on
  // the tiles read as a selection nobody could undo from the grid.
  const { document, errors } = await mount('https://example.test/');
  const mode = document.querySelector('[aria-label="ISA Configuration Builder mode"]');
  const tile = () => document.getElementById('ext-RV64I');
  mode.click();
  const add = await waitFor(() => tile().querySelector('.workspace-tile-btn'));
  add.click();
  await waitFor(() => tile().style.borderColor);
  assert.ok(tile().style.borderColor, 'no ring while building');
  mode.click();
  await waitFor(() => !tile().querySelector('.workspace-tile-btn'));
  assert.equal(tile().style.borderColor, '', 'ring left on with builder mode off');
  noErrors(errors);
});

test('each builder tab controls a tabpanel that it labels', async () => {
  // Only the Parameters view was a tabpanel, so on the default Configuration
  // tab both tabs' aria-controls named an element that did not exist (#725).
  const { document, errors } = await mount('https://example.test/?cfg=1;p:RVA23');
  byLabel(document, 'Open the builder panel')?.click();
  await waitFor(() => document.getElementById('builder-tab-configuration'));
  for (const key of ['configuration', 'parameters', 'configuration']) {
    const tab = document.getElementById(`builder-tab-${key}`);
    tab.click();
    await waitFor(() => tab.getAttribute('aria-selected') === 'true');
    const panel = await waitFor(() => document.getElementById(tab.getAttribute('aria-controls')));
    assert.ok(panel, `${key}: aria-controls="${tab.getAttribute('aria-controls')}" is missing`);
    assert.equal(panel.getAttribute('role'), 'tabpanel', key);
    assert.equal(panel.getAttribute('aria-labelledby'), tab.id, key);
  }
  noErrors(errors);
});

test('VLEN appears once under Zvl32b, drives Zvl*b, respects the floor, and undoes cleanly', async () => {
  const { window, document, errors } = await mount(
    'https://example.test/?cfg=1;a:RV64I,Zve64x,Zve32x,Zvl64b,Zvl32b',
  );
  const setSelectValue = Object.getOwnPropertyDescriptor(
    window.HTMLSelectElement.prototype,
    'value',
  ).set;
  const pick = (select, value) => {
    setSelectValue.call(select, value);
    select.dispatchEvent(new window.Event('change', { bubbles: true }));
  };
  byLabel(document, 'Open the builder panel')?.click();
  const paramsTab = await waitFor(() => document.getElementById('builder-tab-parameters'));
  paramsTab.click();
  const row = () => document.getElementById('param-VLEN');
  const select = () => byLabel(document, 'VLEN value');
  const hasFloor = (el, min, exts) => {
    const m = el?.textContent.match(/at least (\d+) \(([^)]+)\)/);
    if (!m || Number(m[1]) !== min) return false;
    const got = m[2].split(', ').sort();
    return got.length === exts.length && [...exts].sort().every((e, i) => got[i] === e);
  };
  await waitFor(row);

  assert.equal(
    Boolean(document.getElementById('vlen-title')),
    false,
    'top VLEN picker should be gone',
  );
  assert.equal(
    Boolean(byLabel(document, 'Guaranteed VLEN')),
    false,
    'top VLEN button group should be gone',
  );
  assert.equal(document.querySelectorAll('#param-VLEN').length, 1);
  assert.match(row().closest('details').querySelector('summary').textContent, /^Zvl32b\b/);
  const noteId = select().getAttribute('aria-describedby');
  assert.ok(noteId, 'VLEN select should describe its effect on Zvl*b and -march');
  const note = document.getElementById(noteId);
  assert.ok(note && row().contains(note));
  assert.match(note.textContent, /no VLEN flag.*Zvl\*b.*-march/);
  assert.equal(select().value, '');
  assert.ok(hasFloor(row(), 64, ['Zvl64b', 'Zvl32b']));

  pick(select(), '256');
  await waitFor(() => hasFloor(row(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));
  assert.equal(select().value, '256');
  assert.ok(hasFloor(row(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));
  assert.match(document.body.textContent, /VLEN = 256 \(floor 64 → 256 \(Zvl256b\)\)/);

  // Zve64x holds the floor at 64, so asking for 32 leaves both VLEN and Zvl*b at 64.
  pick(select(), '32');
  await waitFor(() => hasFloor(row(), 64, ['Zvl64b', 'Zvl32b']));
  assert.equal(select().value, '64');
  assert.doesNotMatch(row().textContent, /Zvl256b|Zvl128b/);
  assert.equal(Boolean(row().querySelector('[role="alert"]')), false);
  assert.match(
    document.body.textContent,
    /floor stays 64: a selected vector extension requires it/,
  );

  pick(select(), '32');
  await waitFor(() => select()?.value === '64');
  assert.equal(Boolean(row().querySelector('[role="alert"]')), false);

  const undo = () => byLabel(document, 'Undo the last change (Ctrl/⌘+Z)');
  const redo = () => byLabel(document, 'Redo (Shift+Ctrl/⌘+Z)');
  undo().click();
  await waitFor(() => select()?.value === '256');
  assert.ok(hasFloor(row(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));

  undo().click();
  await waitFor(() => select()?.value === '');
  assert.ok(hasFloor(row(), 64, ['Zvl64b', 'Zvl32b']));

  redo().click();
  await waitFor(() => select()?.value === '256');
  assert.ok(hasFloor(row(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));

  // Clearing VLEN drops the optional Zvl256b while keeping Zve64x's Zvl64b floor.
  pick(select(), '');
  await waitFor(() => hasFloor(row(), 64, ['Zvl64b', 'Zvl32b']));
  assert.equal(select().value, '');
  assert.doesNotMatch(row().textContent, /Zvl256b|Zvl128b/);

  // Resetting all parameter values also drops Zvl256b/Zvl128b back to Zve64x's floor, and Undo restores both.
  pick(select(), '256');
  await waitFor(() => hasFloor(row(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));
  byLabel(document, 'Reset all parameter values').click();
  const confirmReset = await waitFor(() =>
    byLabel(document, 'Click again to reset all 1 parameter value (undo brings them back)'),
  );
  confirmReset.click();
  await waitFor(() => select()?.value === '' && hasFloor(row(), 64, ['Zvl64b', 'Zvl32b']));
  assert.doesNotMatch(row().textContent, /Zvl256b|Zvl128b/);
  undo().click();
  await waitFor(() => select()?.value === '256');
  assert.ok(hasFloor(row(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));
  redo().click();
  await waitFor(() => select()?.value === '' && hasFloor(row(), 64, ['Zvl64b', 'Zvl32b']));
  assert.doesNotMatch(row().textContent, /Zvl256b|Zvl128b/);
  noErrors(errors);

  // Without a vector extension holding a floor, clearing VLEN removes Zvl*b; Undo restores both.
  const lone = await mount('https://example.test/?cfg=1;a:RV64I,Zvl256b,Zvl128b,Zvl64b,Zvl32b');
  const loneSetSelect = Object.getOwnPropertyDescriptor(
    lone.window.HTMLSelectElement.prototype,
    'value',
  ).set;
  const lonePick = (el, value) => {
    loneSetSelect.call(el, value);
    el.dispatchEvent(new lone.window.Event('change', { bubbles: true }));
  };
  byLabel(lone.document, 'Open the builder panel')?.click();
  const loneTab = await waitFor(() => lone.document.getElementById('builder-tab-parameters'));
  loneTab.click();
  const loneRow = () => lone.document.getElementById('param-VLEN');
  const loneSelect = () => byLabel(lone.document, 'VLEN value');
  await waitFor(loneRow);
  lonePick(loneSelect(), '256');
  await waitFor(() => loneSelect()?.value === '256');
  lonePick(loneSelect(), '');
  await waitFor(() => !loneRow());
  assert.equal(Boolean(loneRow()), false);
  byLabel(lone.document, 'Undo the last change (Ctrl/⌘+Z)').click();
  await waitFor(loneRow);
  assert.equal(loneSelect().value, '256');
  assert.ok(hasFloor(loneRow(), 256, ['Zvl256b', 'Zvl128b', 'Zvl64b', 'Zvl32b']));
  noErrors(lone.errors);

  // With no vector extension at all, neither the old picker nor VLEN renders.
  const bare = await mount('https://example.test/?cfg=1;a:RV64I');
  byLabel(bare.document, 'Open the builder panel')?.click();
  const bareTab = await waitFor(() => bare.document.getElementById('builder-tab-parameters'));
  bareTab.click();
  await waitFor(() => bare.document.getElementById('params-title'));
  assert.equal(Boolean(bare.document.getElementById('vlen-title')), false);
  assert.equal(Boolean(bare.document.getElementById('param-VLEN')), false);
  noErrors(bare.errors);
});

test('the Ask AI launcher follows its feature flag', async () => {
  const { window, document } = await mount('https://example.test/');
  const flags = await import('../feature-flags.cjs');
  const launcher = () =>
    [...document.querySelectorAll('button')].find((b) => /Ask AI/i.test(b.textContent));
  if (!(flags.default ?? flags).AI_ASSISTANT_ENABLED) {
    assert.equal(launcher(), undefined);
    assert.equal(document.querySelector('script[src*="kapa"]'), null);
    return;
  }
  const widget = document.querySelector('script[src*="widget.kapa.ai"]');
  assert.ok(widget, 'kapa widget script missing');
  // The modal header carries the launcher's artwork: navy tile, orange sparkles.
  const logo = decodeURIComponent(widget.dataset.projectLogo ?? '');
  assert.ok(
    logo.includes('#0E3061') && logo.includes('#F68728'),
    'modal logo is not the Ask AI tile',
  );
  // jsdom never fetches the widget, so stand in for the method the launcher
  // waits for. It renders nothing until window.Kapa.open exists.
  const opened = [];
  window.Kapa = { open: (args) => opened.push(args) };
  const chip = await waitFor(launcher);
  assert.ok(chip, 'launcher did not render once kapa was ready');
  assert.ok(chip.querySelector('svg.ask-ai-btn__icon'), 'launcher glyph missing');
  chip.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  assert.equal(opened.length, 1, 'Enter on the launcher did not open kapa');
});

test('a compressed instruction renders 16 bit cells and marks variable bits with enc-var', async () => {
  const { document: d32, errors: e32 } = await mount('https://example.test/?ext=RV32I&insn=ADDI');
  const addiCells = await waitFor(() => {
    const list = d32.querySelectorAll('.riscv-bit-cell');
    return list.length ? list : null;
  });
  assert.equal(addiCells.length, 32);
  assert.equal(d32.querySelectorAll('.riscv-bit-cell.enc-var').length, 22);
  noErrors(e32);

  const { document, errors } = await mount('https://example.test/?ext=C&insn=C.ADDI');
  const cells = await waitFor(() => {
    const list = document.querySelectorAll('.riscv-bit-cell');
    return list.length ? list : null;
  });
  assert.equal(cells.length, 16);
  assert.equal(
    [...cells].filter(
      (c) => !c.classList.contains('enc-funct3') && !c.classList.contains('enc-opcode'),
    ).length,
    11,
  );
  noErrors(errors);

  const { window: wSlli, document: dSlli, errors: eSlli } = await mount(
    'https://example.test/?ext=C&insn=C.SLLI',
  );
  await waitFor(() => {
    const list = dSlli.querySelectorAll('.riscv-bit-cell');
    return list.length ? list : null;
  });
  assert.ok(
    dSlli.body.textContent.includes('shamt (12|6-2)'),
    'C.SLLI diagram legend should label split shamt (12|6-2)',
  );

  const cPanel = dSlli.querySelector('#detail-panel');
  cPanel.querySelector('.riscv-chip-toggle')?.click();
  for (const [mnemonic, standard, regHi, restricted] of [
    ['C.SLLI.RV32', 'slli rd, rd, imm', 11, false],
    ['C.SRLI.RV32', "srli rd', rd', imm", 9, true],
    ['C.SRAI.RV32', "srai rd', rd', imm", 9, true],
  ]) {
    const chip = await waitFor(() => button(cPanel, mnemonic));
    assert.ok(chip, `${mnemonic} chip missing`);
    chip.click();
    await waitFor(() => cPanel.textContent.includes(mnemonic) && cPanel.textContent.includes(standard));
    assert.ok(cPanel.textContent.includes('Compressed Mapping'), `${mnemonic} mapping heading`);
    assert.ok(cPanel.textContent.includes(standard), `${mnemonic} standard equivalent`);
    if (restricted) {
      assert.ok(
        cPanel.textContent.includes("rd' restricted to x8-x15."),
        `${mnemonic} x8-x15 restriction`,
      );
    }
    assert.ok(cPanel.querySelector('[title="bit[12] — fixed"]'), `${mnemonic} bit 12 fixed`);
    assert.ok(cPanel.querySelector(`[title="bit[${regHi}] — xd"]`), `${mnemonic} xd`);
    assert.ok(cPanel.querySelector('[title="bit[6] — shamt"]'), `${mnemonic} bit 6 shamt`);
    assert.ok(cPanel.querySelector('[title="bit[2] — shamt"]'), `${mnemonic} bit 2 shamt`);
    assert.ok(!cPanel.textContent.includes('shamt (12|6-2)'), `${mnemonic} must not label 12|6-2`);
    assert.ok(!cPanel.querySelector('[title*="— operand"]'), `${mnemonic} must not fall back`);
  }

  // Following C.SRAI.RV32's standard equivalent opens SRAI under RV32I.
  cPanel.querySelector('button[data-tooltip="Open standard instruction details"]').click();
  await waitFor(() => wSlli.location.search === '?ext=RV32I&insn=SRAI');
  assert.equal(wSlli.location.search, '?ext=RV32I&insn=SRAI');

  // Zclsd's RV32 register-pair load must not inherit RV64 C.LD's mapping.
  dSlli.querySelector('#ext-Zclsd .ext-tile-primary')?.click();
  const zclsdChip = await waitFor(() => button(cPanel, 'C.LD.RV32'));
  assert.ok(zclsdChip, 'C.LD.RV32 chip missing');
  zclsdChip.click();
  await waitFor(() => cPanel.textContent.includes('C.LD.RV32'));
  assert.ok(
    !cPanel.textContent.includes('RV64/128 Only.'),
    'Zclsd C.LD.RV32 must not inherit RV64 C.LD mapping',
  );
  noErrors(eSlli);
});

async function prepareUdbImport(win, doc, studio, yaml) {
  (await waitFor(() => doc.getElementById('builder-tab-parameters'))).click();
  const textarea = await waitFor(() => byLabel(studio, 'UDB config text'));
  const setTextarea = Object.getOwnPropertyDescriptor(
    win.HTMLTextAreaElement.prototype,
    'value',
  ).set;
  setTextarea.call(textarea, yaml);
  textarea.dispatchEvent(new win.Event('input', { bubbles: true }));
  button(studio, 'Check').click();
  (await waitFor(() => button(studio, 'Load into builder'))).click();
  return waitFor(() => button(studio, 'Replace'));
}

test('a rejected UDB import preserves the builder, undo history and activity log', async () => {
  const { window, document, errors } = await mount(
    'https://example.test/?cfg=1;p:RVA23;u;o:VLEN=256',
  );
  byLabel(document, 'Open the builder panel')?.click();
  const studio = await waitFor(() => byLabel(document, 'ISA Configuration Builder Studio'), 15000);
  assert.ok(studio, 'the builder did not open');
  const saved = () => JSON.parse(window.localStorage.getItem('riscv-landscape-builder-state'));
  const before = saved();
  assert.equal(before.seedProfile, 'RVA23');
  assert.equal(before.paramChoices.VLEN, 256);

  const yaml = [
    'kind: architecture configuration',
    'type: fully configured',
    'name: incomplete',
    'implemented_extensions:',
    '  - { name: I, version: "2.1.0" }',
    '  - { name: Sm, version: "1.13.0" }',
    '  - { name: Zvl128b, version: "1.0.0" }',
    'params: { MXLEN: 64 }',
  ].join('\n');
  const replace = await prepareUdbImport(window, document, studio, yaml);
  const history = window.sessionStorage.getItem('riscv-param-history-v1');
  const log = window.sessionStorage.getItem('riscv-param-log-v1');
  replace.click();
  const rejected = await waitFor(() =>
    document.body.textContent.includes('Architecturally Incomplete'),
  );
  assert.deepEqual(saved(), before);
  assert.ok(rejected, 'the builder should explain the missing dependency');
  assert.equal(window.sessionStorage.getItem('riscv-param-history-v1'), history);
  assert.equal(window.sessionStorage.getItem('riscv-param-log-v1'), log);
  noErrors(errors);
});

test('a rejected backup leaves no history and a resolved restore can be undone', async () => {
  const { window, document, errors } = await mount('https://example.test/?cfg=1;p:RVI20U64');
  byLabel(document, 'Open the builder panel')?.click();
  const studio = await waitFor(() => byLabel(document, 'ISA Configuration Builder Studio'), 15000);
  (await waitFor(() => document.getElementById('builder-tab-parameters'))).click();
  const input = await waitFor(() => studio.querySelector('input[type="file"][accept*="json"]'));
  const restore = async (ids) => {
    const { text } = backupFile({ ids, values: {}, entries: [] });
    const file = { size: text.length, text: async () => text };
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new window.Event('change', { bubbles: true }));
    (await waitFor(() => button(studio, 'restore'))).click();
  };
  const saved = () => JSON.parse(window.localStorage.getItem('riscv-landscape-builder-state'));
  const before = saved();
  const history = window.sessionStorage.getItem('riscv-param-history-v1');
  const log = window.sessionStorage.getItem('riscv-param-log-v1');
  await restore(['RV64I', 'Sm', 'Zvl128b']);
  assert.ok(await waitFor(() => document.body.textContent.includes('Architecturally Incomplete')));
  assert.deepEqual(saved(), before);
  assert.equal(window.sessionStorage.getItem('riscv-param-history-v1'), history);
  assert.equal(window.sessionStorage.getItem('riscv-param-log-v1'), log);

  await restore(['RV32I', 'M']);
  assert.ok(await waitFor(() => saved().workspaceIds.includes('Zmmul')));
  assert.ok(document.body.textContent.includes('Auto-added: Zmmul'));
  byLabel(document, 'Undo the last change (Ctrl/⌘+Z)').click();
  assert.ok(await waitFor(() => saved().seedProfile === before.seedProfile));
  assert.deepEqual(saved(), before);
  noErrors(errors);
});

test('undoing a UDB import restores the profile, lock, and custom-from-profile state, and redo clears them', async () => {
  const rv32Yaml = [
    'kind: architecture configuration',
    'type: fully configured',
    'name: RV32I example',
    'implemented_extensions:',
    '  - name: I',
    '    version: "2.1.0"',
    '  - name: Sm',
    '    version: "1.13.0"',
    'params:',
    '  MXLEN: 32',
  ].join('\n');

  const importRv32 = async (win, doc, studio) => {
    (await prepareUdbImport(win, doc, studio, rv32Yaml)).click();
    await waitFor(() => button(studio, 'Profile: Custom Base'));
  };

  // 1. Locked RVA23 -> import -> Undo restores Profile: RVA23 + Locked (Zihintpause unremovable) -> Redo clears.
  const locked = await mount('https://example.test/?cfg=1;p:RVA23');
  byLabel(locked.document, 'Open the builder panel')?.click();
  const lockedStudio = await waitFor(() =>
    byLabel(locked.document, 'ISA Configuration Builder Studio'),
  );
  await waitFor(() => button(lockedStudio, 'Profile: RVA23'));
  assert.equal(Boolean(byLabel(lockedStudio, 'Remove Zihintpause')), false);

  await importRv32(locked.window, locked.document, lockedStudio);
  byLabel(locked.document, 'Undo the last change (Ctrl/⌘+Z)').click();
  await waitFor(() => lockedStudio.textContent.includes('back to the previous configuration'));
  assert.ok(button(lockedStudio, 'Profile: RVA23'), 'Undo should restore Profile: RVA23');
  locked.document.getElementById('builder-tab-configuration').click();
  const relock = await waitFor(() => button(lockedStudio, 'Locked'));
  assert.ok(relock, 'Locked baseline toggle should appear');
  assert.equal(relock.getAttribute('aria-pressed'), 'true');
  assert.equal(
    Boolean(byLabel(lockedStudio, 'Remove Zihintpause')),
    false,
    'Zihintpause must remain locked after undoing UDB import',
  );

  locked.document.getElementById('builder-tab-parameters').click();
  await waitFor(() => byLabel(locked.document, 'Redo (Shift+Ctrl/⌘+Z)')).then((btn) => btn.click());
  await waitFor(() => button(lockedStudio, 'Profile: Custom Base'));
  assert.equal(Boolean(button(lockedStudio, 'Profile: RVA23')), false);
  noErrors(locked.errors);

  // 2. Released RVA23 -> import -> Undo restores Profile: RVA23 + Released (not re-locked) -> Redo clears.
  const released = await mount('https://example.test/?cfg=1;p:RVA23;u');
  byLabel(released.document, 'Open the builder panel')?.click();
  const releasedStudio = await waitFor(() =>
    byLabel(released.document, 'ISA Configuration Builder Studio'),
  );
  const releasedBtn = await waitFor(() => button(releasedStudio, 'Released'));
  assert.equal(releasedBtn.getAttribute('aria-pressed'), 'false');

  await importRv32(released.window, released.document, releasedStudio);
  byLabel(released.document, 'Undo the last change (Ctrl/⌘+Z)').click();
  await waitFor(() => button(releasedStudio, 'Profile: RVA23'));
  released.document.getElementById('builder-tab-configuration').click();
  const restoredReleased = await waitFor(() => button(releasedStudio, 'Released'));
  assert.equal(restoredReleased.getAttribute('aria-pressed'), 'false');
  assert.ok(byLabel(releasedStudio, 'Remove Zihintpause'));

  released.document.getElementById('builder-tab-parameters').click();
  await waitFor(() => byLabel(released.document, 'Redo (Shift+Ctrl/⌘+Z)')).then((btn) =>
    btn.click(),
  );
  await waitFor(() => button(releasedStudio, 'Profile: Custom Base'));
  noErrors(released.errors);

  // 3. Custom (from RVA23) -> import -> Undo restores Custom (from RVA23) and keeps Zihintpause removed -> Redo clears.
  const custom = await mount('https://example.test/?cfg=1;p:RVA23;u');
  byLabel(custom.document, 'Open the builder panel')?.click();
  const customStudio = await waitFor(() =>
    byLabel(custom.document, 'ISA Configuration Builder Studio'),
  );
  const rmZihint = await waitFor(() => byLabel(customStudio, 'Remove Zihintpause'));
  rmZihint.click();
  await waitFor(() => button(customStudio, 'Custom (from RVA23)'));

  await importRv32(custom.window, custom.document, customStudio);
  assert.equal(Boolean(button(customStudio, 'Custom (from RVA23)')), false);

  byLabel(custom.document, 'Undo the last change (Ctrl/⌘+Z)').click();
  await waitFor(() => button(customStudio, 'Custom (from RVA23)'));
  custom.document.getElementById('builder-tab-configuration').click();
  await waitFor(
    () =>
      custom.document.getElementById('builder-tab-configuration')?.getAttribute('aria-selected') ===
      'true',
  );
  assert.match(customStudio.textContent, /This configuration has diverged from RVA23/);
  assert.equal(Boolean(byLabel(customStudio, 'Remove Zihintpause')), false);

  custom.document.getElementById('builder-tab-parameters').click();
  await waitFor(() => byLabel(custom.document, 'Redo (Shift+Ctrl/⌘+Z)')).then((btn) => btn.click());
  await waitFor(() => button(customStudio, 'Profile: Custom Base'));
  assert.equal(Boolean(button(customStudio, 'Custom (from RVA23)')), false);
  noErrors(custom.errors);
});

const savedBuilder = (window) =>
  JSON.parse(window.localStorage.getItem('riscv-landscape-builder-state'));

const startFromProfile = async (name = 'RVA23') => {
  const view = await mount('https://example.test/');
  const { window, document } = view;
  byLabel(document, 'ISA Configuration Builder mode').click();
  const menu = await waitFor(() =>
    document.querySelector('[data-tooltip="Start the configuration from a supported profile"]'),
  );
  menu.click();
  const item = await waitFor(() =>
    [...document.querySelectorAll('.builder-menu button')].find(
      (b) => b.textContent.trim().startsWith(name) && !b.textContent.includes(`${name}.`),
    ),
  );
  item.click();
  await waitFor(() => savedBuilder(window)?.seedProfile === name);
  return view;
};

const openStudio = async (document) => {
  byLabel(document, 'Open the builder panel').click();
  return waitFor(() => byLabel(document, 'ISA Configuration Builder Studio'));
};

const addRv32iFromGrid = (document) =>
  byLabel(document, 'Add RV32I to ISA Configuration Builder').click();

const assertSwapBlocked = async ({ window, document }, before) => {
  await waitFor(() => /Cannot replace/.test(document.body.textContent));
  const after = savedBuilder(window);
  assert.ok(after.workspaceIds.includes('RV64I'), 'RV64I was removed');
  assert.ok(!after.workspaceIds.includes('RV32I'), 'RV32I was added');
  assert.equal(after.workspaceIds.length, before.workspaceIds.length);
  assert.equal(after.seedProfile, 'RVA23');
  assert.equal(after.baselineLocked, true);
  assert.match(document.body.textContent, /Cannot replace RV64I: required by RVA23/);
};

const releaseAndSwapToRv32i = async ({ window, document }) => {
  const studio = await openStudio(document);
  (await waitFor(() => button(studio, 'Locked'))).click();
  await waitFor(() => button(studio, 'Released'));
  addRv32iFromGrid(document);
  await waitFor(() => savedBuilder(window).workspaceIds.includes('RV32I'));
  return studio;
};

test('a locked profile refuses a base swap from the grid (#790)', async () => {
  const view = await startFromProfile('RVA23');
  const before = savedBuilder(view.window);
  addRv32iFromGrid(view.document);
  await assertSwapBlocked(view, before);
  noErrors(view.errors);
});

test('a locked profile refuses a base swap from the builder search (#790)', async () => {
  const view = await startFromProfile('RVA23');
  const { window, document } = view;
  const before = savedBuilder(window);
  const studio = await openStudio(document);
  const input = await waitFor(() =>
    studio.querySelector('input[placeholder="Search 220+ extensions..."]'),
  );
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setValue.call(input, 'RV32I');
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
  const result = await waitFor(() =>
    [...studio.querySelectorAll('button')].find(
      (b) => b.querySelector('span')?.textContent.trim() === 'RV32I',
    ),
  );
  assert.ok(result, 'RV32I missing from the search results');
  result.click();
  await assertSwapBlocked(view, before);
  noErrors(view.errors);
});

test('releasing the profile allows the base swap again (#790)', async () => {
  // RVA23 carries RV64-only extensions (Sv39, Ssnpm, Ssu64xl); use RVI20U64 so RV32I is valid.
  const view = await startFromProfile('RVI20U64');
  await releaseAndSwapToRv32i(view);
  const after = savedBuilder(view.window);
  assert.ok(after.workspaceIds.includes('RV32I'), 'RV32I was not added');
  assert.ok(!after.workspaceIds.includes('RV64I'), 'RV64I was not removed');
  assert.equal(after.baselineLocked, false);
  noErrors(view.errors);
});

test('re-locking stays released when the base cannot be restored (#790)', async () => {
  const view = await startFromProfile('RVI20U64');
  const { window, document } = view;
  const studio = await releaseAndSwapToRv32i(view);
  byLabel(document, 'Add Zilsd to ISA Configuration Builder').click();
  await waitFor(() => savedBuilder(window).workspaceIds.includes('Zilsd'));
  button(studio, 'Released').click();
  await waitFor(() => /Architecturally Invalid|Re-locked/.test(document.body.textContent));
  const after = savedBuilder(window);
  assert.equal(after.baselineLocked, false);
  assert.ok(after.workspaceIds.includes('RV32I'), 'RV32I was replaced');
  assert.ok(!after.workspaceIds.includes('RV64I'), 'RV64I was added');
  assert.equal(button(studio, 'Locked'), undefined, 'the header shows the profile as locked');
  assert.equal(button(studio, 'Released').getAttribute('aria-pressed'), 'false');
  assert.doesNotMatch(document.body.textContent, /Re-locked RVI20U64/);
  noErrors(view.errors);
});
