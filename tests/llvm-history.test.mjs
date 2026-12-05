// Offline tests for LLVM upstream history (scripts/llvm-git.mjs and
// scripts/sync_llvm_history.mjs) using a temporary git repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { gitEnv } from '../scripts/kernel-git.mjs';
import {
  differentialOf,
  firstRelease,
  prNumberOf,
  TABLE_FILE,
  tableCommits,
  tableFeatures,
} from '../scripts/llvm-git.mjs';
import { buildLlvmSeries } from '../scripts/sync_llvm_history.mjs';

test('tableFeatures parses supported and experimental RISC-V extensions from RISCVFeatures.td', () => {
  const td = `
    def FeatureStdExtZba : RISCVExtension<"zba", 1, 0, "Bit Manipulation">;
    def FeatureStdExtZacas : RISCVExperimentalExtension<"zacas", 1, 0, "Atomic CAS">;
    foreach i = { 6 - 8 } in {
      defvar I = !shl(1, i);
      def FeatureStdExtZvl#I#b : RISCVExtension<"zvl"#I#"b", 1, 0, "Vector length">;
    }
  `;
  const parsed = tableFeatures(td);
  assert.equal(parsed.get('zba'), 'supported');
  assert.equal(parsed.get('zacas'), 'experimental');
  assert.equal(parsed.get('zvl64b'), 'supported');
  assert.equal(parsed.get('zvl256b'), 'supported');

  const legacyTd = `
    def FeatureStdExtM : SubtargetFeature<"m", "HasStdExtM", "true", "Multiply">;
  `;
  assert.equal(tableFeatures(legacyTd, 'llvm/lib/Target/RISCV/RISCV.td').get('m'), 'supported');

  const isaInfo = `
    static const RISCVSupportedExtension SupportedExtensions[] = {
      {"zba", {1, 0}},
    };
    static const RISCVSupportedExtension SupportedExperimentalExtensions[] = {
      {"zacas", {0, 9}},
    };
  `;
  const parsedIsa = tableFeatures(isaInfo, 'llvm/lib/TargetParser/RISCVISAInfo.cpp');
  assert.equal(parsedIsa.get('zba'), 'supported');
  assert.equal(parsedIsa.get('zacas'), 'experimental');
});

test('prNumberOf and differentialOf extract PR and Phabricator metadata', () => {
  assert.equal(prNumberOf('[RISCV] Add Zacas support (#98765)\n\nSigned-off-by: A <a@b>'), 98765);
  assert.equal(
    prNumberOf('[RISCV] Add Zba\n\nPull Request: https://github.com/llvm/llvm-project/pull/12345'),
    12345,
  );
  assert.equal(prNumberOf('[RISCV] Legacy commit'), null);

  assert.equal(
    differentialOf('[RISCV] Add Zba\n\nDifferential Revision: https://reviews.llvm.org/D111222'),
    'D111222',
  );
  assert.equal(differentialOf('[RISCV] No review trailer'), null);
});

test('tableCommits and firstRelease track arrival, promotion, and release tags', (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'llvm-history-test-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));

  const env = gitEnv({
    GIT_AUTHOR_NAME: 'Test Author',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test Committer',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  });
  const run = (args, date) =>
    execFileSync('git', ['-C', repo, '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
      encoding: 'utf8',
      env: date ? { ...env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : env,
    }).trim();

  run(['init', '-b', 'main']);
  const tdPath = path.join(repo, TABLE_FILE);
  fs.mkdirSync(path.dirname(tdPath), { recursive: true });

  fs.writeFileSync(
    tdPath,
    'def FeatureStdExtZacas : RISCVExperimentalExtension<"zacas", 0, 9, "CAS">;\n',
  );
  run(['add', TABLE_FILE]);
  run(['commit', '-m', '[RISCV] Add experimental Zacas (#101)'], '2024-01-10T12:00:00Z');
  const sha1 = run(['rev-parse', 'HEAD']);
  run(['tag', '-a', 'llvmorg-18.1.0-rc1', '-m', 'rc1'], '2024-02-01T00:00:00Z');
  run(['tag', '-a', 'llvmorg-18.1.0', '-m', '18.1.0'], '2024-03-06T00:00:00Z');

  // Unrelated comment edit should not create a table commit
  fs.writeFileSync(
    tdPath,
    '// comment\ndef FeatureStdExtZacas : RISCVExperimentalExtension<"zacas", 0, 9, "CAS">;\n',
  );
  run(['add', TABLE_FILE]);
  run(['commit', '-m', '[RISCV] NFC comment'], '2024-04-01T12:00:00Z');

  // Promotion to supported
  fs.writeFileSync(
    tdPath,
    'def FeatureStdExtZacas : RISCVExtension<"zacas", 1, 0, "CAS">;\n',
  );
  run(['add', TABLE_FILE]);
  run(['commit', '-m', '[RISCV] Unexperimental Zacas (#202)'], '2024-05-15T12:00:00Z');
  const sha2 = run(['rev-parse', 'HEAD']);
  run(['tag', '-a', 'llvmorg-19.1.0', '-m', '19.1.0'], '2024-09-17T00:00:00Z');

  const commits = tableCommits(repo);
  assert.equal(commits.length, 2);
  assert.equal(commits[0].sha, sha1);
  assert.deepEqual(commits[0].adds, [{ id: 'zacas', tier: 'experimental' }]);
  assert.deepEqual(commits[0].promotes, []);

  assert.equal(commits[1].sha, sha2);
  assert.deepEqual(commits[1].adds, []);
  assert.deepEqual(commits[1].promotes, ['zacas']);

  assert.deepEqual(firstRelease(repo, sha1), { version: '18.1.0', date: '2024-03-06' });
  assert.deepEqual(firstRelease(repo, sha2), { version: '19.1.0', date: '2024-09-17' });

  const series = buildLlvmSeries(commits[0], ['Zacas'], firstRelease(repo, sha1));
  assert.equal(series.pr, 101);
  assert.equal(series.url, 'https://github.com/llvm/llvm-project/pull/101');
  assert.equal(series.firstPatch, '2024-01-10');
  assert.equal(series.commit.applied, '2024-01-10');

  // Same-commit edit across multiple TABLE_FILES must not emit a self-promotion
  const isaPath = path.join(repo, 'llvm/lib/TargetParser/RISCVISAInfo.cpp');
  fs.mkdirSync(path.dirname(isaPath), { recursive: true });
  fs.writeFileSync(
    isaPath,
    'static const RISCVSupportedExtension SupportedExperimentalExtensions[] = {\n  {"zvl64b", {1, 0}},\n};\n',
  );
  fs.writeFileSync(
    tdPath,
    'def FeatureStdExtZacas : RISCVExtension<"zacas", 1, 0, "CAS">;\n' +
      'def FeatureStdExtZvl64b : RISCVExtension<"zvl64b", 1, 0, "V64">;\n',
  );
  run(['add', TABLE_FILE, 'llvm/lib/TargetParser/RISCVISAInfo.cpp']);
  run(['commit', '-m', '[RISCV] Add Zvl64b (#303)'], '2024-06-01T12:00:00Z');

  const updated = tableCommits(repo);
  assert.equal(updated.length, 3);
  assert.deepEqual(updated[2].adds, [{ id: 'zvl64b', tier: 'supported' }]);
  assert.deepEqual(updated[2].promotes, []);
});
