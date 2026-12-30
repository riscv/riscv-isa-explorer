/**
 * The graph is checked on every commit, in two ways.
 *
 * Structural: the shipped graph must be well formed and must cover every
 * extension in the catalog. That second half is the point — adding an extension
 * without adding its node fails the build, so the graph cannot quietly rot into
 * the stale table it replaced.
 *
 * Traversal: the walk must report what it did. Silent behaviour is the bug we
 * are fixing, so each traversal test asserts on the diagnostics, not just the
 * resulting set.
 *
 * Every validation rule also has a negative test built on a deliberately broken
 * fixture. A checker nobody has watched fail is a checker nobody knows works.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEPENDENCY_GRAPH,
  EDGE_SOURCES,
  SMART_DEPENDENCIES,
  INCOMPATIBLE_WITH,
  validateGraph,
  resolveSelection,
  closure,
  conditionallyImplied,
  explain,
  resolveParams,
  impliedVlen,
  vlenExtension,
} from '../src/isaGraph.js';
import { PROFILES } from '../src/profiles.js';
import { buildIsaConfigYaml } from '../src/exportUtils.js';

import { fileURLToPath } from 'node:url';

const catalogIds = (() => {
  const file = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'src',
    'riscv_extensions.json',
  );
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const ids = [];
  for (const group of Object.values(catalog)) {
    if (Array.isArray(group)) group.forEach((entry) => entry?.id && ids.push(entry.id));
  }
  return ids;
})();

/** Minimal well-formed graph for negative tests to corrupt. */
function fixture(nodes) {
  return { version: 1, nodes };
}
const cite = (ext, ref = 'test fixture') => ({ ext, src: 'udb', ref });

// ---------------------------------------------------------------------------
// The shipped graph
// ---------------------------------------------------------------------------

test('Smidctrl cites UDB for both machine interrupt dependencies', () => {
  const requires = DEPENDENCY_GRAPH.nodes.Smidctrl?.requires;
  const ref = 'Smidctrl.yaml requirements.extension';
  assert.deepEqual(requires, [cite('Smaia', ref), cite('Smcsrind', ref)]);
});

test('every edge source is declared in the graph provenance block', () => {
  // An edge carrying src: "clang" while `sources` lists only udb and isa-manual
  // leaves a reader unable to tell what that edge rests on — and the three do
  // not carry equal weight. Whatever an edge cites, the block must explain.
  const used = new Set();
  for (const node of Object.values(DEPENDENCY_GRAPH.nodes ?? {})) {
    for (const e of node.requires ?? []) if (e.src) used.add(e.src);
    for (const e of node.conflicts ?? []) if (e.src) used.add(e.src);
    for (const c of node.choices ?? [])
      for (const o of c.options ?? []) if (o?.src) used.add(o.src);
  }
  const declared = new Set(Object.keys(DEPENDENCY_GRAPH.sources ?? {}));
  const undeclared = [...used].filter((s) => !declared.has(s)).sort();
  assert.deepEqual(undeclared, [], 'edges cite sources the provenance block does not describe');
  assert.ok(used.size > 0, 'expected at least one sourced edge');
});

test('shipped graph is structurally valid', () => {
  const { errors, stats } = validateGraph(DEPENDENCY_GRAPH);
  assert.deepEqual(errors, [], `graph has structural errors:\n  ${errors.join('\n  ')}`);
  assert.ok(stats.nodes > 200, `expected the full catalog, got ${stats.nodes} nodes`);
  assert.ok(stats.edges > 0, 'graph has no edges at all');
  assert.ok(
    stats.unverified <= 51,
    `unverified graph nodes increased from the audited ceiling of 51 to ${stats.unverified}`,
  );
});

test('every catalog extension has a graph node', () => {
  // The gate. A new extension without a node fails here, by design.
  const { errors } = validateGraph(DEPENDENCY_GRAPH, catalogIds);
  const missing = errors.filter((e) => e.includes('no graph node'));
  assert.deepEqual(missing, [], `extensions missing from the graph:\n  ${missing.join('\n  ')}`);
});

test('every edge cites a source', () => {
  for (const [id, node] of Object.entries(DEPENDENCY_GRAPH.nodes)) {
    for (const edge of node.requires ?? []) {
      assert.ok(edge.ref?.trim(), `${id} -> ${edge.ext} has no citation`);
      // Read the permitted set from the module rather than restating it, so
      // adding a source in one place cannot leave the other behind.
      assert.ok(EDGE_SOURCES.has(edge.src), `${id} -> ${edge.ext} has src "${edge.src}"`);
    }
  }
});

test('known dependencies survived the move off the hand-written table', () => {
  // Spot-checks of edges the old table asserted, so a bad regeneration is loud.
  assert.deepEqual(SMART_DEPENDENCIES.D, ['F']);
  assert.ok(SMART_DEPENDENCIES.F.includes('Zicsr'), 'F -> Zicsr lost');
  assert.ok(SMART_DEPENDENCIES.Zfh.includes('Zfhmin'), 'Zfh -> Zfhmin lost');
  assert.ok(closure('Q').has('F'), 'Q should reach F transitively');
  assert.ok(INCOMPATIBLE_WITH.RV32E.includes('F'), 'RV32E/F conflict lost');
});

test('Zvkgs depends on Zvkg, so it brings a vector unit with it', () => {
  // The Zvkgs proposal (riscv/riscv-isa-manual#2369, not merged) and clang both
  // say Zvkgs requires Zvkg. UDB has no Zvkgs.yaml, so the edge is ours.
  // Without it, Zvkgs alone resolved to rv64i_zvkgs with no vector ISA.
  assert.deepEqual(SMART_DEPENDENCIES.Zvkgs, ['Zvkg']);
  assert.equal(DEPENDENCY_GRAPH.nodes.Zvkgs.requires[0].src, 'clang', 'not in the merged manual');
  const { resolved } = resolveSelection({ selected: ['RV64I', 'Zvkgs'], base: 'RV64I' });
  for (const id of ['Zvkg', 'Zve32x', 'Zicsr']) {
    assert.ok(resolved.includes(id), `Zvkgs should pull in ${id}`);
  }
});

test('requirements nested under allOf are read, not skipped', () => {
  // UDB writes `requirements: {allOf: [{extension: {name: Zvl32b}}, {param: ...}]}`
  // as well as the flatter `requirements: {extension: {name: F}}`. Reading only
  // the second loses ~44 blocks, the whole Zvl*b chain among them.
  assert.deepEqual(SMART_DEPENDENCIES.Zvl64b, ['Zvl32b']);
  assert.deepEqual(SMART_DEPENDENCIES.Zvl128b, ['Zvl64b']);
  assert.ok(closure('Zvl1024b').has('Zvl32b'), 'the VLEN chain should be transitive');
  assert.ok(closure('Zvl65536b').has('Zvl1024b'), 'the chain continues past 1024 bits');
  assert.deepEqual(SMART_DEPENDENCIES.Sv39, ['S']);
  assert.deepEqual(SMART_DEPENDENCIES.Za64rs, ['Za128rs']);
});

test('conditional requirements are not flattened into hard edges', () => {
  // C.yaml reads "Zca, and (not F or xlen 64 or Zcf), and (not D or Zcd)".
  // Flattening yields "C requires F and D", which is false — C is legal with
  // neither. Only the unconditional member is an edge.
  assert.deepEqual(SMART_DEPENDENCIES.C, ['Zca']);
  const c = DEPENDENCY_GRAPH.nodes.C;
  assert.equal(c.conditionalRequirements, true, 'C should be marked as having conditions we drop');

  // Supm and Zicfiss use if/then implications; only the unconditional part is an edge.
  assert.deepEqual(SMART_DEPENDENCIES.Supm, ['U']);
  assert.deepEqual(SMART_DEPENDENCIES.Zicfiss.sort(), ['Zaamo', 'Zicsr', 'Zimop']);
  assert.equal(DEPENDENCY_GRAPH.nodes.Zicfiss.conditionalRequirements, true);
});

test('what every branch of a choice requires is required outright', () => {
  // Zce's version block is a oneOf of three whole configurations that differ
  // only in xlen and F. All three demand Zca, Zcb, Zcmp and Zcmt, so those are
  // real edges — dropping the group entirely would understate them as zero.
  assert.deepEqual(SMART_DEPENDENCIES.Zce.sort(), ['Zca', 'Zcb', 'Zcmp', 'Zcmt']);
  const zce = DEPENDENCY_GRAPH.nodes.Zce;
  assert.equal(zce.conditionalRequirements, true, 'the branch-specific parts are still dropped');
  assert.equal(zce.verified, undefined, 'an unmodelled conditional is not a verified absence');
  // Nothing that appears in only some branches leaks in.
  assert.ok(!SMART_DEPENDENCIES.Zce.includes('F'), 'F is only in one branch');
  assert.ok(!SMART_DEPENDENCIES.Zce.includes('Zcf'), 'Zcf is only in one branch');
});

test('UDB negations become conflicts, not dependencies', () => {
  // Zfinx declares "Zicsr, and not F" — it replaces the F register file. Read
  // as a dependency this inverts into "Zfinx requires F", which would build an
  // architecturally invalid config.
  assert.deepEqual(SMART_DEPENDENCIES.Zfinx, ['Zicsr']);
  assert.deepEqual(INCOMPATIBLE_WITH.Zfinx, ['F']);
  assert.deepEqual(INCOMPATIBLE_WITH.Zhinxmin, ['Zfhmin']);
  assert.deepEqual(INCOMPATIBLE_WITH.Zcmp, ['Zcd']);

  // A negation inside a condition is NOT an absolute exclusion: C's
  // "anyOf[not F, xlen 64, Zcf]" does not make C incompatible with F.
  assert.equal(INCOMPATIBLE_WITH.C, undefined, 'C must not be marked incompatible with F');

  const result = resolveSelection({ selected: ['Zfinx', 'F'] });
  assert.ok(
    result.conflicts.some((c) => c.ext === 'F' && c.with === 'Zfinx'),
    `selecting Zfinx with F should conflict, got ${JSON.stringify(result.conflicts)}`,
  );
});

test('the Zvl divergence against clang is closed in the graph', () => {
  // clang and UDB both imply a minimum-VLEN token for the Zve* profiles; the
  // old table did not, and carried the gap in a KNOWN_DIVERGENCES ratchet.
  assert.ok(closure('Zve32x').has('Zvl32b'), 'Zve32x should require Zvl32b');
  assert.ok(closure('Zve64x').has('Zvl64b'), 'Zve64x should require Zvl64b');
  assert.ok(closure('V').has('Zvl32b'), 'V should reach Zvl32b transitively');
});

test('a standalone Zvl floor reports that a concrete vector ISA provider is required', () => {
  for (const id of [
    'Zvl32b',
    'Zvl64b',
    'Zvl128b',
    'Zvl256b',
    'Zvl512b',
    'Zvl1024b',
    'Zvl2048b',
    'Zvl4096b',
    'Zvl8192b',
    'Zvl16384b',
    'Zvl32768b',
    'Zvl65536b',
  ]) {
    const result = resolveSelection({ selected: [id] });
    assert.ok(
      result.choices.some((choice) => choice.node === id && !choice.satisfiedBy && !choice.applied),
      `${id} should expose its unsatisfied vector-provider choice`,
    );
  }

  const withV = resolveSelection({ selected: ['Zvl256b', 'V'] });
  assert.ok(
    withV.choices.some((choice) => choice.node === 'Zvl256b' && choice.satisfiedBy === 'V'),
    'an explicitly selected V should satisfy the provider choice',
  );
});

test('RV32-only encodings conflict with wider base ISAs', () => {
  for (const ext of ['Zcf', 'Zclsd', 'Zilsd']) {
    const result = resolveSelection({ selected: ['RV64I', ext], base: 'RV64I' });
    assert.ok(
      result.conflicts.some((conflict) => conflict.with === ext && conflict.ext === 'RV64I'),
      `${ext} should conflict with RV64I`,
    );
  }
});

test('RV64-only supervisor and pointer-masking extensions conflict with RV32 bases', () => {
  const rv64Only = [
    ['Sv39'],
    ['Sv48'],
    ['Sv57'],
    ['Svnapot'],
    ['Svpbmt', 'Sv39'],
    ['Svrsw60t59b'],
    ['Svukte'],
    ['Smmpm'],
    ['Smnpm'],
    ['Ssnpm'],
    ['Sspm'],
    ['Supm'],
    ['Ssu64xl'],
  ];

  for (const base of ['RV32I', 'RV32E']) {
    for (const exts of rv64Only) {
      const result = resolveSelection({ selected: [base, ...exts], base });
      assert.ok(
        result.conflicts.some((conflict) => conflict.ext === base),
        `${exts.join(' + ')} should conflict with ${base}`,
      );
    }
  }

  for (const exts of rv64Only) {
    const result = resolveSelection({ selected: ['RV64I', ...exts], base: 'RV64I' });
    assert.deepEqual(
      result.conflicts,
      [],
      `${exts.join(' + ')} should be allowed on RV64I, got ${JSON.stringify(result.conflicts)}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Structural validation — negative tests
// ---------------------------------------------------------------------------

test('validation catches a dangling edge', () => {
  const { errors } = validateGraph(fixture({ A: { requires: [cite('Nope')] } }));
  assert.ok(
    errors.some((e) => e.includes('dangling edge')),
    `expected a dangling-edge error, got: ${errors}`,
  );
});

test('validation catches a self-edge', () => {
  const { errors } = validateGraph(fixture({ A: { requires: [cite('A')] } }));
  assert.ok(
    errors.some((e) => e.includes('requires itself')),
    `got: ${errors}`,
  );
});

test('validation catches a cycle', () => {
  const { errors } = validateGraph(
    fixture({
      A: { requires: [cite('B')] },
      B: { requires: [cite('C')] },
      C: { requires: [cite('A')] },
    }),
  );
  const cycles = errors.filter((e) => e.startsWith('dependency cycle'));
  assert.equal(cycles.length, 1, `expected exactly one cycle, got: ${errors}`);
  assert.match(cycles[0], /A -> B -> C -> A/);
});

test('a co-requisite pair marked on both sides is not a cycle', () => {
  // Smcdeleg and Ssccfg: UDB has each require the other, by design.
  const co = (ext) => ({ ...cite(ext), corequisite: true });
  const pair = validateGraph(fixture({ A: { requires: [co('B')] }, B: { requires: [co('A')] } }));
  assert.deepEqual(pair.errors, []);
  // Marked on one side only: the loop is still a cycle, and the flag is wrong.
  const oneSided = validateGraph(
    fixture({ A: { requires: [co('B')] }, B: { requires: [cite('A')] } }),
  );
  assert.ok(
    oneSided.errors.some((e) => e.startsWith('dependency cycle')),
    `${oneSided.errors}`,
  );
  assert.ok(
    oneSided.errors.some((e) => e.includes('marked corequisite')),
    `${oneSided.errors}`,
  );
  // A real cycle through a marked pair is still caught.
  const through = validateGraph(
    fixture({
      A: { requires: [co('B')] },
      B: { requires: [co('A'), cite('C')] },
      C: { requires: [cite('B')] },
    }),
  );
  assert.ok(
    through.errors.some((e) => /B -> C -> B/.test(e)),
    `${through.errors}`,
  );
});

test('validation catches an uncited edge', () => {
  const { errors } = validateGraph(
    fixture({
      A: { requires: [{ ext: 'B', src: 'udb' }] },
      B: { requires: [], verified: 'udb' },
    }),
  );
  assert.ok(
    errors.some((e) => e.includes('missing "ref"')),
    `got: ${errors}`,
  );
});

test('validation catches an unknown provenance value', () => {
  const { errors } = validateGraph(
    fixture({
      A: { requires: [{ ext: 'B', src: 'vibes', ref: 'trust me' }] },
      B: { requires: [], verified: 'udb' },
    }),
  );
  assert.ok(
    errors.some((e) => e.includes('is not one of')),
    `got: ${errors}`,
  );
});

test('validation catches a one-of default outside its own options', () => {
  const { errors } = validateGraph(
    fixture({
      A: {
        requires: [],
        requiresOneOf: [{ options: ['B', 'C'], default: 'D', src: 'udb', ref: 'x' }],
      },
      B: { requires: [], verified: 'udb' },
      C: { requires: [], verified: 'udb' },
      D: { requires: [], verified: 'udb' },
    }),
  );
  assert.ok(
    errors.some((e) => e.includes('is not among its options')),
    `got: ${errors}`,
  );
});

test('validation catches a duplicate edge', () => {
  const { errors } = validateGraph(
    fixture({
      A: { requires: [cite('B'), cite('B')] },
      B: { requires: [], verified: 'udb' },
    }),
  );
  assert.ok(
    errors.some((e) => e.includes('duplicate edge')),
    `got: ${errors}`,
  );
});

test('a node with no dependencies and no verified marker warns but does not fail', () => {
  const { errors, warnings } = validateGraph(fixture({ A: { requires: [] } }));
  assert.deepEqual(errors, []);
  assert.ok(
    warnings.some((w) => w.includes('checked, or assumed')),
    `got: ${warnings}`,
  );
});

// ---------------------------------------------------------------------------
// Traversal
// ---------------------------------------------------------------------------

test('traversal reports what it implied, and why', () => {
  const result = resolveSelection({ selected: ['D'] });
  assert.ok(result.resolved.includes('F'), 'D should pull in F');
  assert.ok(result.resolved.includes('Zicsr'), 'and Zicsr transitively through F');
  assert.deepEqual(explain('F', result).split(' -> '), ['D', 'F']);
  assert.deepEqual(explain('Zicsr', result).split(' -> '), ['D', 'F', 'Zicsr']);
  assert.equal(explain('D', result), 'D was selected directly');
});

test('privilege levels resolve transitively', () => {
  // The ISA builder walked dependencies one level deep, so selecting S added U
  // but selecting H added only S — U went missing because it is reached through
  // S. Anything that resolves a selection must take the whole closure.
  const s = resolveSelection({ selected: ['S'] });
  assert.ok(s.resolved.includes('U'), 'S requires U');

  const h = resolveSelection({ selected: ['H'] });
  assert.ok(h.resolved.includes('S'), 'H requires S');
  assert.ok(h.resolved.includes('U'), 'H requires U transitively, through S');
  assert.deepEqual(explain('U', h).split(' -> '), ['H', 'S', 'U']);
});

test('deep chains resolve completely, not one level down', () => {
  // Zve64d used to yield only D and Zve64f. Everything below that was dropped.
  const r = resolveSelection({ selected: ['Zve64d'] });
  for (const required of ['D', 'F', 'Zicsr', 'Zve32f', 'Zve32x', 'Zve64x', 'Zvl32b', 'Zvl64b']) {
    assert.ok(r.resolved.includes(required), `Zve64d should pull in ${required}`);
  }
  const q = resolveSelection({ selected: ['Q'] });
  assert.ok(q.resolved.includes('F') && q.resolved.includes('Zicsr'), 'Q -> D -> F -> Zicsr');
});

test('traversal explains a conflict with the path that caused it', () => {
  // The case that used to vanish silently: nothing the user picked is F, but
  // Zve64d reaches it through D, and RV32E has no F registers.
  const result = resolveSelection({ selected: ['Zve64d'], base: 'RV32E' });
  const conflict = result.conflicts.find((c) => c.ext === 'F');
  assert.ok(conflict, `expected an F conflict, got ${JSON.stringify(result.conflicts)}`);
  assert.equal(conflict.with, 'RV32E');
  assert.deepEqual(conflict.path, ['Zve64d', 'D', 'F']);
  assert.ok(conflict.ref.includes('GPR'), 'the conflict should carry its citation');
});

test('traversal explains a conflict when the declaring extension is implied (Supm -> Smnpm)', () => {
  const result = resolveSelection({ selected: ['RV32I', 'Supm'], base: 'RV32I' });
  const conflict = result.conflicts.find((c) => c.with === 'Smnpm');
  assert.ok(conflict, `expected an Smnpm conflict, got ${JSON.stringify(result.conflicts)}`);
  assert.equal(conflict.ext, 'RV32I');
  assert.equal(conflict.with, 'Smnpm');
  assert.deepEqual(conflict.path, ['Supm', 'Smnpm']);
});

test('traversal explains a conflict when the target is directly selected and the holder is implied (F + Zdinx -> Zfinx)', () => {
  const result = resolveSelection({ selected: ['RV64I', 'F', 'Zdinx'], base: 'RV64I' });
  const conflict = result.conflicts.find((c) => c.ext === 'F' && c.with === 'Zfinx');
  assert.ok(conflict, `expected an F/Zfinx conflict, got ${JSON.stringify(result.conflicts)}`);
  assert.equal(conflict.ext, 'F');
  assert.equal(conflict.with, 'Zfinx');
  assert.deepEqual(conflict.path, ['Zdinx', 'Zfinx']);
});

test('traversal preserves single-element conflict path when both sides are directly selected', () => {
  const result = resolveSelection({ selected: ['RV64I', 'F', 'Zfinx'], base: 'RV64I' });
  const conflict = result.conflicts.find((c) => c.ext === 'F' && c.with === 'Zfinx');
  assert.ok(conflict, `expected an F/Zfinx conflict, got ${JSON.stringify(result.conflicts)}`);
  assert.deepEqual(conflict.path, ['F']);
});

test('traversal explains multi-hop and mixed direct/implied conflicts (Sv57, Zclsd)', () => {
  const sv57 = resolveSelection({ selected: ['RV32I', 'Sv57'], base: 'RV32I' });
  const sv39Conflict = sv57.conflicts.find((c) => c.with === 'Sv39');
  assert.ok(sv39Conflict, `expected an Sv39 conflict, got ${JSON.stringify(sv57.conflicts)}`);
  assert.equal(sv39Conflict.ext, 'RV32I');
  assert.deepEqual(sv39Conflict.path, ['Sv57', 'Sv48', 'Sv39']);

  const zclsd = resolveSelection({ selected: ['RV64I', 'Zclsd'], base: 'RV64I' });
  const zclsdDirect = zclsd.conflicts.find((c) => c.with === 'Zclsd');
  const zilsdImplied = zclsd.conflicts.find((c) => c.with === 'Zilsd');
  assert.ok(zclsdDirect && zilsdImplied, `expected Zclsd and Zilsd conflicts, got ${JSON.stringify(zclsd.conflicts)}`);
  assert.deepEqual(zclsdDirect.path, ['RV64I']);
  assert.deepEqual(zilsdImplied.path, ['Zclsd', 'Zilsd']);
});

test('no conflict is reported when the base has no quarrel with the selection', () => {
  const result = resolveSelection({ selected: ['Zve64d'], base: 'RV64I' });
  assert.deepEqual(result.conflicts, []);
});

test('traversal flags a selection another selection already implies', () => {
  const result = resolveSelection({ selected: ['D', 'F'] });
  const redundant = result.redundant.find((r) => r.ext === 'F');
  assert.ok(redundant, `expected F to be redundant, got ${JSON.stringify(result.redundant)}`);
  assert.deepEqual(redundant.impliedBy, ['D']);
  // D itself is not redundant — nothing else selected implies it.
  assert.ok(!result.redundant.some((r) => r.ext === 'D'));
});

test('an unsatisfied one-of group applies its documented default', () => {
  const result = resolveSelection({ selected: ['Svpbmt'] });
  const choice = result.choices.find((c) => c.node === 'Svpbmt');
  assert.ok(choice, 'Svpbmt should present a choice group');
  assert.equal(choice.satisfiedBy, null, 'nothing in the selection satisfies it');
  assert.equal(choice.applied, 'Sv39', 'the weakest option is the honest default');
  assert.ok(result.resolved.includes('Sv39'));
});

test('a one-of group already satisfied does not add the default', () => {
  const result = resolveSelection({ selected: ['Svpbmt', 'Sv48'] });
  const choice = result.choices.find((c) => c.node === 'Svpbmt');
  assert.equal(choice.satisfiedBy, 'Sv48');
  assert.equal(choice.applied, null, 'must not pull in Sv39 when Sv48 already satisfies the group');
});

test('one-of defaults can be turned off for callers that want to prompt', () => {
  const result = resolveSelection({ selected: ['Svpbmt'], applyChoiceDefaults: false });
  const choice = result.choices.find((c) => c.node === 'Svpbmt');
  assert.equal(choice.applied, null);
  assert.ok(!result.resolved.includes('Sv39'), 'nothing should be auto-added');
});

test('a choice between Sscsrind and Smcsrind defaults to the weaker Sscsrind', () => {
  // Smcsrind is a superset of Sscsrind (riscv-unified-db#2802). The seeder's
  // alphabetical fallback picked Smcsrind, adding a machine-level extension to
  // three supervisor-level ones that only need the subset (#566).
  const groups = Object.entries(DEPENDENCY_GRAPH.nodes).flatMap(([id, node]) =>
    (node.requiresOneOf ?? [])
      .filter((g) => g.options.includes('Sscsrind') && g.options.includes('Smcsrind'))
      .map((g) => [id, g.default]),
  );
  assert.ok(groups.length >= 3, `expected Ssccfg, Smcdeleg and Ssctr, found ${groups}`);
  for (const [id, chosen] of groups) assert.equal(chosen, 'Sscsrind', `${id} default`);

  const result = resolveSelection({ selected: ['RV64I', 'Ssccfg'], base: 'RV64I' });
  assert.ok(result.resolved.includes('Sscsrind'), 'Ssccfg should pull in Sscsrind');
  assert.ok(!result.resolved.includes('Smcsrind'), 'and not the Smcsrind superset');
});

for (const ext of ['Svade', 'Svadu']) {
  test(`RV64I + ${ext} applies Sv39, not Sv32`, () => {
    const result = resolveSelection({ selected: ['RV64I', ext], base: 'RV64I' });
    const choice = result.choices.find((c) => c.node === ext);
    assert.equal(choice.applied, 'Sv39', 'the default must match the base XLEN');
    assert.ok(result.resolved.includes('Sv39'));
    assert.ok(!result.resolved.includes('Sv32'), 'Sv32 is an RV32-only mode');
  });
}

test('RV32I + Svade still applies Sv32', () => {
  const result = resolveSelection({ selected: ['RV32I', 'Svade'], base: 'RV32I' });
  const choice = result.choices.find((c) => c.node === 'Svade');
  assert.equal(choice.applied, 'Sv32');
  assert.ok(!result.resolved.includes('Sv39'));
});

// Sv48 and Sv57 reach SXLEN 64 only through Sv39, so the check covers the
// closure. When the base is known and nothing fits, the choice stays open.
test('RV32I + Svpbmt applies no satp mode', () => {
  const result = resolveSelection({ selected: ['RV32I', 'Svpbmt'], base: 'RV32I' });
  const choice = result.choices.find((c) => c.node === 'Svpbmt');
  assert.equal(choice.applied, null, 'every option needs SXLEN 64');
  assert.ok(!result.resolved.includes('Sv39'));
  assert.ok(!result.resolved.includes('Sv48'));
});

test('RV128I + Svade applies no satp mode', () => {
  const result = resolveSelection({ selected: ['RV128I', 'Svade'], base: 'RV128I' });
  const choice = result.choices.find((c) => c.node === 'Svade');
  assert.equal(choice.applied, null, 'no option has SXLEN 128');
  assert.ok(!result.resolved.includes('Sv32'));
});

test('Svade with no base still applies the default Sv32', () => {
  const result = resolveSelection({ selected: ['Svade'] });
  const choice = result.choices.find((c) => c.node === 'Svade');
  assert.equal(choice.applied, 'Sv32');
});

test('RV64I + Svade keeps Sv32 when it is picked explicitly', () => {
  const result = resolveSelection({ selected: ['RV64I', 'Svade', 'Sv32'], base: 'RV64I' });
  const choice = result.choices.find((c) => c.node === 'Svade');
  assert.equal(choice.satisfiedBy, 'Sv32', 'an explicit pick is respected');
  assert.equal(choice.applied, null);
  assert.ok(result.resolved.includes('Sv32'));
});

test('an unknown extension is reported, not thrown', () => {
  const result = resolveSelection({ selected: ['Znotreal', 'D'] });
  assert.ok(result.unknown.some((u) => u.ext === 'Znotreal'));
  assert.ok(result.resolved.includes('F'), 'the rest of the selection still resolves');
});

test('traversal survives a cyclic graph instead of hanging', () => {
  const cyclic = fixture({
    A: { requires: [cite('B')] },
    B: { requires: [cite('A')] },
  });
  const result = resolveSelection({ selected: ['A'], graph: cyclic });
  assert.deepEqual(result.resolved.sort(), ['A', 'B']);
  assert.deepEqual([...closure('A', cyclic)].sort(), ['B']);
});

test('the implied path is the shortest one', () => {
  // C is reachable as A->C and as A->B->C; the explanation should be the former.
  const graph = fixture({
    A: { requires: [cite('B'), cite('C')] },
    B: { requires: [cite('C')] },
    C: { requires: [], verified: 'udb' },
  });
  const result = resolveSelection({ selected: ['A'], graph });
  assert.deepEqual(explain('C', result).split(' -> '), ['A', 'C']);
});

// ---------------------------------------------------------------------------
// Implementation parameters
// ---------------------------------------------------------------------------

test('the graph carries the parameters UDB attaches to extensions', () => {
  const withParams = Object.entries(DEPENDENCY_GRAPH.nodes).filter(([, n]) => n.params?.length);
  assert.ok(
    withParams.length >= 20,
    `expected UDB's parameter constraints, found ${withParams.length}`,
  );
  for (const [id, node] of withParams) {
    for (const prm of node.params) {
      assert.ok(prm.name, `${id}: a parameter with no name`);
      assert.ok(
        ['greaterThanOrEqual', 'includes', 'oneOf', 'equal'].includes(prm.kind),
        `${id}/${prm.name}: unknown constraint kind "${prm.kind}"`,
      );
      assert.equal(prm.src, 'udb', `${id}/${prm.name} should cite UDB`);
    }
  }
});

test('VLEN is the maximum floor across the selection, not the last one seen', () => {
  // Zvl32b, Zvl64b and Zvl128b all appear once V is selected. The answer is
  // 128, not 32: these are floors, and the largest wins.
  const { resolved } = resolveSelection({ selected: ['RV64I', 'V'], base: 'RV64I' });
  assert.equal(impliedVlen(resolved), 128);

  assert.equal(
    impliedVlen(resolveSelection({ selected: ['RV64I', 'Zve32x'], base: 'RV64I' }).resolved),
    32,
  );
  assert.equal(
    impliedVlen(resolveSelection({ selected: ['RV64I', 'Zve64d'], base: 'RV64I' }).resolved),
    64,
  );

  // No vector extension means no constraint at all, which is not the same as 0.
  assert.equal(impliedVlen(['RV64I', 'M']), null);
});

test('oneOf constraints intersect, so the stricter extension wins', () => {
  // Za64rs permits two reservation strategies, Za128rs three. Together only the
  // two both allow are legal — a union here would let through a configuration
  // neither extension accepts.
  const params = resolveParams(['Za64rs', 'Za128rs']);
  const lrsc = params.find((p) => p.name === 'LRSC_RESERVATION_STRATEGY');
  assert.ok(lrsc, 'LRSC_RESERVATION_STRATEGY should be constrained');
  assert.equal(lrsc.kind, 'oneOf');
  assert.equal(lrsc.value.length, 2);
  assert.ok(!lrsc.value.some((v) => /128-byte/.test(v)), 'Za64rs forbids the 128-byte strategy');
  assert.deepEqual(lrsc.from.sort(), ['Za128rs', 'Za64rs']);
});

test('includes constraints union, because each is a separate demand', () => {
  // Sv32 needs SXLEN to offer 32, Sv39 needs 64. Supporting both means offering
  // both, so these accumulate rather than narrow.
  const sxlen = resolveParams(['Sv32', 'Sv39']).find((p) => p.name === 'SXLEN');
  assert.equal(sxlen.kind, 'includes');
  assert.deepEqual(
    [...sxlen.value].sort((a, b) => a - b),
    [32, 64],
  );
});

test('vlenExtension maps a width back to the extension that sets it', () => {
  assert.equal(vlenExtension(128), 'Zvl128b');
  assert.equal(vlenExtension(1024), 'Zvl1024b');
  assert.equal(vlenExtension(65536), 'Zvl65536b', 'the table goes up to 65536 bits');
  assert.equal(vlenExtension(48), null, 'there is no Zvl48b');
});

test('a profile reports the parameters it constrains', () => {
  const { resolved } = resolveSelection({ selected: PROFILES.RVA23, base: 'RV64I' });
  const params = resolveParams(resolved);
  const names = params.map((p) => p.name);
  for (const expected of ['VLEN', 'CACHE_BLOCK_SIZE', 'LRSC_RESERVATION_STRATEGY']) {
    assert.ok(names.includes(expected), `RVA23 should constrain ${expected}`);
  }
  assert.deepEqual(
    params.filter((p) => p.conflict),
    [],
    'a ratified profile must not self-conflict',
  );
});

test('lowering VLEN means removing the higher Zvl extensions', () => {
  // The chain is nested — Zvl1024b already implies Zvl128b — so "set 128" can
  // never be "add Zvl128b". Adding it while Zvl1024b is present changes nothing
  // visible, which is exactly how the control was broken.
  const setVlen = (ids, bits) => {
    const desired = new Set(ids);
    for (const w of [32, 64, 128, 256, 512, 1024]) {
      if (bits === null || w > bits) desired.delete(`Zvl${w}b`);
    }
    if (bits !== null) desired.add(`Zvl${bits}b`);
    const base = [...desired].find((x) => /^RV(32|64|128)[IE]$/.test(x)) ?? null;
    return resolveSelection({ selected: [...desired], base }).resolved;
  };

  const at1024 = setVlen(['RV64I'], 1024);
  assert.equal(impliedVlen(at1024), 1024);

  const lowered = setVlen(at1024, 128);
  assert.equal(impliedVlen(lowered), 128, 'lowering must drop the higher Zvl extensions');
  assert.ok(!lowered.includes('Zvl1024b'));
  assert.ok(lowered.includes('Zvl128b'));

  const cleared = setVlen(lowered, null);
  assert.equal(impliedVlen(cleared), null, 'clearing must remove every Zvl extension');
});

test('a vector extension holds the VLEN floor above a lower request', () => {
  // Zve64x requires Zvl64b, so asking for 32 cannot take it below 64. The
  // request is honoured as far as the architecture allows and no further.
  const desired = new Set(['RV64I', 'Zve64x']);
  for (const w of [32, 64, 128, 256, 512, 1024]) if (w > 32) desired.delete(`Zvl${w}b`);
  desired.add('Zvl32b');
  const { resolved } = resolveSelection({ selected: [...desired], base: 'RV64I' });
  assert.equal(impliedVlen(resolved), 64, 'Zve64x should hold the floor at 64');
});

test('a chosen oneOf value reaches the exported configuration', () => {
  // resolveParams narrows the field but cannot pick: LRSC_RESERVATION_STRATEGY
  // rendered as "one of 2" with no way to choose, which was #216. A choice that
  // does not survive export is not a configuration decision, just a highlight.
  // A base ISA is required or the export refuses to build.
  const ids = ['RV64I', 'Za64rs', 'Zic64b'];
  const picked = 'reserve naturally-aligned 64-byte region';
  const catalog = JSON.parse(
    fs.readFileSync(
      path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'riscv_extensions.json'),
      'utf8',
    ),
  );
  const allExts = Object.values(catalog).flat();

  const { yaml } = buildIsaConfigYaml(ids, allExts, {
    paramChoices: { LRSC_RESERVATION_STRATEGY: picked },
  });
  assert.match(yaml, /LRSC_RESERVATION_STRATEGY:/);
  assert.match(yaml, new RegExp(`chosen: "${picked}"`));

  // Without a choice the field is absent rather than guessed at.
  const { yaml: bare } = buildIsaConfigYaml(ids, allExts, {});
  assert.ok(!bare.includes('chosen:'), 'nothing should be chosen when the user has not chosen');

  // A parameter with no decision to make never gains one.
  assert.match(bare, /CACHE_BLOCK_SIZE:/);
});

// ---------------------------------------------------------------------------
// Conditional requirements (#587). UDB writes some requirements as conditions
// ("C requires Zcd when D is present"); closure() cannot see them, so
// resolveSelection() applies them once it knows the rest of the selection.
// ---------------------------------------------------------------------------

const resolvedFor = (selected, base = null) =>
  new Set(resolveSelection({ selected, base }).resolved);

test('C brings Zcd only with D', () => {
  assert.ok(resolvedFor(['RV64I', 'C', 'D'], 'RV64I').has('Zcd'));
  assert.ok(!resolvedFor(['RV64I', 'C'], 'RV64I').has('Zcd'));
  assert.ok(!resolvedFor(['RV64I', 'D'], 'RV64I').has('Zcd'), 'D alone does not need Zcd');
});

test('C brings Zcf only with F on a 32-bit base', () => {
  assert.ok(resolvedFor(['RV32I', 'C', 'F'], 'RV32I').has('Zcf'));
  assert.ok(!resolvedFor(['RV64I', 'C', 'F'], 'RV64I').has('Zcf'), 'Zcf is RV32-only');
  assert.ok(!resolvedFor(['C', 'F']).has('Zcf'), 'an unknown width applies nothing');
});

test('if/then conditions: Zicfiss with U brings S, Supm follows S', () => {
  assert.ok(resolvedFor(['RV64I', 'Zicfiss', 'U'], 'RV64I').has('S'));
  assert.ok(!resolvedFor(['RV64I', 'Zicfiss'], 'RV64I').has('S'));
  const withS = resolvedFor(['RV64I', 'Supm', 'S'], 'RV64I');
  assert.ok(withS.has('Ssnpm') && !withS.has('Smnpm'), 'with S, Supm needs Ssnpm');
  const withoutS = resolvedFor(['RV64I', 'Supm'], 'RV64I');
  assert.ok(withoutS.has('Smnpm') && !withoutS.has('Ssnpm'), 'without S, Smnpm');
});

test('a conditional addition says which extension pulled it in', () => {
  const { implied } = resolveSelection({ selected: ['RV64I', 'C', 'D'], base: 'RV64I' });
  const zcd = implied.find((i) => i.ext === 'Zcd');
  assert.deepEqual(zcd.path, ['C', 'Zcd']);
});

test('every RVA and RVB profile resolves Zcd, and the profile lists it as implied', () => {
  for (const name of ['RVA20', 'RVA22', 'RVA23', 'RVB23']) {
    const base = PROFILES[name].find((id) => /^RV(32|64)I$/.test(id));
    assert.ok(resolvedFor(PROFILES[name], base).has('Zcd'), name);
    const extra = conditionallyImplied(PROFILES[name]);
    assert.ok(
      extra.some((e) => e.ext === 'Zcd' && e.impliedBy.includes('C')),
      `${name}: ${JSON.stringify(extra)}`,
    );
  }
});

test('validateGraph rejects an uncited or dangling conditional edge', () => {
  const graph = {
    nodes: {
      A: {
        requires: [],
        verified: 'udb',
        requiresWhen: [{ ext: 'B', when: { present: ['C'] }, src: 'udb' }],
      },
      B: { requires: [], verified: 'udb' },
    },
  };
  const { errors } = validateGraph(graph);
  assert.ok(
    errors.some((e) => /missing "ref"/.test(e)),
    errors.join('\n'),
  );
  assert.ok(
    errors.some((e) => /unknown C/.test(e)),
    errors.join('\n'),
  );
});

// Requirements UDB writes as IDL, and grouped parameter constraints (#591).
test('IDL requirements become edges, and the node is never marked verified', () => {
  const n = DEPENDENCY_GRAPH.nodes;
  assert.ok(n.Shgatpa.requires.some((e) => e.ext === 'H'));
  assert.ok(n.Shcounterenw.requires.some((e) => e.ext === 'H'));
  const sc = n.Sscounterenw.requires.map((e) => e.ext);
  assert.ok(sc.includes('S') && sc.includes('Zihpm'), sc.join(','));
  for (const id of ['Shgatpa', 'Shcounterenw', 'Sscounterenw', 'Sscofpmf']) {
    assert.equal(n[id].verified, undefined, `${id} still claims verified`);
    assert.equal(n[id].conditionalRequirements, true, id);
  }
  assert.ok(n.Shgatpa.params.some((p) => p.name === 'GSTAGE_MODE_BARE' && p.value === true));
});

test("grouped parameter constraints are kept (Sstvala's)", () => {
  // UDB lists them under one `param: {allOf: [...]}`. The ten every revision
  // has: riscv-unified-db#3054 dropped an eleventh, for breakpoints (#810).
  const names = (DEPENDENCY_GRAPH.nodes.Sstvala.params ?? []).map((p) => p.name);
  const faults = ['INSTRUCTION', 'LOAD', 'STORE_AMO'].flatMap((access) =>
    ['ACCESS_FAULT', 'PAGE_FAULT', 'MISALIGNED'].map(
      (fault) => `REPORT_VA_IN_STVAL_ON_${access}_${fault}`,
    ),
  );
  for (const name of [...faults, 'REPORT_ENCODING_IN_STVAL_ON_ILLEGAL_INSTRUCTION']) {
    assert.ok(names.includes(name), `${name} missing from ${names.join(', ')}`);
  }
});
