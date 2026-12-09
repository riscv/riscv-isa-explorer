/**
 * What may be removed from the workspace, and why.
 *
 * The bug these tests exist for: the profile floor (#214) was computed in one
 * place for display and re-derived from dependencies alone in the removal
 * guard. The two disagreed, so a mandatory extension could be toggled off from
 * a catalogue tile while the header still reported the configuration matched
 * the profile — exactly the false compliance the lock was added to prevent.
 * The panel path enforced the floor and the tile path did not, which is the
 * kind of divergence that only shows up when both callers are exercised.
 *
 * These run against the real PROFILES table rather than a fixture, so a future
 * edit that adds a mandatory extension to a profile is covered the day it lands.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLockedExtensions, missingMandatory, removalsFor } from '../src/workspaceLock.js';
import { BASE_ISA_IDS } from '../src/marchUtils.js';
import { COREQUISITES, SMART_DEPENDENCIES, closure, resolveSelection } from '../src/isaGraph.js';
import { PROFILES } from '../src/profiles.js';

const PROFILE = 'RVA23';
const mandatory = PROFILES[PROFILE];

test('the profile table used by these tests is non-trivial', () => {
  assert.ok(Array.isArray(mandatory) && mandatory.length > 0, `${PROFILE} should have members`);
});

test('a locked profile pins every one of its mandatory extensions', () => {
  const locked = computeLockedExtensions({
    workspaceIds: new Set(mandatory),
    seedProfile: PROFILE,
    baselineLocked: true,
    profiles: PROFILES,
  });

  for (const id of mandatory) {
    assert.ok(locked.has(id), `${id} is mandatory for ${PROFILE} and must be held while locked`);
    assert.ok(
      locked.get(id).includes(PROFILE),
      `${id} should name ${PROFILE} as the reason it cannot be removed`,
    );
  }
});

test('releasing the baseline releases the mandatory extensions', () => {
  const locked = computeLockedExtensions({
    workspaceIds: new Set(mandatory),
    seedProfile: PROFILE,
    baselineLocked: false,
    profiles: PROFILES,
  });

  // Nothing else is holding them, so with the floor released they are free.
  for (const id of mandatory) {
    assert.equal(locked.has(id), false, `${id} should be removable once the baseline is released`);
  }
});

test('an extension absent from the workspace is not pinned', () => {
  const [first, ...rest] = mandatory;
  const locked = computeLockedExtensions({
    workspaceIds: new Set(rest),
    seedProfile: PROFILE,
    baselineLocked: true,
    profiles: PROFILES,
  });

  assert.equal(locked.has(first), false, 'a floor only holds what is actually selected');
});

test('dependencies pin their providers, and name the dependant', () => {
  const locked = computeLockedExtensions({
    workspaceIds: new Set(['Zba', 'Zbb']),
    seedProfile: null,
    baselineLocked: false,
    smartDependencies: { Zbb: ['Zba'] },
  });

  assert.deepEqual(locked.get('Zba'), ['Zbb']);
  assert.equal(locked.has('Zbb'), false);
});

test('both reasons accumulate on the same extension', () => {
  const id = mandatory[0];
  const locked = computeLockedExtensions({
    workspaceIds: new Set([...mandatory, 'Dependant']),
    seedProfile: PROFILE,
    baselineLocked: true,
    smartDependencies: { Dependant: [id] },
    profiles: PROFILES,
  });

  assert.deepEqual(
    locked.get(id),
    [PROFILE, 'Dependant'],
    'the user should be told every reason an extension is held',
  );
});

test('no profile, no floor', () => {
  const locked = computeLockedExtensions({
    workspaceIds: new Set(mandatory),
    seedProfile: null,
    baselineLocked: true,
    profiles: PROFILES,
  });

  assert.equal(locked.size, 0);
});

test('missingMandatory reports exactly what the selection lacks', () => {
  const [dropped, ...kept] = mandatory;

  assert.deepEqual(
    missingMandatory({ workspaceIds: new Set(kept), seedProfile: PROFILE, profiles: PROFILES }),
    [dropped],
  );
  assert.deepEqual(
    missingMandatory({
      workspaceIds: new Set(mandatory),
      seedProfile: PROFILE,
      profiles: PROFILES,
    }),
    [],
    'a complete selection is missing nothing',
  );
  assert.deepEqual(
    missingMandatory({ workspaceIds: new Set(), seedProfile: null, profiles: PROFILES }),
    [],
    'without a seeding profile there is no floor to fall short of',
  );
});

test('accepts a plain iterable as well as a Set', () => {
  const locked = computeLockedExtensions({
    workspaceIds: mandatory,
    seedProfile: PROFILE,
    baselineLocked: true,
    profiles: PROFILES,
  });

  assert.equal(locked.size, mandatory.length);
});

const graphLockArgs = {
  smartDependencies: SMART_DEPENDENCIES,
  corequisites: COREQUISITES,
  profiles: PROFILES,
  resolve: resolveSelection,
  closure,
  baseIds: BASE_ISA_IDS,
};

test('conditional requirements lock implied extensions such as Zcd under RVA23', () => {
  const rva23Resolved = resolveSelection({ selected: PROFILES.RVA23, base: 'RV64I' }).resolved;
  const locked = computeLockedExtensions({
    workspaceIds: rva23Resolved,
    seedProfile: 'RVA23',
    baselineLocked: true,
    ...graphLockArgs,
  });

  assert.ok(locked.get('Zcd')?.includes('C'), `Zcd should be locked by C: ${locked.get('Zcd')}`);

  const rv32Cf = resolveSelection({ selected: ['RV32I', 'C', 'F'], base: 'RV32I' }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: rv32Cf, ...graphLockArgs })
      .get('Zcf')
      ?.includes('C'),
  );

  const sspmp = resolveSelection({ selected: ['RV64I', 'Sspmp', 'Sm'], base: 'RV64I' }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: sspmp, ...graphLockArgs })
      .get('Smpmpdeleg')
      ?.includes('Sspmp'),
  );

  const supmS = resolveSelection({ selected: ['RV64I', 'Supm', 'S'], base: 'RV64I' }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: supmS, ...graphLockArgs })
      .get('Ssnpm')
      ?.includes('Supm'),
  );

  const supmNoS = resolveSelection({ selected: ['RV64I', 'Supm'], base: 'RV64I' }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: supmNoS, ...graphLockArgs })
      .get('Smnpm')
      ?.includes('Supm'),
  );

  const zicfissU = resolveSelection({
    selected: ['RV64I', 'Zicfiss', 'U'],
    base: 'RV64I',
  }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: zicfissU, ...graphLockArgs })
      .get('S')
      ?.includes('Zicfiss'),
  );
});

test('requiresOneOf locks the sole selected option in a choice group', () => {
  const withZvl128 = resolveSelection({
    selected: ['RV64I', 'Zve32x', 'Zvl128b'],
    base: 'RV64I',
  }).resolved;
  const locked128 = computeLockedExtensions({ workspaceIds: withZvl128, ...graphLockArgs });
  assert.ok(locked128.get('Zve32x')?.includes('Zvl128b'));

  const withSvpbmt = resolveSelection({ selected: ['RV64I', 'Svpbmt'], base: 'RV64I' }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: withSvpbmt, ...graphLockArgs })
      .get('Sv39')
      ?.includes('Svpbmt'),
  );

  // Adding a second satisfier (Sv48) frees the extra option from the choice lock.
  const withSv48 = resolveSelection({
    selected: ['RV64I', 'Svpbmt', 'Sv48'],
    base: 'RV64I',
  }).resolved;
  assert.equal(
    computeLockedExtensions({ workspaceIds: withSv48, ...graphLockArgs }).has('Sv48'),
    false,
  );

  const withSsctr = resolveSelection({ selected: ['RV64I', 'Ssctr'], base: 'RV64I' }).resolved;
  assert.ok(
    computeLockedExtensions({ workspaceIds: withSsctr, ...graphLockArgs })
      .get('Sscsrind')
      ?.includes('Ssctr'),
  );
});

test('Zve32x and its own Zvl32b floor do not deadlock and remove cleanly together', () => {
  const withZve32x = resolveSelection({ selected: ['RV64I', 'Zve32x'], base: 'RV64I' }).resolved;
  const locked = computeLockedExtensions({ workspaceIds: withZve32x, ...graphLockArgs });

  assert.equal(locked.has('Zve32x'), false, 'Zve32x must stay removable');
  assert.deepEqual(
    removalsFor('Zve32x', { workspaceIds: withZve32x, locked, ...graphLockArgs }),
    new Set(['Zve32x', 'Zvl32b']),
  );
});

test('co-requisite pairs do not deadlock each other and remove together unless externally held', () => {
  const withSsccfg = resolveSelection({ selected: ['RV64I', 'Ssccfg'], base: 'RV64I' }).resolved;
  const unlocked = computeLockedExtensions({ workspaceIds: withSsccfg, ...graphLockArgs });

  assert.equal(unlocked.has('Ssccfg'), false);
  assert.equal(unlocked.has('Smcdeleg'), false);
  assert.deepEqual(
    removalsFor('Ssccfg', { workspaceIds: withSsccfg, locked: unlocked, ...graphLockArgs }),
    new Set(['Ssccfg', 'Smcdeleg']),
  );

  // When an external extension or locked profile holds one half, both stay locked.
  const heldPair = computeLockedExtensions({
    workspaceIds: ['A', 'B', 'Holder'],
    smartDependencies: { A: ['B'], B: ['A'], Holder: ['A'] },
    corequisites: { A: ['B'], B: ['A'] },
  });
  assert.ok(heldPair.get('A')?.includes('Holder'));
  assert.ok(heldPair.get('B')?.includes('A'));
});
