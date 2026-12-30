/**
 * The static pages are what search engines and AI crawlers read in place of
 * the app (scripts/static-pages.mjs). They are generated on every build and
 * never reviewed by eye, so the failure that matters is silent: an extension
 * with no page, a page with nothing on it, or a sitemap that disagrees with
 * the pages it lists.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStaticPages, loadInputs, pagePathFor, SITE_URL } from '../scripts/static-pages.mjs';
import { RV64_FORM_TEXT } from '../src/instructionMetadata.js';
import { RENAMED_EXTENSION_IDS } from '../src/permalinks.js';

const inputs = loadInputs();
const { pages, redirects, sitemap, indexHtml } = buildStaticPages(inputs);
const extensions = Object.values(inputs.catalog).flat();
const byPath = new Map(pages.map((p) => [p.path, p.html]));

test('every catalogue extension gets exactly one page', () => {
  assert.equal(pages.length, extensions.length);
  assert.equal(byPath.size, pages.length, 'two extensions map to the same page path');
  for (const ext of extensions) {
    assert.ok(byPath.has(pagePathFor(ext.id)), `${ext.id} has no page`);
  }
});

test('extension ids are safe to use as URL path segments', () => {
  // The page path is the id lowercased. An id with a slash, a space or a glob
  // character (the catalogue once carried "Zilsm*") would make a broken URL.
  for (const ext of extensions) {
    assert.match(ext.id, /^[A-Za-z0-9]+$/, `${ext.id} cannot be used as a page path`);
  }
});

test('each page names its extension, describes it and links back to the app', () => {
  for (const ext of extensions) {
    const html = byPath.get(pagePathFor(ext.id));
    const url = `${SITE_URL}ext/${ext.id.toLowerCase()}/`;
    assert.match(html, /<title>[^<]+<\/title>/, `${ext.id}: no title`);
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), `${ext.id}: wrong canonical`);
    assert.match(html, /<meta name="description" content="[^"]+">/, `${ext.id}: empty description`);
    assert.ok(html.includes(`?ext=${encodeURIComponent(ext.id)}`), `${ext.id}: no link to the app`);
  }
});

test('instruction counts on a page match the catalogue', () => {
  for (const ext of extensions) {
    const n = Object.keys(ext.instructions ?? {}).length;
    const html = byPath.get(pagePathFor(ext.id));
    if (n) assert.ok(html.includes(`Instructions (${n})`), `${ext.id}: expected ${n} instructions`);
    else
      assert.ok(html.includes('No instruction encodings are listed'), `${ext.id}: no empty state`);
  }
});

test('an instruction that needs two extensions says so on both pages', () => {
  for (const id of ['Zabha', 'Zacas']) {
    const html = byPath.get(pagePathFor(id));
    assert.match(html, /AMOCAS\.B<\/code><\/td><td>[^<]*\(needs Zabha and Zacas\)/, id);
  }
});

test('two-extension instructions under Zihintntl, Zicfiss, and Zfhmin name both extensions (#871)', () => {
  const cases = [
    ['Zihintntl', 'C.NTL.P1', 'Zca and Zihintntl'],
    ['Zicfiss', 'C.SSPUSH', 'Zcmop and Zicfiss'],
    ['Zfhmin', 'FCVT.H.Q', 'Q and Zfhmin'],
  ];
  for (const [id, mnemonic, needs] of cases) {
    const html = byPath.get(pagePathFor(id));
    const escaped = mnemonic.replaceAll('.', '\\.');
    assert.match(html, new RegExp(`${escaped}<\\/code><\\/td><td>[^<]*\\(needs ${needs}\\)`), id);
  }
});

test('every .RV32 instruction row shows its base name unless RV64-only (#919)', () => {
  const rv32Rows = extensions.flatMap((ext) =>
    Object.keys(ext.instructions ?? {})
      .filter((mnemonic) => /\.rv32$/i.test(mnemonic))
      .map((mnemonic) => ({ extId: ext.id, mnemonic })),
  );
  const uniqueRows = new Set(rv32Rows.map((row) => row.mnemonic));
  assert.ok(uniqueRows.size >= 11, `expected at least 11 .RV32 rows, found ${uniqueRows.size}`);

  for (const { extId, mnemonic } of rv32Rows) {
    const html = byPath.get(pagePathFor(extId));
    const escaped = mnemonic.replaceAll('.', '\\.');
    const match = html.match(new RegExp(`<tr><td><code>${escaped}</code></td><td>([^<]*)</td>`));
    assert.ok(match, `${extId}: missing table row for ${mnemonic}`);
    const name = match[1];
    if (RV64_FORM_TEXT[mnemonic.toLowerCase()]) {
      assert.equal(name, '', `${extId} ${mnemonic} must keep an empty name`);
    } else {
      assert.ok(name.length > 0, `${extId} ${mnemonic} has an empty name`);
      assert.doesNotMatch(name, / \(RV64 encoding\)$/, `${extId} ${mnemonic} kept RV64 suffix`);
    }
  }

  assert.match(byPath.get(pagePathFor('Zilsd')), /LD\.RV32<\/code><\/td><td>Load doubleword<\/td>/);
  assert.match(
    byPath.get(pagePathFor('Zilsd')),
    /SD\.RV32<\/code><\/td><td>Store doubleword<\/td>/,
  );
  assert.match(
    byPath.get(pagePathFor('Zbkb')),
    /REV8\.RV32<\/code><\/td><td>Byte-reverse register<\/td>/,
  );

  const [group] = Object.keys(inputs.catalog);
  const placeholderHtml = buildStaticPages({
    ...inputs,
    catalog: {
      [group]: [
        {
          id: 'Xplaceholder',
          name: 'Xplaceholder',
          instructions: {
            'FOO.RV32': {
              encoding: '0'.repeat(32),
              match: '0x0',
              mask: '0x0',
              extension: ['rv32'],
            },
          },
        },
      ],
    },
    metadata: {
      foo: { long_name: 'No synopsis available' },
    },
  }).pages[0].html;
  assert.match(placeholderHtml, /FOO\.RV32<\/code><\/td><td><\/td>/);
});

test('catalogue text is escaped, not injected as markup', () => {
  const [group] = Object.keys(inputs.catalog);
  const hostile = {
    ...inputs,
    catalog: {
      [group]: [
        { id: 'Xtest', name: 'Xtest', short: '<b>x</b>', desc: 'a < b & "c"', instructions: {} },
      ],
    },
  };
  const html = buildStaticPages(hostile).pages[0].html;
  assert.ok(!html.includes('<b>x</b>'));
  assert.ok(html.includes('a &lt; b &amp; &quot;c&quot;'));
});

test('the sitemap lists the app and every page, and nothing else', () => {
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const expected = [SITE_URL, ...extensions.map((e) => `${SITE_URL}ext/${e.id.toLowerCase()}/`)];
  assert.deepEqual(locs.sort(), expected.sort());
});

test('the index placed in index.html links to every page', () => {
  for (const ext of extensions) {
    assert.ok(indexHtml.includes(`href="ext/${ext.id.toLowerCase()}/"`), `${ext.id} missing`);
  }
});

// A renamed extension's old page used to disappear on the next deploy, so its
// published URL returned 404 (#858).
const assertRedirects = (actual, renamed) => {
  assert.deepEqual(
    actual.map((r) => r.path),
    [...renamed.keys()].map(pagePathFor),
  );
  [...renamed.values()].forEach((newId, i) => {
    const { path, html } = actual[i];
    const url = `${SITE_URL}ext/${newId.toLowerCase()}/`;
    assert.ok(html.includes(`<link rel="canonical" href="${url}">`), `${path}: wrong canonical`);
    assert.ok(
      html.includes(`<meta http-equiv="refresh" content="0; url=${url}">`),
      `${path}: wrong refresh`,
    );
    assert.ok(html.includes(`<a href="${url}">${newId}</a>`), `${path}: no link to the new page`);
  });
};

test('every renamed extension id has one page that redirects to its new page', () => {
  assertRedirects(redirects, RENAMED_EXTENSION_IDS);
  const renamed = new Map([
    ['zoldone', 'Zba'],
    ['zoldtwo', 'Zbb'],
  ]);
  assertRedirects(buildStaticPages({ ...inputs, renamed }).redirects, renamed);
});

test('a redirect points to a catalogue extension and never replaces a page', () => {
  const ids = new Set(extensions.map((e) => e.id));
  for (const [oldId, newId] of RENAMED_EXTENSION_IDS) {
    assert.ok(ids.has(newId), `${oldId} redirects to ${newId}, which is not in the catalogue`);
  }
  for (const { path } of redirects) assert.ok(!byPath.has(path), `${path} is also a real page`);
});

test('old ids are in neither the sitemap nor the index', () => {
  assert.equal(redirects.length, RENAMED_EXTENSION_IDS.size);
  for (const { path } of redirects) {
    const dir = path.replace(/index\.html$/, '');
    assert.ok(!sitemap.includes(`/${dir}<`), `${dir} is in the sitemap`);
    assert.ok(!indexHtml.includes(`href="${dir}"`), `${dir} is in the index`);
  }
});

test('browsers that run JavaScript never see the crawler index', async () => {
  // Without this, the index shows until the 2 MB bundle loads and React
  // replaces it, a visible flash of a link list on every page load (#392).
  const { readFileSync } = await import('node:fs');
  const template = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(indexHtml.startsWith('<main class="static-index">'));
  assert.ok(template.includes("document.documentElement.classList.add('js')"));
  assert.ok(template.includes('.js .static-index{display:none}'));
  assert.ok(
    template.indexOf('.static-index{display:none}') < template.indexOf('<%= staticIndexHtml %>'),
    'the hiding rule must come before the index it hides',
  );
});
