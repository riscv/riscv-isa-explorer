# What is tested, and where

Every key part of the explorer, the files that make it up, and the tests that
cover it. All of them run in CI on every push and pull request, and in the
pre-push hook before code leaves your machine (see "Running them" below).

`tests/coverage-map.test.mjs` reads this table. It fails when a file in `src/`
or `scripts/` is not listed, when a listed file or test does not exist, or
when none of a module's tests mentions it. So a new module cannot ship without
a row here and a test behind it.

| Part | Files | Tests |
|---|---|---|
| Extension catalogue | `src/riscv_extensions.json` | `data-integrity`, `catalog-coverage`, `zve-subsets`, `copy-counts` |
| Instruction encodings | `src/instr_dict.json`, `scripts/sync_instructions.mjs` | `catalog-coverage`, `data-integrity`, `sync-tooling` |
| Dependency graph and resolution | `src/isa-dependency-graph.json`, `src/isaGraph.js`, `scripts/seed-dependency-graph.mjs` | `isa-graph`, `dependency-closure`, `riscv-config-rules`, `sync-tooling`, `pipeline` |
| `-march` strings | `src/marchUtils.js`, `scripts/emit-march-matrix.mjs` | `march`, `profiles`, `dependency-closure` |
| Profiles | `src/profiles.js`, `src/profile-optional.json`, `scripts/sync-profile-optional.mjs` | `profiles`, `compare-model`, `pipeline` |
| Parameters | `src/isa-params.json`, `src/isaParams.js`, `src/paramModel.js`, `src/paramRules.js`, `scripts/sync_udb_params.mjs` | `isa-params`, `param-model`, `pipeline` |
| Exports (YAML, riscv-config, CSV, XLSX) | `src/exportUtils.js`, `src/profileExport.js`, `src/xlsxWriter.js` | `export`, `profile-export`, `pocket-guide` |
| UDB export check (`udb validate cfg` in CI) | `scripts/udb-validate/generate.mjs`, `scripts/udb-validate/fill.mjs`, `scripts/udb-validate/classify.mjs`, `scripts/udb-validate/report.mjs`, `scripts/udb-validate/agree.mjs`, `scripts/udb-validate/validate.py`, `.github/workflows/udb-validate.yml` | `udb-validate`, `export` |
| Share links and builder state, and the `?ext=`/`?insn=` links for every extension and instruction | `src/configPermalink.js`, `src/workspaceLock.js`, `src/permalinks.js` | `config-permalink`, `workspace-lock`, `permalinks`, `render-smoke` |
| ISA Configuration Builder | `src/WorkspacePanel.jsx`, `src/ProfileDownloadMenu.jsx`, `src/builderNotice.js`, `src/profileGap.js`, `src/ParametersView.jsx`, `src/paramEditing.js`, `src/udbImport.js`, `src/paramLog.js`, `src/askAi.js`, `src/ExportMenu.jsx`, `src/exportFormats.js` | `render-smoke`, `render-views`, `profile-export`, `builder-notice`, `profile-gap`, `param-editing`, `udb-import`, `param-log`, `export-menu` |
| Compare | `src/compareModel.js`, `src/CompareView.jsx`, `src/CompareTray.jsx` | `compare-model`, `render-smoke` |
| Encoding tools | `src/encodingUtils.js`, `src/encodingMap.js`, `src/EncodingMap.jsx`, `src/EncodingDiagram.jsx`, `src/encodingLayout.js` | `encoding-utils`, `encoding-map`, `encoding-layout`, `render-views` |
| Extension Sandbox | `src/sandboxModel.js`, `src/SandboxPanel.jsx` | `sandbox-model`, `render-views` |
| Instruction details (syntax, intrinsics, Compiler Explorer) | `src/instructionUsage.js`, `src/InstructionUsage.jsx`, `src/DetailSection.jsx`, `src/instructionMetadata.js`, `src/instruction-metadata.json`, `src/instruction-intrinsics.json`, `scripts/sync_instruction_metadata.mjs`, `scripts/sync_intrinsics.mjs` | `instruction-usage`, `pipeline`, `render-views` |
| Sail, Spike and ACT links | `src/instruction-references.json`, `scripts/sail-assembly.mjs`, `scripts/sync_reference_impls.mjs` | `reference-implementations`, `pipeline` |
| Upstream history (Linux) | `src/upstream-history.json`, `src/upstream-history-index.json`, `src/upstreamHistory.js`, `src/UpstreamHistory.jsx`, `scripts/upstream-history-lib.mjs`, `scripts/upstream-curated.mjs`, `scripts/kernel-git.mjs`, `scripts/sync_upstream_history.mjs`, `scripts/summarize_upstream_history.mjs` | `upstream-history`, `render-smoke` |
| Upstream history (QEMU) | `src/upstream-history-qemu.json`, `src/upstream-history-qemu-index.json`, `scripts/qemu-git.mjs`, `scripts/sync_qemu_history.mjs` | `qemu-history`, `upstream-history`, `render-smoke` |
| Upstream history (GCC) | `src/upstream-history-gcc.json`, `src/upstream-history-gcc-index.json`, `scripts/gcc-git.mjs`, `scripts/sync_gcc_history.mjs` | `gcc-history`, `upstream-history` |
| Upstream history (LLVM) | `src/upstream-history-llvm.json`, `src/upstream-history-llvm-index.json`, `scripts/llvm-git.mjs`, `scripts/llvm-review.mjs`, `scripts/sync_llvm_history.mjs` | `llvm-history`, `upstream-history` |
| Toolchain support and timeline | `src/toolchain-support.json`, `src/toolchainSupport.js`, `src/ToolchainSupport.jsx`, `src/ToolchainTimeline.jsx`, `scripts/toolchain-support.mjs`, `scripts/sync_toolchain_support.mjs`, `scripts/check-toolchain-gaps.mjs` | `toolchain-support`, `toolchain-gaps`, `render-views` |
| CSR details | `src/CsrDetails.jsx`, `src/csrLayout.js` | `csr-fields`, `csr-layout`, `render-views` |
| CSR address model | `src/csrAddressModel.js` | `csr-address-model` |
| Evolution | `src/evolutionModel.js`, `src/ExtensionEvolution.jsx` | `profile-export`, `copy-counts`, `render-views` |
| Specification link | `src/specLink.js` | `spec-link`, `render-views` |
| Main view, tiles and entry point | `src/risc_v_visualizer.jsx`, `src/ExtensionTile.jsx`, `src/tileMemo.js`, `src/main.jsx`, `src/RiscvLogo.jsx`, `src/index.css` (themes) | `render-smoke`, `render-views`, `extension-tile`, `theme-contrast` |
| Search (index, tile matches, what opens) | `src/searchModel.js` | `search-model`, `render-smoke` |
| Empty-state instruction explanation | `src/extensionNotes.js` | `no-instruction-message` |
| Focus handling in dialogs | `src/focusTrap.js` | `focus-trap` |
| Ask AI (behind a feature flag) | `src/AskAiLauncher.jsx`, `feature-flags.cjs` | `render-views` |
| Ratified list from the ISA manual (catches UDB lagging the manual) | `src/isa-manual-status.json`, `scripts/manual-status.mjs`, `scripts/sync_manual_status.mjs` | `manual-status`, `pipeline` |
| Completeness against UDB | `src/completeness.js`, `scripts/check-udb-completeness.mjs` | `completeness`, `udb-parser`, `sync-tooling` |
| UDB instruction ownership migration report | `scripts/report-instruction-owners.mjs` | `instruction-owners` |
| Shared UDB instruction reader | `scripts/udb-instruction-reader.mjs` | `instruction-owners`, `udb-parser` |
| Weekly UDB sync | `scripts/sync_udb_extensions.cjs` | `sync-tooling`, `csr-fields`, `catalog-coverage` |
| The UDB sync takes each extension's version, state and ratification date from UDB on every run, deferring to the ISA manual's ratified list; the catalogue agrees with UDB at the pinned commit | `scripts/udb-status.cjs` | `udb-status` |
| Opcodes drift report | `scripts/check-opcodes-drift.mjs` | `opcodes-drift` |
| Releasing issue assignments with no activity for 30 days (daily, `release-stale-claims.yml`) | `scripts/release-stale-claims.mjs` | `release-stale-claims` |
| Labelling pull requests with unsigned commits and explaining how to sign (`unsigned-commits.yml`) | `scripts/unsigned-commits.mjs` | `unsigned-commits` |
| The fast test run (`npm run test:fast`, every test that needs no build) | `scripts/test-fast.mjs` | `test-fast` |
| Documentation links | `scripts/map-doc-links.mjs` | `doc-links` |
| Every outbound link (collected from the data and the source; checked weekly by `check-outbound-links.yml`) | `scripts/check-outbound-links.mjs` | `outbound-links` |
| Crawler pages and sitemap | `scripts/static-pages.mjs` | `static-pages` |
| `src/` loads as ES modules, with no MODULE_TYPELESS_PACKAGE_JSON warning | `src/package.json` | `module-type` |
| Scripts and tests find their own files with `fileURLToPath`, so a checkout under a path with a space, or on Windows, works | `scripts/`, `tests/` | `file-paths` |
| Printable pocket guide (HTML on every build, PDF in the deploy job) | `scripts/pocket-guide.mjs`, `scripts/pocket-guide-pdf.mjs` | `pocket-guide` |
| Scheduled workflows (bot identity, build before test, failure alert), action references pinned to commit SHAs, CI's steps matching `npm run check`, every workflow's Node version read from `.nvmrc`, which `engines` allows, and Renovate's every-other-week schedule | `.github/workflows/`, `renovate.json` | `sync-tooling` |

Test names are files in `tests/`, without `.test.mjs`.

## What runs where

| Check | CI (`ci.yml`) | Pre-push hook |
|---|---|---|
| `npm run build` | yes | yes |
| `npm run lint` | yes | yes |
| `npm run sync:check` (instruction data matches `instr_dict.json`) | yes | yes |
| `npm test`, with riscv-unified-db at the pinned commit | yes | yes, when `../riscv-unified-db` or `UDB_DIR` is checked out (UDB checks skip otherwise) |
| Generated `-march` strings against clang | yes | no |

CI clones riscv-unified-db at the commit `src/isa-dependency-graph.json`
records, and riscv-isa-manual at the commit `src/isa-manual-status.json`
records, so those checks run against exactly the upstream the data came from,
and a clone fails if its commit is not on GitHub.

Two tests skip everywhere unless `RISCV_CLANG` names a recent RISC-V clang:
assembling every instruction example and compiling every intrinsic. Run them
after a sync of instruction metadata or intrinsics.

## Running them

```bash
npm run check                      # build, lint, sync:check and tests, as CI and the hook run them
npm run test:fast                  # every test except the two render tests, no build needed (about 4 s)
node --test tests/render-views.test.mjs
UDB_DIR=../riscv-unified-db npm test   # include the UDB checks
```

The hook is installed by `npm install` (the `prepare` script sets
`core.hooksPath` to `.githooks`). Skip it for one push with
`git push --no-verify`, for example on a docs-only branch.
