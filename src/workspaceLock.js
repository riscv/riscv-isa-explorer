/**
 * What currently holds an extension in the workspace, and why.
 *
 * Two independent things can pin an extension:
 *
 *   1. Another selected extension depends on it.
 *   2. The seeding profile lists it as mandatory and the baseline is locked
 *      (#214) — dropping H from RVA23 leaves something that is no longer RVA23.
 *
 * Both answers belong in one map because the UI presents them identically: a
 * tile or panel row refuses removal and names whatever holds the lock. Keeping
 * the two in separate places is what let the profile floor be enforced on one
 * removal path and silently bypassed on the other, so the header could claim
 * conformance for a configuration that had already lost a mandatory extension.
 *
 * Pure on purpose, in the style of marchUtils/exportUtils: no React, and the
 * dependency and profile tables are passed in rather than imported, so the
 * invariant can be tested without rendering anything.
 *
 * @param {object} args
 * @param {Set<string>|Iterable<string>} args.workspaceIds currently selected ids
 * @param {string|null} args.seedProfile profile that seeded the workspace
 * @param {boolean} args.baselineLocked whether that profile's floor is held
 * @param {object} args.smartDependencies id -> ids it requires
 * @param {object} args.profiles profile name -> mandatory ids
 * @returns {Map<string, string[]>} id -> the things requiring it
 */
export const computeLockedExtensions = ({
  workspaceIds,
  seedProfile,
  baselineLocked,
  smartDependencies = {},
  corequisites = {},
  profiles = {},
  resolve = null,
  closure = null,
  baseIds = null,
}) => {
  const selected = workspaceIds instanceof Set ? workspaceIds : new Set(workspaceIds ?? []);
  const locked = new Map();

  const pin = (id, reason) => {
    if (!locked.has(id)) locked.set(id, []);
    const reasons = locked.get(id);
    if (!reasons.includes(reason)) reasons.push(reason);
  };

  if (seedProfile && baselineLocked) {
    for (const id of profiles[seedProfile] || []) {
      if (selected.has(id)) pin(id, seedProfile);
    }
  }

  for (const ext of selected) {
    for (const dep of smartDependencies[ext] || []) {
      // Mutual co-requisites are removed together unless something else holds one.
      if (selected.has(dep) && !(corequisites[ext] || []).includes(dep)) pin(dep, ext);
    }
  }

  if (resolve && selected.size > 0) {
    const ids = [...selected];
    const base = baseIds ? (ids.find((id) => baseIds.has(id)) ?? null) : null;
    const { choices = [], conditional = [] } = resolve({
      selected: ids,
      base,
      applyChoiceDefaults: false,
    });

    for (const { ext, by } of conditional) {
      if (selected.has(ext) && selected.has(by)) pin(ext, by);
    }

    for (const choice of choices) {
      if (!selected.has(choice.node)) continue;
      const present = choice.options.filter((opt) => selected.has(opt));
      if (present.length !== 1) continue;
      const sole = present[0];
      // Skip locking when `choice.node` is only held by `sole` itself (e.g.
      // Zve32x -> Zvl32b); removing `sole` drops both together.
      const heldExternally = locked.get(choice.node)?.some((reason) => reason !== sole);
      if (closure && closure(sole).has(choice.node) && !heldExternally) continue;
      pin(sole, choice.node);
    }
  }

  // If external locks hold one half of a co-requisite pair, its partner stays locked too.
  let propagated = true;
  while (propagated) {
    propagated = false;
    for (const ext of selected) {
      if (!locked.has(ext)) continue;
      for (const peer of corequisites[ext] || []) {
        if (selected.has(peer) && !locked.has(peer)) {
          pin(peer, ext);
          propagated = true;
        }
      }
    }
  }

  return locked;
};

/**
 * All extensions removed alongside an unlocked `id`: its unpinned co-requisites
 * and any choice-group node that `id` pulled in which has no other satisfier or
 * holder left once `id` is gone.
 */
export const removalsFor = (
  id,
  {
    workspaceIds,
    locked = new Map(),
    corequisites = {},
    resolve = null,
    closure = null,
    baseIds = null,
  },
) => {
  const selected = workspaceIds instanceof Set ? workspaceIds : new Set(workspaceIds ?? []);
  const removed = new Set();
  if (!selected.has(id) || locked.has(id)) return removed;

  removed.add(id);
  for (const peer of corequisites[id] || []) {
    if (selected.has(peer) && !locked.has(peer)) removed.add(peer);
  }

  if (resolve && closure) {
    let changed = true;
    while (changed) {
      changed = false;
      const remaining = [...selected].filter((ext) => !removed.has(ext));
      const base = baseIds ? (remaining.find((ext) => baseIds.has(ext)) ?? null) : null;
      const { choices = [] } = resolve({
        selected: remaining,
        base,
        applyChoiceDefaults: false,
      });
      for (const choice of choices) {
        if (choice.satisfiedBy) continue;
        const candidate = choice.node;
        if (removed.has(candidate) || !closure(id).has(candidate)) continue;
        const heldByRemaining = remaining.some(
          (ext) => ext !== candidate && closure(ext).has(candidate),
        );
        const heldExternally = locked.get(candidate)?.some((reason) => !removed.has(reason));
        if (!heldByRemaining && !heldExternally) {
          removed.add(candidate);
          changed = true;
        }
      }
    }
  }

  return removed;
};

/**
 * The mandatory ids of `seedProfile` missing from the selection.
 *
 * Used to decide whether a configuration still conforms, and to restore the
 * floor when the baseline is re-locked.
 */
export const missingMandatory = ({ workspaceIds, seedProfile, profiles = {} }) => {
  if (!seedProfile) return [];
  const selected = workspaceIds instanceof Set ? workspaceIds : new Set(workspaceIds ?? []);
  return (profiles[seedProfile] || []).filter((id) => !selected.has(id));
};
