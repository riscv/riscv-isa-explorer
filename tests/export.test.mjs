/**
 * The exported configuration file.
 *
 * A real export was 5,974 lines, 97% of it a derived instruction catalogue; its
 * isa_string omitted 14 extensions that march carried while claiming to hold
 * them all; and a timestamp made two exports of one configuration differ.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIsaConfigYaml } from '../src/exportUtils.js';
import {
  COMPILER_COMPAT_NOTES,
  NON_ISA_EXTENSION_IDS,
  parseMarchString,
  SHORTHAND_BUNDLES,
} from '../src/marchUtils.js';
import { resolveSelection } from '../src/isaGraph.js';
import { PROFILES } from '../src/profiles.js';

const ALL = (() => {
  const file = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    'src',
    'riscv_extensions.json',
  );
  return Object.values(JSON.parse(fs.readFileSync(file, 'utf8')))
    .flat()
    .filter(Boolean);
})();
const IDS = new Set(ALL.map((e) => e.id));
const resolve = (sel) =>
  resolveSelection({ selected: sel, base: 'RV64I' }).resolved.filter((i) => IDS.has(i));
const RVA23 = resolve(PROFILES.RVA23);

test('the instruction catalogue is opt-in', () => {
  const lean = buildIsaConfigYaml(RVA23, ALL).yaml;
  const full = buildIsaConfigYaml(RVA23, ALL, { includeInstructions: true }).yaml;
  // The export that prompted this was 5,974 lines. The ceiling is deliberately
  // loose: what matters is that the derived catalogue is gone, not an exact count.
  assert.ok(lean.split('\n').length < 500, `default export is ${lean.split('\n').length} lines`);
  assert.ok(full.split('\n').length > 1000, 'opting in should bring the catalogue back');
  assert.ok(!lean.includes('mnemonic:'), 'the default must not carry instructions');
});

test('the optional instruction catalogue uses the selected XLEN', () => {
  const instructionMetadata = JSON.parse(
    fs.readFileSync(new URL('../src/instruction-metadata.json', import.meta.url), 'utf8'),
  );
  const rv64 = buildIsaConfigYaml(['RV64I', 'C', 'Zbb'], ALL, {
    includeInstructions: true,
    instructionMetadata,
  }).yaml;
  assert.match(rv64, /^ {2}- mnemonic: C\.ADDIW$/m);
  assert.match(rv64, /^ {2}- mnemonic: ZEXT\.H$/m);
  assert.ok(!/^ {2}- mnemonic: C\.JAL$/m.test(rv64), 'RV64 must omit C.JAL');
  assert.ok(!/^ {2}- mnemonic: ZEXT\.H\.RV32$/m.test(rv64), 'RV64 must omit ZEXT.H.RV32');

  const rv32 = buildIsaConfigYaml(['RV32I', 'C', 'Zbb'], ALL, {
    includeInstructions: true,
    instructionMetadata,
  }).yaml;
  assert.match(rv32, /^ {2}- mnemonic: C\.JAL$/m);
  assert.match(rv32, /^ {2}- mnemonic: ZEXT\.H\.RV32$/m);
  assert.ok(!/^ {2}- mnemonic: C\.ADDIW$/m.test(rv32), 'RV32 must omit C.ADDIW');
  assert.ok(!/^ {2}- mnemonic: ZEXT\.H$/m.test(rv32), 'RV32 must omit ZEXT.H');
});

test('the same selection exports byte-identically', () => {
  // No timestamp: two exports of one configuration differing on a date defeats
  // diffing and version control, which is what a config file is for.
  assert.equal(buildIsaConfigYaml(RVA23, ALL).yaml, buildIsaConfigYaml(RVA23, ALL).yaml);
  assert.ok(!/Generated:/.test(buildIsaConfigYaml(RVA23, ALL).yaml));
});

test('exports warn when selected dependency data is unverified', () => {
  const { yaml, warnings } = buildIsaConfigYaml(['RV64I', 'Zvdota'], ALL, { format: 'udb' });
  assert.ok(warnings.some((warning) => /unverified.*Zvdota/i.test(warning)));
  assert.match(yaml, /WARNING: dependency data is unverified for: Zvdota/);
});

test('isa_string holds everything march does', () => {
  const { yaml } = buildIsaConfigYaml(RVA23, ALL);
  const isa = yaml
    .match(/^isa_string: (\S+)/m)[1]
    .toLowerCase()
    .split('_')
    .slice(1);
  const march = yaml
    .match(/^march: (\S+)/m)[1]
    .split('_')
    .slice(1);
  const missing = march.filter((t) => !isa.includes(t));
  assert.deepEqual(missing, [], 'isa_string must not omit extensions march carries');
});

test('isa_string orders B per the canonical single-letter order', () => {
  // exportUtils.js used to keep its own copy of the canonical order, and that
  // copy silently lost B (#467): a missing letter fell back to sort
  // weight 999, so B landed after every letter that should follow it.
  const { yaml } = buildIsaConfigYaml(['RV64I', 'V', 'B', 'H', 'ZICSR'], ALL);
  const isaString = yaml.match(/^isa_string: (\S+)/m)[1];
  assert.match(isaString, /^RV64IBVH(_|$)/, `expected B before V and H, got ${isaString}`);
});

test('isa_string lists custom X extensions after every standard extension', () => {
  // The ISA manual's naming chapter: "Non-standard extensions must be listed
  // after all standard extensions" (RV64IZifencei_Xargle_Xbargle). A bare X
  // used to sort with the single letters and Xfoo among the Z names (#493).
  const isaStringFor = (ids) => buildIsaConfigYaml(ids, ALL).yaml.match(/^isa_string: (\S+)/m)[1];
  assert.equal(isaStringFor(['RV64I', 'X', 'Zca']), 'RV64IZca_X');
  assert.equal(isaStringFor(['RV64I', 'Xfoo', 'Zca']), 'RV64IZca_Xfoo');
  assert.equal(
    isaStringFor(['RV64I', 'M', 'Xbar', 'X', 'Zicsr', 'Zca']),
    'RV64IM_Zicsr_Zca_X_Xbar',
  );
});

test('isa_string lists S-extensions after Z-extensions, by privilege level', () => {
  // The ISA manual's naming chapter: standard Z names first, then S names by
  // level (Su, Ss/Sv, Sh, Sm), alphabetical within a level. S used to sort
  // among the Z names, ahead of them (#496). Sd* has no position in the
  // manual and goes after Sm*.
  const isaStringFor = (ids) => buildIsaConfigYaml(ids, ALL).yaml.match(/^isa_string: (\S+)/m)[1];
  assert.equal(isaStringFor(['RV64I', 'M', 'Zca', 'Smdbltrp']), 'RV64IM_Zca_Smdbltrp');
  assert.equal(isaStringFor(['RV64I', 'Zicsr', 'Svadu', 'Sdext']), 'RV64IZicsr_Svadu_Sdext');
  assert.equal(
    isaStringFor([
      'RV64I',
      'H',
      'Zicsr',
      'Sdext',
      'Smrnmi',
      'Shgatpa',
      'Svnapot',
      'Ssdbltrp',
      'Supm',
    ]),
    'RV64IH_Zicsr_Supm_Ssdbltrp_Svnapot_Shgatpa_Smrnmi_Sdext',
  );
});

test('isa_string orders Z-extensions by category, then alphabetically', () => {
  // The ISA manual's naming chapter: Z names are "ordered first by category,
  // then alphabetically within a category -- for example, Zicsr_Zifencei_Ztso",
  // the category being the letter after the Z, from IMAFDQLCBKJTVPH. They used
  // to sort alphabetically, putting Zaamo ahead of Zicsr (#504).
  const isaStringFor = (ids) => buildIsaConfigYaml(ids, ALL).yaml.match(/^isa_string: (\S+)/m)[1];
  assert.equal(isaStringFor(['RV64I', 'Ztso', 'Zifencei', 'Zicsr']), 'RV64IZicsr_Zifencei_Ztso');
  assert.equal(isaStringFor(['RV64I', 'Zaamo', 'Zicsr', 'Zifencei']), 'RV64IZicsr_Zifencei_Zaamo');
  assert.equal(
    isaStringFor(['RV64I', 'M', 'Zvl128b', 'Zkn', 'Zba', 'Zfh', 'Zca', 'Zicsr']),
    'RV64IM_Zicsr_Zfh_Zca_Zba_Zkn_Zvl128b',
  );
});

test('the file says where its facts came from', () => {
  const { yaml } = buildIsaConfigYaml(RVA23, ALL);
  assert.match(yaml, /riscv-unified-db [0-9a-f]{7,}/, 'no UDB commit recorded');
  assert.match(yaml, /riscv-opcodes/);
});

test('inferred fields are labelled as inferred', () => {
  const { yaml } = buildIsaConfigYaml(RVA23, ALL);
  for (const field of ['user_spec_version', 'privilege_spec_version']) {
    const line = yaml.split('\n').find((l) => l.startsWith(field));
    assert.match(line, /# inferred/, `${field} is a guess and should say so`);
  }
});

test('the riscv-config format carries its required fields', () => {
  // Its schema requires exactly these five per hart, plus Vendor and Device.
  const { yaml } = buildIsaConfigYaml(RVA23, ALL, { format: 'riscv-config' });
  for (const field of [
    'ISA:',
    'User_Spec_Version:',
    'Privilege_Spec_Version:',
    'supported_xlen:',
    'physical_addr_sz:',
  ]) {
    assert.ok(yaml.includes(field), `riscv-config requires ${field}`);
  }
  assert.ok(yaml.includes('Vendor:') && yaml.includes('Device:'));
  assert.ok(yaml.includes('hart0:'));
});

test('an RV64 base does not export an Sv32 default or SXLEN 32 (#563)', () => {
  const ids = resolve(['RV64I', 'Svade']);
  for (const format of ['landscape', 'riscv-config']) {
    const { yaml } = buildIsaConfigYaml(ids, ALL, { format });
    assert.ok(!/SXLEN:\s*(includes\s+)?32\b/.test(yaml), `${format}: SXLEN 32 on RV64`);
    assert.ok(!/SXLEN:\s*\n\s*constraint: includes\s*\n\s*value: 32\b/.test(yaml), format);
    assert.ok(!/\bSv32\b/.test(yaml), `${format}: Sv32 should not be pulled in`);
    assert.match(yaml, /\bSv39\b/, `${format}: Sv39 is the RV64 default`);
  }
});

test('the riscv-config ISA string follows their spelling, not ours', () => {
  const { yaml } = buildIsaConfigYaml(resolve(['RV64I', 'M', 'A', 'F', 'D', 'C']), ALL, {
    format: 'riscv-config',
  });
  const isa = yaml.match(/^ {2}ISA: (\S+)/m)[1];
  // First sub-extension attaches directly; theirs is not an underscore-led list.
  assert.match(isa, /^RV64I[A-Z]*Z[a-z]/, `first sub-extension must attach directly: ${isa}`);
  assert.ok(!/^RV64[A-Z]+_/.test(isa), 'no underscore before the first sub-extension');
});

test('V absorbs its vector members in the riscv-config format', () => {
  // riscv-config: "V and Zve* cannot exist together". clang tolerates the
  // redundant form, so only this format has to fold them in.
  const { yaml } = buildIsaConfigYaml(resolve(['RV64I', 'V']), ALL, { format: 'riscv-config' });
  const isa = yaml.match(/^ {2}ISA: (\S+)/m)[1];
  assert.ok(!/Zve|Zvl/i.test(isa), `V should absorb the vector sub-extensions: ${isa}`);
  assert.match(yaml, /folded into V/, 'the omission should be stated in the file');
});

test('the UDB format pins every extension to a version', () => {
  const { yaml } = buildIsaConfigYaml(resolve(['RV32I', 'M', 'C', 'Zba']), ALL, { format: 'udb' });
  // The whole point of the format: arch-test writes `version: "= 1.0.0"`, and
  // a name without one does not validate.
  assert.match(yaml, /kind: architecture configuration/);
  assert.match(yaml, /- \{ name: Zba, version: "= \d+\.\d+(\.\d+)?" \}/);
  for (const line of yaml.split('\n').filter((l) => l.trim().startsWith('- { name:'))) {
    assert.match(line, /version: "= \d/, `unpinned extension: ${line}`);
  }
});

test('the UDB format separates what it knows from what it cannot', () => {
  const { yaml, warnings } = buildIsaConfigYaml(resolve(['RV32I', 'M']), ALL, { format: 'udb' });
  // Someone hand-writing one of these cannot tell which params their extension
  // picks already forced. Losing that split makes the export a liability: it
  // would look complete while being roughly half a config.
  assert.match(yaml, /# GENERATED/, 'derived content should be labelled');
  assert.match(yaml, /# TODO — implementation choices/, 'undecidable content should be labelled');
  assert.match(yaml, /THIS FILE IS NOT COMPLETE/, 'the file must not read as ready to run');
  assert.ok(
    warnings.some((w) => /must be filled from your design document/.test(w)),
    'the caller should be warned, not only the file',
  );
});

test('the UDB format reports constraints with the extension that forced them', () => {
  const { yaml } = buildIsaConfigYaml(resolve(['RV64I', 'V', 'Zvl256b']), ALL, { format: 'udb' });
  // A bare "VLEN: 256" invites someone to lower it. Naming Zvl256b makes the
  // contradiction visible at the point of editing.
  assert.match(yaml, /# CONSTRAINED/);
  assert.match(yaml, /VLEN: 256.*required by .*Zvl256b/);
});

test('the UDB format flags unratified pins rather than hiding them', () => {
  // A ratified extension pins to a settled number; an unratified one pins to a
  // moving target. Both are legitimate, but only one is safe to forget about.
  const draft = ALL.find((e) => e.version && e.state && e.state !== 'ratified');
  if (!draft) return;
  const { yaml, warnings } = buildIsaConfigYaml(resolve(['RV64I', draft.id]), ALL, {
    format: 'udb',
  });
  if (!yaml.includes(`name: ${draft.id},`)) return;
  assert.match(yaml, new RegExp(`name: ${draft.id},.*version may still change`));
  assert.ok(warnings.some((w) => /not ratified/.test(w)));
});

test('the UDB export is reproducible', () => {
  const a = buildIsaConfigYaml(resolve(['RV64I', 'M', 'A']), ALL, { format: 'udb' }).yaml;
  const b = buildIsaConfigYaml(resolve(['RV64I', 'M', 'A']), ALL, { format: 'udb' }).yaml;
  assert.equal(a, b);
  assert.ok(!/Generated:/.test(a), 'no timestamp');
});

/**
 * A regression test that cannot go red is not a regression test.
 *
 * The first attempt at this assertion matched `^  - Sdext$` against the whole
 * document. Privileged extensions are emitted in the general `extensions:` list
 * as well, so the match landed there and the test passed even when nothing had
 * reached `privilege_extensions:` at all. Scope every assertion to the block it
 * is actually about.
 */
const section = (yaml, key) => {
  const lines = yaml.split('\n');
  const start = lines.indexOf(`${key}:`);
  if (start === -1) return null;
  const items = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^[A-Za-z_]/.test(lines[i])) break; // next top-level key ends the block
    const m = /^ {2}- (?:\{ name: )?(\S+?)(?:,.*|\})?$/.exec(lines[i]);
    if (m) items.push(m[1]);
  }
  return items;
};

test('every S-mode privileged family reaches privilege_extensions', () => {
  // One representative per S-family. Sd* and Su* were classified as ordinary
  // multi-letter extensions and silently fell through to `extensions:`.
  const families = ['Sdext', 'Sdtrig', 'Sddbltrp', 'Supm', 'Smepmp', 'Sv39'];
  const { yaml } = buildIsaConfigYaml(resolve(['RV64I', ...families]), ALL);
  const priv = section(yaml, 'privilege_extensions');

  assert.ok(priv, 'the export must contain a privilege_extensions block');
  for (const ext of families) {
    assert.ok(
      priv.includes(ext),
      `${ext} must appear under privilege_extensions; that block holds [${priv.join(', ')}]`,
    );
  }
});

/** The Z-extension tokens in a riscv-config ISA string, as exact names.
 *
 * Substring checks cannot do this job: `isa.includes('Zkn')` is satisfied by a
 * stray `Zknd`, so it passes in exactly the case the assertion exists to catch.
 */
const isaZTokens = (yaml) => yaml.match(/^ {2}ISA: (\S+)/m)[1].match(/Z[a-z][a-z0-9]*/g) || [];

test('every shorthand bundle absorbs its member subsets in the riscv-config format', () => {
  // riscv-config: "In presence of Zkn the subsets must be ignored in the ISA string".
  // clang tolerates the redundant form, but riscv-config rejects it outright.
  // Same absorption rule as V folding its Zve* and Zvl* vector members.
  for (const [shorthand, members] of Object.entries(SHORTHAND_BUNDLES)) {
    const { yaml } = buildIsaConfigYaml(resolve(['RV64I', shorthand]), ALL, {
      format: 'riscv-config',
    });
    const tokens = isaZTokens(yaml);
    assert.ok(tokens.includes(shorthand), `${shorthand} should survive: ${tokens.join('_')}`);
    for (const member of members) {
      assert.ok(
        !tokens.includes(member),
        `${shorthand} should absorb ${member}: ${tokens.join('_')}`,
      );
    }
    assert.match(
      yaml,
      new RegExp(`folded into ${shorthand}`),
      `${shorthand} absorption should be stated`,
    );
  }
});

test('an overlapping shorthand yields to the wider one, but a sibling suite survives', () => {
  // Zk lists Zkn among its members, so selecting both must leave Zk alone. Which
  // one wins depends on Object.entries order over SHORTHAND_BUNDLES, so this
  // regresses silently if that object is ever reordered.
  const nested = isaZTokens(
    buildIsaConfigYaml(resolve(['RV64I', 'Zk', 'Zkn']), ALL, { format: 'riscv-config' }).yaml,
  );
  assert.ok(nested.includes('Zk'), `Zk should survive: ${nested.join('_')}`);
  assert.ok(!nested.includes('Zkn'), `Zk should absorb Zkn: ${nested.join('_')}`);

  // Zks is the ShangMi suite and is NOT a member of Zk, so over-absorbing it
  // would silently drop crypto from the string rather than merely shorten it.
  const sibling = isaZTokens(
    buildIsaConfigYaml(resolve(['RV64I', 'Zk', 'Zks']), ALL, { format: 'riscv-config' }).yaml,
  );
  assert.ok(sibling.includes('Zk'), `Zk should survive: ${sibling.join('_')}`);
  assert.ok(
    sibling.includes('Zks'),
    `Zks is not a Zk member and must survive: ${sibling.join('_')}`,
  );
});

test('mutually exclusive base letters (I and E) are not emitted as extensions in export', () => {
  const { yaml, warnings } = buildIsaConfigYaml(['RV32E', 'I', 'M'], ALL, { format: 'landscape' });
  const isa = yaml.match(/^isa_string: (\S+)/m)[1];
  assert.ok(!/rv32ei/i.test(isa), `mutually exclusive base letters must not be combined: ${isa}`);
  assert.match(isa, /^RV32EM/);
  assert.ok(warnings.some((w) => /mutually exclusive/i.test(w)));
});

test('the compiler compatibility comment is emitted from marchUtils, not a local copy', () => {
  // The same prose lived in three hand-maintained places and drifted: the
  // export header claimed the vector-crypto family included Zvkg, the comment
  // written into every export omitted it, and marchUtils listed a fuller set.
  // Reading it from one export is what stops that recurring, so assert the
  // emitted block really is that export rather than a copy that matches today.
  const { yaml } = buildIsaConfigYaml(resolve(['RV64I', 'M', 'C']), ALL, { format: 'landscape' });
  assert.ok(COMPILER_COMPAT_NOTES.length > 0, 'the notes should not be empty');
  for (const note of COMPILER_COMPAT_NOTES) {
    assert.ok(
      yaml.includes(`#   ${note}`),
      `export must carry the note verbatim from marchUtils: ${note}`,
    );
  }

  // Carrying the text is not the same as reading it from one place: a local
  // copy that happens to match today would satisfy the loop above and then
  // drift, which is the exact failure this change exists to end. So also
  // assert exportUtils.js keeps no copy of its own.
  const exportSrc = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'exportUtils.js'),
    'utf8',
  );
  for (const note of COMPILER_COMPAT_NOTES) {
    assert.ok(!exportSrc.includes(note), `exportUtils.js must not hold its own copy of: ${note}`);
  }
});

test('the vector crypto note names its family by prefix, not by enumeration', () => {
  // Naming four of the 21 Zvk* entries in riscv_extensions.json is what went
  // stale. A prefix cannot.
  const note = COMPILER_COMPAT_NOTES.find((n) => /vector crypto/i.test(n));
  assert.ok(note, 'a vector crypto note should exist');
  assert.match(note, /Zvk\*/, 'name the family by prefix so it cannot drift as members are added');
});

test('an absorbed extension is reported once, by the bundle that absorbed it', () => {
  // The fold and the comment describing it used to be computed separately, so
  // with Zk and Zkn both selected Zbkb was absorbed once, by Zk, and reported
  // twice: as folded into Zkn and again into Zk. Two answers, one question.
  const { yaml } = buildIsaConfigYaml(
    ['RV64I', 'Zk', 'Zkn', 'Zbkb', 'Zbkc', 'Zbkx', 'Zknd', 'Zkne', 'Zknh', 'Zkr', 'Zkt'],
    ALL,
    { format: 'riscv-config' },
  );
  const blocks = [...yaml.matchAll(/folded into (\w+)[\s\S]*?carrying both: ([^\n]+)/g)];
  assert.equal(
    blocks.length,
    1,
    `overlapping bundles must yield one fold comment, got ${blocks.length}`,
  );
  assert.equal(blocks[0][1], 'Zk', 'the wider bundle is the one that absorbed them');
  const listed = blocks[0][2].split(',').map((t) => t.trim());
  assert.equal(new Set(listed).size, listed.length, 'no extension listed twice');
  assert.ok(listed.includes('Zbkb'), `Zbkb should be reported as folded: ${listed.join(', ')}`);
});

test('the UDB export keeps its required params for a bare base ISA', () => {
  // The floor. Every one of these is defined by Sm in unified-db, which makes
  // deriving them from the selected extensions look like the obvious cleanup and
  // makes it wrong: isa-dependency-graph.json gives RV32I `requires: []`, Sm is a
  // separate node, and nothing requires Sm. A derived list is EMPTY here, and the
  // export would drop every param riscv-arch-test needs without saying so.
  const yaml = buildIsaConfigYaml(['RV32I'], ALL, { format: 'udb' }).yaml;
  for (const name of [
    'PHYS_ADDR_WIDTH',
    'PRECISE_SYNCHRONOUS_EXCEPTIONS',
    'TRAP_ON_ECALL_FROM_M',
    'TRAP_ON_EBREAK',
    'M_MODE_ENDIANNESS',
    'MTVEC_ILLEGAL_WRITE_BEHAVIOR',
  ]) {
    assert.ok(yaml.includes(`${name}:`), `a bare RV32I export must still ask for ${name}`);
  }
});

test('UDB param hints come from the real schema, not from prose we wrote', () => {
  const yaml = buildIsaConfigYaml(['RV32I'], ALL, { format: 'udb' }).yaml;
  const line = yaml.split('\n').find((l) => l.trim().startsWith('PHYS_ADDR_WIDTH:'));
  assert.ok(line, 'PHYS_ADDR_WIDTH must be emitted');
  // The hardcoded fallback said "physical address width in bits". UDB says the
  // range, which is the part that stops someone writing 128.
  assert.match(line, /integer, 1 to 64/, `hint should come from UDB's schema, got: ${line}`);
});

test('UDB export states parameter rules and flags violating values without choosing one', () => {
  const unset = buildIsaConfigYaml(resolve(['RV64I', 'F']), ALL, { format: 'udb' });
  const unsetLine = unset.yaml
    .split('\n')
    .find((l) => l.trim().startsWith('MSTATUS_FS_LEGAL_VALUES:'));
  assert.ok(unsetLine, 'MSTATUS_FS_LEGAL_VALUES must be emitted for RV64I + F');
  assert.match(unsetLine, /^\s*MSTATUS_FS_LEGAL_VALUES:\s+#/, 'must not choose a value');
  assert.match(
    unsetLine,
    /Dirty state must be supported/,
    `hint should state the rule, got: ${unsetLine}`,
  );

  const bad = buildIsaConfigYaml(resolve(['RV64I', 'F']), ALL, {
    format: 'udb',
    paramChoices: { MSTATUS_FS_LEGAL_VALUES: [0, 1] },
  });
  const badLine = bad.yaml
    .split('\n')
    .find((l) => l.trim().startsWith('MSTATUS_FS_LEGAL_VALUES:'));
  assert.ok(badLine, 'MSTATUS_FS_LEGAL_VALUES must be emitted when set');
  assert.match(badLine, /INVALID/, `breaking value should be flagged, got: ${badLine}`);
  assert.ok(
    bad.warnings.some((w) => w.includes('MSTATUS_FS_LEGAL_VALUES')),
    'breaking value should also emit a warning',
  );
});

test('both exports flag an invalid value for a parameter an extension constrains (#892)', async () => {
  const { parse } = await import('yaml');
  const region = (bytes) => `reserve naturally-aligned ${bytes}-byte region`;
  const cases = [
    // greaterThanOrEqual, includes, oneOf
    { ext: ['V'], name: 'VLEN', bad: 64, good: 256, reason: /must be at least 128/ },
    { ext: ['Sv39'], name: 'SXLEN', bad: [32], good: [32, 64], reason: /must include 64/ },
    {
      ext: ['Zalrsc', 'Za64rs'],
      name: 'LRSC_RESERVATION_STRATEGY',
      bad: region(128),
      good: region(64),
      reason: /must be one of reserve exactly enough/,
    },
  ];
  for (const { ext, name, bad, good, reason } of cases) {
    const exportWith = (value, format) =>
      buildIsaConfigYaml(resolve(['RV64I', ...ext]), ALL, {
        format,
        paramChoices: { [name]: value },
      });
    const about = (warnings) => warnings.filter((w) => w.startsWith(`${name}:`));

    const udbBad = exportWith(bad, 'udb');
    assert.deepEqual(parse(udbBad.yaml).params[name], bad, 'the value stays in the file');
    const udbLine = udbBad.yaml.split('\n').find((l) => l.startsWith(`  ${name}:`));
    assert.match(udbLine, /# INVALID \(.*\); your (value|choice)/);
    assert.match(udbLine, reason);
    assert.match(udbLine, /required by /);
    assert.equal(about(udbBad.warnings).length, 1, 'one warning per invalid value');
    assert.match(about(udbBad.warnings)[0], reason);

    const udbGood = exportWith(good, 'udb');
    assert.deepEqual(parse(udbGood.yaml).params[name], good);
    assert.doesNotMatch(udbGood.yaml, /INVALID/);
    assert.deepEqual(about(udbGood.warnings), []);

    const standardBad = exportWith(bad, 'landscape').yaml;
    assert.deepEqual(parse(standardBad).parameters[name].chosen, bad);
    const chosen = standardBad.split('\n').find((l) => l.startsWith('    chosen:'));
    assert.match(chosen, /# INVALID: /);
    assert.match(chosen, reason);

    const standardGood = exportWith(good, 'landscape').yaml;
    assert.deepEqual(parse(standardGood).parameters[name].chosen, good);
    assert.doesNotMatch(standardGood, /INVALID/);
  }
});

test('an INVALID reason that spans lines upstream stays inside its comment', async () => {
  const { parse } = await import('yaml');
  const { yaml } = buildIsaConfigYaml(resolve(['RV64I']), ALL, {
    format: 'udb',
    paramChoices: { CONFIG_PTR_ADDRESS: 1 },
  });
  assert.match(yaml, /^ {2}CONFIG_PTR_ADDRESS: 1 {3}# INVALID \(.*must be zero\.\); your value/m);
  assert.equal(parse(yaml).params.CONFIG_PTR_ADDRESS, 1);
});

test('every comment line in a UDB export is a single line', () => {
  // long_name and description are folded scalars upstream and land inside `#`
  // comments here. An embedded newline does not wrap the comment, it ends it,
  // and the remainder becomes a bare line that no YAML parser accepts.
  const yaml = buildIsaConfigYaml(RVA23, ALL, { format: 'udb' }).yaml;
  const orphans = yaml
    .split('\n')
    .filter(
      (l) =>
        /^\s*[a-z][^:#]*$/i.test(l) && l.trim() && !l.includes(':') && !l.trim().startsWith('-'),
    );
  assert.deepEqual(
    orphans,
    [],
    `comment text leaked onto its own line:\n  ${orphans.join('\n  ')}`,
  );
});

test('no exported param hint leads with an upstream placeholder', () => {
  // Distinct from the export's own TODO section, which is deliberate. This is
  // about `long_name: TODO` leaking from unified-db into a per-param hint, where
  // it reads as though we left the work unfinished.
  const yaml = buildIsaConfigYaml(RVA23, ALL, { format: 'udb' }).yaml;
  const leaked = yaml
    .split('\n')
    .filter((l) => /#\s*(TODO|TBD)[;:·]/i.test(l) || /·\s*(TODO|TBD)\b/i.test(l));
  assert.deepEqual(
    leaked,
    [],
    `placeholder names leaked into the export:\n  ${leaked.join('\n  ')}`,
  );
});

test('a UDB export never emits the same param key twice', () => {
  // YAML forbids duplicate keys, so this is invalidity rather than untidiness.
  // No graph constraint currently names one of the hardcoded floor params, which
  // is exactly why it needs a test: the day one does, the export breaks and
  // nothing else would notice.
  for (const selection of [['RV32I'], ['RV64I'], RVA23]) {
    const yaml = buildIsaConfigYaml(selection, ALL, { format: 'udb' }).yaml;
    const keys = yaml
      .split('\n')
      .map((l) => /^ {2}([A-Z][A-Z0-9_]*):/.exec(l))
      .filter(Boolean)
      .map((m) => m[1]);
    const seen = new Set();
    const dupes = keys.filter((k) => (seen.has(k) ? true : (seen.add(k), false)));
    assert.deepEqual(dupes, [], `duplicate keys for ${selection.join('+')}: ${dupes.join(', ')}`);
  }
});

test('a UDB export keeps the oneOf value the user picked', () => {
  // The builder offers these as buttons and the landscape export has always
  // recorded the pick. Emitting TODO here regardless threw the choice away and
  // asked for it again in a text editor.
  // Za64rs narrows LRSC_RESERVATION_STRATEGY to a oneOf of two values. Zalrsc
  // is listed: the parameter exists only with it, and a constraint on a
  // parameter the configuration does not define is not written (#589).
  const sel = ['RV64I', 'Zalrsc', 'Za64rs'];
  const pick = 'reserve naturally-aligned 64-byte region';
  const withChoice = buildIsaConfigYaml(sel, ALL, {
    format: 'udb',
    paramChoices: { LRSC_RESERVATION_STRATEGY: pick },
  }).yaml;
  const without = buildIsaConfigYaml(sel, ALL, { format: 'udb' }).yaml;

  const find = (yaml) =>
    yaml.split('\n').find((l) => l.trim().startsWith('LRSC_RESERVATION_STRATEGY:'));
  const line = find(withChoice);
  assert.ok(line, 'LRSC_RESERVATION_STRATEGY must appear');
  assert.ok(line.includes(`"${pick}"`), `the pick should be the value, got: ${line}`);
  assert.doesNotMatch(line, /TODO/, 'a chosen value is not a TODO');
  // And without a choice it stays a TODO, so the test cannot pass vacuously.
  const bare = find(without);
  assert.match(bare, /TODO/, `unchosen should still be a TODO, got: ${bare}`);
});

test('unrecognised single-letter extensions sort after recognised ones in riscv-config format', () => {
  // Array.prototype.indexOf returns -1 for unrecognised letters; clamping to a high rank
  // prevents an unrecognised single-letter extension from sorting ahead of standard letters (#311).
  const { yaml } = buildIsaConfigYaml(['RV64I', 'M', 'C', 'X'], ALL, { format: 'riscv-config' });
  const isa = yaml.match(/^ {2}ISA: (\S+)/m)[1];
  assert.match(
    isa,
    /^RV64IMCX/,
    `standard extensions must lead before unrecognised single letters: ${isa}`,
  );
});

test('landscape and UDB exports do not duplicate privileged extensions', () => {
  for (const sel of [['RV64I', 'Smdbltrp', 'Sdext'], RVA23]) {
    const { yaml: landYaml } = buildIsaConfigYaml(sel, ALL);
    const landExts = section(landYaml, 'extensions');
    assert.ok(landExts, 'landscape export must carry extensions block');
    const landDupes = landExts.filter((item, index) => landExts.indexOf(item) !== index);
    assert.deepEqual(
      landDupes,
      [],
      `landscape extensions block must not contain duplicates: ${landDupes.join(', ')}`,
    );

    const { yaml: udbYaml } = buildIsaConfigYaml(sel, ALL, { format: 'udb' });
    const udbExts = section(udbYaml, 'implemented_extensions');
    assert.ok(udbExts, 'UDB export must carry implemented_extensions block');
    const udbDupes = udbExts.filter((item, index) => udbExts.indexOf(item) !== index);
    assert.deepEqual(
      udbDupes,
      [],
      `UDB implemented_extensions block must not contain duplicates: ${udbDupes.join(', ')}`,
    );
  }
});

test('extensions differing only in case are listed once', () => {
  // ISA strings are case-insensitive, so two sandbox extensions named Xfoo and
  // XFOO are one extension. Listing it twice made isa_string invalid (#497).
  const sandbox = ['Xfoo', 'XFOO'].map((id) => ({
    id,
    name: id,
    isSandbox: true,
    instructions: {},
  }));
  const { yaml, warnings } = buildIsaConfigYaml(['RV64I', 'Xfoo', 'XFOO'], [...ALL, ...sandbox]);
  assert.equal(yaml.match(/^isa_string: (\S+)/m)[1], 'RV64IXfoo');
  assert.equal(yaml.match(/^ {2}- Xfoo$/gm)?.length, 1, 'extensions: lists Xfoo twice');
  assert.ok(
    warnings.some((w) => w.includes('"XFOO" was dropped')),
    `no warning: ${warnings.join(' | ')}`,
  );
});

test('riscv-config writes B as Zba_Zbb_Zbs', () => {
  // riscv-config has no letter B, so RV64IB failed to load at all (#492). B is
  // exactly its three parts, which must appear once each, in riscv-config's
  // Z order, even when some are also selected directly.
  const rcIsa = (ids) =>
    buildIsaConfigYaml(ids, ALL, { format: 'riscv-config' }).yaml.match(/^ {2}ISA: (\S+)/m)[1];
  assert.equal(rcIsa(['RV64I', 'B']), 'RV64IZba_Zbb_Zbs');
  assert.equal(rcIsa(['RV64I', 'B', 'Zba']), 'RV64IZba_Zbb_Zbs');
  assert.equal(rcIsa(['RV64I', 'M', 'B', 'Zicsr']), 'RV64IMZicsr_Zba_Zbb_Zbs');
  const { yaml } = buildIsaConfigYaml(['RV64I', 'B'], ALL, { format: 'riscv-config' });
  assert.match(yaml, /^# B is written as its parts, Zba_Zbb_Zbs/m, 'no note about B');

  // The parts are UDB's definition of B, not a list kept here by hand.
  const graph = JSON.parse(
    fs.readFileSync(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        '..',
        'src',
        'isa-dependency-graph.json',
      ),
      'utf8',
    ),
  );
  assert.deepEqual(graph.nodes.B.requires.map((r) => r.ext).sort(), ['Zba', 'Zbb', 'Zbs']);

  // The landscape export keeps B.
  assert.match(buildIsaConfigYaml(['RV64I', 'B'], ALL).yaml, /^isa_string: RV64IB\s/m);
});

test('riscv-config keeps custom X extensions, after the Z and S group', () => {
  // riscv-config's isa_regex takes X names last, underscore-separated. A bare X
  // used to sort with the letters (RV64IXZca, rejected) and X… names were
  // dropped as unknown sub-extensions (#487).
  const sandbox = ['X', 'Xfoo', 'Xbar', 'Xfoo_bar'].map((id) => ({
    id,
    name: id,
    isSandbox: true,
    instructions: {},
  }));
  const list = [...ALL, ...sandbox];
  const rc = (ids) => buildIsaConfigYaml(ids, list, { format: 'riscv-config' }).yaml;
  const rcIsa = (ids) => rc(ids).match(/^ {2}ISA: (\S+)/m)[1];
  assert.equal(rcIsa(['RV64I', 'X', 'Zca']), 'RV64IZca_X');
  assert.equal(rcIsa(['RV64I', 'Xfoo']), 'RV64IXfoo');
  assert.equal(rcIsa(['RV64I', 'M', 'Xfoo', 'Zca', 'Zicsr']), 'RV64IMZicsr_Zca_Xfoo');
  assert.equal(rcIsa(['RV64I', 'M', 'X', 'Xbar']), 'RV64IMX_Xbar');

  // A name the regex cannot match would make the whole file unloadable, so it
  // is left out of the string and named in the file instead.
  const withUnderscore = rc(['RV64I', 'Xbar', 'Xfoo_bar']);
  assert.match(withUnderscore, /^ {2}ISA: RV64IXbar$/m);
  assert.match(withUnderscore, /^# 1 custom extension\(s\) are omitted/m);
  assert.match(withUnderscore, /^# {3}Xfoo_bar$/m);
});

test('riscv-config lists S-extensions after Z-extensions, by privilege level', () => {
  // #478: riscvConfigSort ranks by the second letter, which put Smdbltrp ahead
  // of Zca. riscv-config accepts either order; the manual's is Z, then S by
  // privilege level, then X, as in the landscape isa_string.
  const rc = (ids) =>
    buildIsaConfigYaml(ids, ALL, { format: 'riscv-config' }).yaml.match(/^ {2}ISA: (\S+)/m)[1];
  assert.equal(rc(['RV64I', 'Zca', 'Smdbltrp']), 'RV64IZca_Smdbltrp');
  assert.equal(rc(['RV64I', 'Smdbltrp']), 'RV64ISmdbltrp');
  assert.equal(rc(['RV64I', 'M', 'Svnapot', 'Svadu']), 'RV64IMSvadu_Svnapot');
  assert.equal(
    rc(['RV64I', 'Zca', 'Sdext', 'Smrnmi', 'Smdbltrp', 'Svnapot', 'Svadu', 'Ssdbltrp', 'Sddbltrp']),
    'RV64IZca_Ssdbltrp_Svadu_Svnapot_Smdbltrp_Smrnmi_Sddbltrp_Sdext',
  );
  assert.equal(rc(['RV64I', 'Zca', 'Ssdbltrp', 'Xfoo']), 'RV64IZca_Ssdbltrp_Xfoo');
});

// ---------------------------------------------------------------------------
// The UDB export against UDB's own validator (#588). `udb validate cfg`
// requires Sm in a full configuration and every parameter whose definedBy the
// configuration satisfies. These pin what it needs; the CI workflow runs the
// validator itself.
// ---------------------------------------------------------------------------

const udbParamKeys = (yaml) => {
  const out = [];
  let inParams = false;
  for (const line of yaml.split('\n')) {
    if (line === 'params:') inParams = true;
    else if (/^\S/.test(line)) inParams = false;
    else if (inParams) {
      const m = /^ {2}([A-Z][A-Z0-9_]*):/.exec(line);
      if (m) out.push(m[1]);
    }
  }
  return out;
};

test('the UDB export always implements Sm, which defines every M-mode parameter', () => {
  const yaml = buildIsaConfigYaml(['RV64I'], ALL, { format: 'udb' }).yaml;
  assert.match(yaml, /- \{ name: Sm, version: "= [\d.]+" \}/);
  assert.match(yaml, /# Sm was added/);
  const withSm = buildIsaConfigYaml(resolve(['RV64I', 'Sm']), ALL, { format: 'udb' }).yaml;
  assert.doesNotMatch(withSm, /# Sm was added/, 'no note when the user picked Sm');
});

test('the UDB export writes every parameter the extensions bring into scope', () => {
  const yaml = buildIsaConfigYaml(resolve(['RV64I', 'M', 'A', 'C', 'S', 'U', 'Sv39']), ALL, {
    format: 'udb',
  }).yaml;
  const keys = new Set(udbParamKeys(yaml));
  // UDB rejected the export for lacking these (and crashed without UXLEN).
  for (const name of ['UXLEN', 'SXLEN', 'ASID_WIDTH', 'MTVEC_MODES', 'NUM_PMP_ENTRIES']) {
    assert.ok(keys.has(name), `${name} missing`);
  }
  assert.equal(keys.size, new Set(udbParamKeys(yaml)).size);
  assert.equal(udbParamKeys(yaml).length, keys.size, 'a key was written twice');
});

test('parameters gated on another value are listed commented, with the gate', () => {
  const yaml = buildIsaConfigYaml(['RV64I'], ALL, { format: 'udb' }).yaml;
  assert.match(yaml, /# CONDITIONAL/);
  assert.match(yaml, /^ {2}# ARCH_ID_VALUE: {3}# only if MARCHID_IMPLEMENTED = true;/m);
  assert.ok(!udbParamKeys(yaml).includes('ARCH_ID_VALUE'), 'a gated parameter is not live');
});

test("a list constraint brings in parameters gated on it (Sv39's SXLEN includes 64)", () => {
  const yaml = buildIsaConfigYaml(resolve(['RV64I', 'S', 'U', 'H', 'Sv39']), ALL, {
    format: 'udb',
  }).yaml;
  assert.ok(udbParamKeys(yaml).includes('SV39X4_TRANSLATION'));
});

test("grouped parameter constraints are fixed by their extension (Sstvala's)", () => {
  const yaml = buildIsaConfigYaml(resolve(['RV64I', 'S', 'U', 'Sv39', 'Sstvala']), ALL, {
    format: 'udb',
  }).yaml;
  assert.match(yaml, /^ {2}REPORT_VA_IN_STVAL_ON_LOAD_PAGE_FAULT: true {3}# required by Sstvala/m);
});

test('the RVA23 UDB export parses as YAML with unique keys', async () => {
  const { default: YAML } = await import('yaml');
  const yaml = buildIsaConfigYaml(RVA23, ALL, { format: 'udb' }).yaml;
  const doc = YAML.parse(yaml, { uniqueKeys: true });
  assert.ok(doc.implemented_extensions.some((e) => e.name === 'Sm'));
  assert.ok('VSXLEN' in doc.params, 'H brings VSXLEN');
});

test('a constraint on MXLEN never writes the key twice (Smmpm requires 64)', () => {
  const yaml = buildIsaConfigYaml(resolve(['RV64I', 'Smmpm']), ALL, { format: 'udb' }).yaml;
  assert.equal(udbParamKeys(yaml).filter((k) => k === 'MXLEN').length, 1);
  const rv32 = buildIsaConfigYaml(['RV32I', 'Smmpm', 'Sm'], ALL, { format: 'udb' });
  assert.match(rv32.yaml, /# CONFLICT MXLEN: MXLEN must be 64 for Smmpm, but the base is 32-bit/);
});

test('a constraint on a parameter UDB does not define here is a comment, not a key', () => {
  // Za128rs constrains LRSC_RESERVATION_STRATEGY, which exists only with Zalrsc.
  const alone = buildIsaConfigYaml(resolve(['RV64I', 'Za128rs']), ALL, { format: 'udb' }).yaml;
  assert.ok(!udbParamKeys(alone).includes('LRSC_RESERVATION_STRATEGY'));
  assert.match(alone, /# NOT DEFINED HERE/);
  const withLrsc = buildIsaConfigYaml(resolve(['RV64I', 'Za128rs', 'Zalrsc']), ALL, {
    format: 'udb',
  }).yaml;
  assert.ok(udbParamKeys(withLrsc).includes('LRSC_RESERVATION_STRATEGY'));
});

// RERI and HTI are platform specifications. isa_string wrote them as
// extensions (RV64IReri, RV64IHti), which no tool accepts and which the
// builder read back as RV64E and H (#686).
test('isa_string leaves out the non-ISA RERI and HTI specs, and keeps them listed', () => {
  for (const id of NON_ISA_EXTENSION_IDS) {
    for (const sel of [
      ['RV64I', id],
      ['RV32I', 'M', 'Zba', id],
    ]) {
      const yaml = buildIsaConfigYaml(sel, ALL).yaml;
      const isa = yaml.match(/^isa_string: (\S+)/m)[1];
      assert.doesNotMatch(isa, new RegExp(id, 'i'), `${sel.join('+')}: ${isa}`);
      assert.match(yaml, new RegExp(`^  - ${id}$`, 'im'), `${id} stays under extensions:`);
    }
  }
});

test('isa_string reads back as the selection, for every catalogue extension', () => {
  const misread = [];
  for (const base of ['RV32I', 'RV64I']) {
    for (const ext of ALL) {
      const sel = [...new Set([base, ext.id])];
      const yaml = buildIsaConfigYaml(sel, ALL).yaml;
      const isa = yaml.match(/^isa_string: (\S+)/m)?.[1];
      if (!isa) continue;
      const back = parseMarchString(isa, ALL);
      const lower = new Set(sel.map((id) => id.toLowerCase()));
      // Ids that are not -march tokens (S, Sv39, Sm1p11) are read back as
      // unknown by design; anything else unknown, or any extension the
      // selection did not hold, is a misread. B brings its parts with it.
      const unknown = back.unknownTokens.filter((t) => !lower.has(t));
      const extra = back.resolvedIds.filter(
        (id) => !sel.includes(id) && !(sel.includes('B') && ['Zba', 'Zbb', 'Zbs'].includes(id)),
      );
      if (unknown.length || extra.length) misread.push(`${isa}: ${[...unknown, ...extra]}`);
    }
  }
  assert.deepEqual(misread, []);
});
