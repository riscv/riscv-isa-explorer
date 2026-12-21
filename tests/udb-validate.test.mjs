/**
 * The UDB export check (#589): scripts/udb-validate/generate.mjs, fill.mjs,
 * classify.mjs and report.mjs, which decide what is checked and what fails.
 * validate.py needs the Python environment of a UDB checkout, so its test runs
 * only when UDB_PYTHON names one; .github/workflows/udb-validate.yml sets it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { fillUdbConfig } from '../scripts/udb-validate/fill.mjs';
import { classifyReason, compareWithBaseline } from '../scripts/udb-validate/classify.mjs';
import { buildIsaConfigYaml } from '../src/exportUtils.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALL = Object.values(
  JSON.parse(fs.readFileSync(path.join(root, 'src/riscv_extensions.json'), 'utf8')),
)
  .flat()
  .filter(Boolean);

// Reasons as UDB wrote them in real runs.
const R = {
  missing: "Parameter is required but missing: 'ASID_WIDTH'",
  undefinedParam:
    "Parameter is not defined by this config: 'MXLEN'.\nFailing condition(s):\n  - `Sm>=0`{false}",
  extOnly:
    'Extension requirement is unmet: C@2.0.0. Failing condition(s):\n  - (!`D>=0`{true} ^ `Zcd>=0`{false})',
  extOnParam:
    'Extension requirement is unmet: Sstvala@1.0.0. Failing condition(s):\n  - `(REPORT_VA_IN_STVAL_ON_BREAKPOINT==true)`{false}',
  paramRule:
    "Parameter requirements not met: 'MSTATUS_FS_LEGAL_VALUES'.\n  - (`F>=0`{true} -> `$array_includes?(MSTATUS_FS_LEGAL_VALUES, 3)`{false})",
  schema: "Parameter value violates the schema: 'HPM_COUNTER_EN' = '[false]'",
  version: '= 9.9 is not a known version of extension M',
};

test('classify.mjs: what the export decides is structural, filled values are not', () => {
  assert.equal(classifyReason(R.missing), 'structural');
  assert.equal(classifyReason(R.undefinedParam), 'structural');
  assert.equal(classifyReason(R.extOnly), 'structural', 'C without Zcd is a dependency gap');
  assert.equal(classifyReason(R.extOnParam), 'value', 'depends on a value the user writes');
  assert.equal(classifyReason(R.paramRule), 'value');
  assert.equal(classifyReason(R.schema), 'structural');
  assert.equal(classifyReason(R.version), 'structural');
  assert.equal(classifyReason('Something UDB has never said'), 'structural');
});

test('classify.mjs: only failures the baseline does not accept are new', () => {
  const results = [
    { name: 'a', valid: false, reasons: [R.missing, R.paramRule] },
    { name: 'b', valid: false, reasons: [R.extOnly] },
    { name: 'c', valid: false, reasons: [], error: 'NoMethodError: nil' },
    { name: 'd', valid: true, reasons: [] },
  ];
  const baseline = {
    b: ['Extension requirement is unmet: C@2.0.0. Failing condition(s):'],
    d: ["Parameter is required but missing: 'X'"],
  };
  const r = compareWithBaseline(results, baseline);
  assert.deepEqual(
    r.fresh.map((f) => f.name),
    ['a', 'c'],
  );
  assert.equal(r.stillKnown.length, 1);
  assert.deepEqual(r.fixed, [{ name: 'd', reason: "Parameter is required but missing: 'X'" }]);
  assert.equal(r.valueFailures, 1);
  assert.equal(r.checked, 4);
});

test('fill.mjs fills every TODO and adds gated parameters its values bring in', () => {
  const { yaml } = buildIsaConfigYaml(['RV64I'], ALL, { format: 'udb' });
  const raw = YAML.parse(yaml);
  assert.ok(
    Object.values(raw.params).some((v) => v === null),
    'the export has TODOs',
  );
  const { doc, unfilled } = fillUdbConfig(raw, 'x');
  assert.deepEqual(unfilled, []);
  assert.ok(Object.values(doc.params).every((v) => v !== null && v !== undefined));
  assert.equal(doc.name, 'x');
  // A filled value that opens a gate brings the gated parameter with it.
  const gated = fillUdbConfig(
    { ...raw, params: { ...raw.params, MARCHID_IMPLEMENTED: true } },
    'y',
  );
  assert.ok('ARCH_ID_VALUE' in gated.doc.params);
});

test('generate.mjs writes the profiles and a manifest', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'udb-validate-'));
  execFileSync(
    process.execPath,
    ['scripts/udb-validate/generate.mjs', '--out', out, '--profiles-only'],
    {
      cwd: root,
      stdio: 'pipe',
    },
  );
  const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'));
  assert.ok(manifest['profile-RVA23'], Object.keys(manifest).join(', '));
  const doc = YAML.parse(fs.readFileSync(path.join(out, 'profile-RVA23.yaml'), 'utf8'));
  assert.ok(doc.implemented_extensions.some((e) => e.name === 'Sm'));
  assert.ok(Object.values(doc.params).every((v) => v !== null));
});

test('generate.mjs refuses a selection that conflicts, rather than checking nothing', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'udb-validate-'));
  assert.throws(() =>
    execFileSync(
      process.execPath,
      ['scripts/udb-validate/generate.mjs', '--out', out, '--selection', 'RV32E,D'],
      { cwd: root, stdio: 'pipe' },
    ),
  );
});

test('report.mjs and the baseline: every accepted failure names its configuration and reason', () => {
  const text = fs.readFileSync(path.join(root, 'scripts/udb-validate/report.mjs'), 'utf8');
  assert.match(text, /--strict/);
  const { accepted, why } = JSON.parse(
    fs.readFileSync(path.join(root, 'scripts/udb-validate/baseline.json'), 'utf8'),
  );
  for (const [name, reasons] of Object.entries(accepted)) {
    assert.ok(Array.isArray(reasons) && reasons.length, name);
    for (const reason of reasons)
      assert.ok(why[reason] || why[name], `${name}: no "why" for ${reason}`);
  }
});

test('agree.mjs: the parameter model is compared with UDB, both ways', async () => {
  const { compareWithModel } = await import('../scripts/udb-validate/agree.mjs');
  const config = {
    implemented_extensions: [{ name: 'I' }, { name: 'Sm' }, { name: 'F' }],
    params: { MXLEN: 64, MSTATUS_FS_LEGAL_VALUES: [0] },
  };
  // UDB and the model both flag the F rule: no disagreement on it.
  const agreeing = compareWithModel(
    [{ name: 'c', reasons: ["Parameter requirements not met: 'MSTATUS_FS_LEGAL_VALUES'."] }],
    { c: config },
  );
  assert.ok(!agreeing.some((d) => d.kind === 'rule'), JSON.stringify(agreeing));
  // UDB silent where the model flags it: a disagreement, attributed to the model.
  const silent = compareWithModel([{ name: 'c', reasons: [] }], { c: config });
  assert.ok(
    silent.some((d) => d.kind === 'rule' && d.param === 'MSTATUS_FS_LEGAL_VALUES' && !d.udb),
  );
  // UDB stopped early on an unknown extension: only schema verdicts compare.
  const early = compareWithModel([{ name: 'c', reasons: ['Xfoo is not a known extension'] }], {
    c: config,
  });
  assert.deepEqual(early, []);
});

test('fill.mjs: the high strategy picks the other end of each schema, and stays valid', async () => {
  const { checkSchema } = await import('../src/paramModel.js');
  const { yaml } = buildIsaConfigYaml(['RV64I'], ALL, { format: 'udb' });
  const { doc } = fillUdbConfig(YAML.parse(yaml), 'h', { strategy: 'high' });
  assert.equal(doc.params.PRECISE_SYNCHRONOUS_EXCEPTIONS, true);
  const { default: params } = await import('../src/isa-params.json', { with: { type: 'json' } });
  for (const [name, value] of Object.entries(doc.params)) {
    assert.deepEqual(checkSchema(value, params.params[name]?.schema), [], name);
  }
});

test('classify.mjs: a condition UDB could not decide is about values', () => {
  const r =
    'Extension requirement is unmet: C@2.0.0. Condition not yet determined: (`Zca>=0`{true} && (!`F>=0`{true} || `xlen=64`{unknown}))';
  assert.equal(classifyReason(r), 'value');
});

test('fill.mjs keeps a string enum a string and makes a big integer an integer', () => {
  const { yaml } = buildIsaConfigYaml(['RV64I', 'V', 'Zvl128b'], ALL, { format: 'udb' });
  const { doc } = fillUdbConfig(YAML.parse(yaml), 'v');
  if ('VECTOR_LS_INDEX_MAX_EEW' in doc.params) {
    assert.equal(typeof doc.params.VECTOR_LS_INDEX_MAX_EEW, 'string');
  }
  const high = fillUdbConfig(YAML.parse(yaml), 'h', { strategy: 'high' }).doc;
  assert.equal(typeof high.params.MTVEC_BASE_ALIGNMENT_DIRECT, 'bigint');
});

test(
  'validate.py: each kind of failure is reported as the kind it is',
  { skip: process.env.UDB_PYTHON ? false : 'UDB_PYTHON is not set' },
  async () => {
    const { compareWithModel } = await import('../scripts/udb-validate/agree.mjs');
    const { yaml } = buildIsaConfigYaml(['RV64I', 'C', 'F', 'Zca'], ALL, { format: 'udb' });
    const { doc } = fillUdbConfig(YAML.parse(yaml), 'base');
    const without = (name) => doc.implemented_extensions.filter((e) => e.name !== name);
    const { PHYS_ADDR_WIDTH: _, ...oneMissing } = doc.params;
    const cases = {
      valid: {},
      missing: { params: oneMissing },
      undefinedParam: { params: { ...doc.params, VLEN: 128 } },
      unknownParam: { params: { ...doc.params, NOT_A_PARAMETER: 1 } },
      schema: { params: { ...doc.params, PHYS_ADDR_WIDTH: 'wide' } },
      paramRule: { params: { ...doc.params, MSTATUS_FS_LEGAL_VALUES: [0] } },
      extension: { implemented_extensions: without('Zca') },
      unknownExtension: {
        implemented_extensions: [...doc.implemented_extensions, { name: 'Xfoo', version: '1.0.0' }],
      },
      unknownVersion: {
        implemented_extensions: [...without('F'), { name: 'F', version: '9.9.0' }],
      },
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'udb-validate-'));
    const configs = {};
    for (const [name, change] of Object.entries(cases)) {
      configs[name] = { ...doc, ...change, name };
      fs.writeFileSync(path.join(dir, `${name}.yaml`), YAML.stringify(configs[name]));
    }
    fs.writeFileSync(path.join(dir, 'broken.yaml'), 'name: broken\n');
    execFileSync(
      process.env.UDB_PYTHON,
      [
        path.join(root, 'scripts/udb-validate/validate.py'),
        path.join(dir, 'out.json'),
        ...[...Object.keys(cases), 'broken'].map((name) => path.join(dir, `${name}.yaml`)),
      ],
      { stdio: 'pipe' },
    );
    const results = JSON.parse(fs.readFileSync(path.join(dir, 'out.json'), 'utf8'));
    const found = Object.fromEntries(
      results.map((r) => [
        r.name,
        r.reasons.map((reason) => [classifyReason(reason), reason.split('\n')[0]]),
      ]),
    );
    const { broken, ...rest } = Object.fromEntries(results.map((r) => [r.name, r.error]));
    assert.ok(broken, 'a file UDB cannot load is an error, not a skip');
    assert.deepEqual(Object.values(rest).filter(Boolean), []);
    assert.equal(results.find((r) => r.name === 'valid').valid, true);
    assert.deepEqual(found, {
      valid: [],
      missing: [['structural', "Parameter is required but missing: 'PHYS_ADDR_WIDTH'"]],
      undefinedParam: [
        ['structural', "Parameter is not defined by this config: 'VLEN'. Failing condition(s):"],
      ],
      unknownParam: [['structural', "Parameter has no definition: 'NOT_A_PARAMETER'"]],
      schema: [['structural', "Parameter value violates the schema: 'PHYS_ADDR_WIDTH' = 'wide'"]],
      paramRule: [
        [
          'value',
          "Parameter requirements not met: 'MSTATUS_FS_LEGAL_VALUES'. Failing condition(s):",
        ],
      ],
      extension: [['structural', 'Extension requirement is unmet: C@2.0.0. Failing condition(s):']],
      unknownExtension: [['structural', 'Xfoo is not a known extension']],
      unknownVersion: [['structural', '9.9.0 is not a known version of extension F']],
      broken: [],
    });
    // The patterns agree.mjs reads: the parameter model finds the same faults.
    const known = results.filter((r) => r.name !== 'unknownParam');
    assert.deepEqual(compareWithModel(known, configs), []);
  },
);
