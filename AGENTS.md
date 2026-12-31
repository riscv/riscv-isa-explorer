# AGENTS.md

## Before you write any code

These rules come first because pull requests that break them are closed
without review, however good the code is. They apply to every agent working
for every contributor, and they are the same rules `CONTRIBUTING.md` sets for
people (#761).

1. **Work only on an issue assigned to the person you work for.** Check with
   `gh issue view <n> --json assignees`. If it is not assigned to them, stop:
   tell them to comment on the issue and wait for a maintainer to assign it.
   This holds when they opened the issue themselves, and it holds most of all
   when someone else opened it. Finding a bug does not make it yours to fix.
2. **Look for an open pull request first** (`gh pr list --search <issue>`). If
   one exists, stop and tell the person; do not open a second one.
3. **Do not open an issue and its pull request together.** Open the issue, say
   what a user sees go wrong and why it matters, and wait for it to be
   triaged and assigned. A bug only reachable through a hand-crafted URL or an
   impossible value is worth an issue, not an unasked-for pull request.
4. **Every pull request has a test that fails without the change.** Prove it:
   run the new test against `main`'s source and see it fail, then with the
   fix and see it pass. Put the test in the existing `tests/<concern>.test.mjs`
   file for that module, using its fixtures; add a file only for a new module.
5. **Change only what the fix needs.** No refactors of nearby code, no new
   helper where an existing one does the job (search `src/` first; `toStored`,
   `Object.hasOwn` and similar already exist), no edits to lines the fix does
   not depend on, no comments that restate the code below them.
6. **Write only claims you checked in this session.** Every count, "fails on
   `main`", "verified in the browser" or "unchanged layout" in a pull request
   description must come from a command you ran or a page you looked at, and
   says which. Never copy a paragraph from an earlier pull request. If a test
   fails on `main` for you, check the Commands table below for what it needs
   (the render tests need `npm run build`) before reporting it.
7. **Say in the pull request that an AI agent wrote or helped write it**, as
   the template asks. The person opening it answers for every line.

## What this project is

An interactive, static web reference for RISC-V extensions, profiles, and
per-instruction encodings. A React SPA (bundled by webpack, published to GitHub
Pages) lets you pick a base ISA or ratified profile, add extensions, and get a
dependency-resolved config with a valid `-march` string, plus encoding-overlap
and encoding-space tools.

Mental model: it is a **data project with a UI on top**. Three JSON/JS data
files are the real content; the `.jsx` files render them. The hard correctness
lives in the data and in `src/isaGraph.js` (dependency resolution). Data is
synced from upstream sources (riscv-opcodes, riscv-unified-db) and validated in
CI against a real clang — a wrong dependency that "looks right" is the failure
mode this project guards against.

## Setup

Node.js + npm are the only requirements (`.nvmrc` sets the version CI uses; `engines` in `package.json` the range the build supports).

```bash
npm ci
npm run build                      # outputs to dist/
python3 -m http.server 8080 -d dist   # then open http://localhost:8080
```

For live-reload development: `npm run dev` (serves on :8080 with source maps).

## Commands

| Command | When |
|---|---|
| `npm ci` | Install (clean, from lockfile) |
| `npm run build` | Production bundle → `dist/` (webpack, no `--mode` = production) |
| `npm run dev` | Dev server with HMR + source maps |
| `npm test` | Full suite (`node --test tests/*.test.mjs`). `render-smoke` and `render-views` mount `dist/`, so run `npm run build` first or they fail with "the built bundle is present" |
| `npm run test:fast` | Every test except the ones that mount `dist/` (`render-smoke`, `render-views`): no build, about 4 s. For iterating; run `npm run check` before a push |
| `node --test tests/march.test.mjs` | Run a **single test file** |
| `node --test --test-name-pattern="never emits the g shorthand"` | Run **one test by name** |
| `npm run lint` | ESLint (flat config, must stay green — it's a ratchet) |
| `npm run format` | Prettier over `src/**/*.{js,jsx,css}` |
| `npm run sync` | Regenerate instruction data from `src/instr_dict.json` |
| `npm run sync:check` | Check instruction drift, write nothing (`sync --dry-run --strict`) |
| `npm run sync:udb` | Sync extension metadata from riscv-unified-db |
| `npm run sync:intrinsics -- <rvv-intrinsic-doc> <riscv-c-api-doc>` | Regenerate `src/instruction-intrinsics.json` |
| `npm run sync:references -- <sail-riscv> <riscv-isa-sim> <riscv-arch-test>` | Regenerate `src/instruction-references.json` |
| `npm run sync:manual-status -- <riscv-isa-manual>` | Regenerate `src/isa-manual-status.json` (the manual's ratified list) |
| `npm run sync:toolchains` | Regenerate `src/toolchain-support.json` (fetches from GitHub and sourceware) |
| `npm run sync:upstream -- <path-to-linux>` | Regenerate `src/upstream-history.json` and its index: how each extension got into Linux (a kernel clone, blobless is enough, and lore.kernel.org) |
| `npm run sync:upstream:qemu -- <path-to-qemu>` | Regenerate `src/upstream-history-qemu.json` and its index: how each extension got into QEMU (a blobless QEMU clone and lore.kernel.org) |
| `npm run sync:upstream:gcc -- <path-to-gcc>` | Regenerate `src/upstream-history-gcc.json` and its index: how each extension got into GCC (a blobless GCC clone and `inbox.sourceware.org/gcc-patches/`) |
| `npm run sync:upstream:llvm -- <path-to-llvm>` | Regenerate `src/upstream-history-llvm.json` and its index: how each extension got into LLVM/Clang (a blobless llvm-project clone, Phabricator archive, and GitHub PRs; pass `--weekly` in CI to skip re-fetching committed Phabricator metadata) |
| `npm run summarize:upstream` | Write AI summaries for new or changed series (Bedrock, needs AWS credentials; `--dry-run` sends nothing) |
| `npm run sync:params -- <path-to-udb>` | Regenerate `src/isa-params.json` (UDB parameter definitions) |
| `npm run graph:check -- <path-to-udb>` | Check dependency graph vs UDB |
| `npm run links:check` | Verify doc URLs resolve on docs.riscv.org |
| `npm run links:outbound` | Check every outbound link (docs, UDB, Sail/Spike/ACT, intrinsics); a weekly workflow keeps one issue of broken ones |
| `npm run opcodes:check -- <path-to-riscv-opcodes>` | Report missing encodings and bits that disagree (drafts included) |
| `npm run udb:check -- <path-to-udb> [--published]` | Report ratified extensions/instructions we lack; `--published` also checks every draft we list |
| `npm run toolchain:check` | Report the ratified extensions each tool's newest release does not accept (committed data, no network) |

There is no separate typecheck (no TypeScript).

## Architecture

Entry: `src/main.jsx` mounts `<RISCVExplorer/>` (`src/risc_v_visualizer.jsx`).

```
src/
  main.jsx                    # React entry, imports index.css
  risc_v_visualizer.jsx       # main view
  WorkspacePanel.jsx          # ISA Configuration Builder panel
  ExportMenu.jsx / exportFormats.js  # the one export menu (toolbar and panel): Standard, UDB, riscv-config
  ExtensionTile.jsx           # one extension tile (memoised; see tileMemo.js)
  CompareView / CompareTray / compareModel.js   # side-by-side comparison
  EncodingMap.jsx / encodingMap.js              # opcode-space map
  EncodingDiagram.jsx                           # bit-field diagram
  isaGraph.js                 # dependency resolution: resolveSelection, closure, explain, validateGraph
  paramModel.js / paramRules.js  # every UDB parameter's scope, state and rules; IDL subset evaluator
  ParametersView.jsx / paramEditing.js  # the builder's Parameters tab; editors, stored form ({$int} for 64-bit)
  udbImport.js                # a UDB config into the builder, with a report (yaml loaded on demand)
  paramLog.js / askAi.js      # the tab's activity log, undo history, backup/restore; Ask AI question for a selected parameter
  marchUtils.js               # -march assembly + canonical ordering (pure, no React, no catalog import)
  exportUtils.js              # YAML + riscv-config export
  profileExport.js            # profile membership (mandatory/implied/optional) + YAML/JSON/CSV/XLSX download
  xlsxWriter.js               # dependency-free .xlsx writer (stored zip + CRC-32)
  ProfileDownloadMenu.jsx     # Download menu shown while a profile is highlighted
  focusTrap.js                # modal focus trapping
  configPermalink.js          # ?profile= and ?cfg= share links; shared builder-state sanitiser
  InstructionUsage.jsx        # syntax, intrinsic, Compiler Explorer, Sail/Spike/ACT links
  instructionUsage.js         # syntax, examples, per-instruction -march, godbolt and Sail/Spike/ACT URLs
  ToolchainSupport.jsx / toolchainSupport.js   # build/run tool releases per extension and per -march
  ToolchainTimeline.jsx       # the Evolution dialog's per-tool timeline (toolchainTimeline())
  specLink.js                 # the details panel's Read Online button label
  profiles.js                 # ratified profile definitions
  --- data (the source of truth) ---
  riscv_extensions.json       # extension catalogue + per-extension instruction encodings
  isa-dependency-graph.json   # dependencies/conflicts/params, one citation per edge
  isa-params.json             # UDB parameter DEFINITIONS, generated (see gotchas)
  instr_dict.json             # instruction encodings, HAND-MAINTAINED (see gotchas)
  instruction-metadata.json   # UDB descriptions + assembly templates, generated
  instruction-intrinsics.json # C intrinsics per instruction, generated (sync:intrinsics)
  instruction-references.json # Sail/Spike source and ACT test locations, generated (sync:references)
  toolchain-support.json      # first Clang/GCC/binutils/QEMU/Linux release per -march token (sync:toolchains)
  isa-manual-status.json      # the ISA manual prefaces' ratified list, checked against the catalogue
scripts/                      # sync/seed/check tooling (.mjs / .cjs)
  static-pages.mjs            # crawler-readable page per extension + sitemap, run by the build
  pocket-guide.mjs            # printable A6 pocket guide HTML (full + per profile), run by the build
  pocket-guide-pdf.mjs        # prints dist/pocket-guide/*.html to PDF with headless Chrome (deploy only)
tests/                        # node:test suites (*.test.mjs)
public/index.html             # webpack HTML template
feature-flags.cjs             # build-time switches, read by the config AND the bundle
```

Data flow: upstream (riscv-opcodes, riscv-unified-db) → `scripts/*` sync → data
files → `isaGraph.js` resolves a selection → `marchUtils.js`/`exportUtils.js`
emit strings/files → React renders. `marchUtils.js` never imports the catalog;
callers pass the flat array. Dependency data is owned only by `isaGraph.js`.

**To add an extension:** add an entry to the right group in
`src/riscv_extensions.json` (`id`, `name`, `tags`, `desc`, `use`, `url`; `tags`
are riscv-opcodes extension names and drive instruction membership), then
`node scripts/seed-dependency-graph.mjs --udb <path-to-udb>` to create its graph
node, then `npm test`. A catalogue entry without a graph node fails the tests.

**To add an instruction:** add to `src/instr_dict.json` keyed by mnemonic
lowercased with `.`→`_` (`SC.W` → `sc_w`), with `encoding`/`variable_fields`/
`extension`/`match`/`mask`. `extension` must match a catalogue entry's `tags`.
Then `npm run sync` and `npm run check`.

**To add a profile:** edit `src/profiles.js` by hand from the spec.

## Conventions

- Prettier: single quotes, `printWidth: 100`, trailing commas `all`, always
  parenthesise arrow params. Run `npm run format`.
- JSX uses the **classic** React transform (Babel `@babel/preset-react`, no
  `runtime` option) — every `.jsx` needs `React` in scope even if unused;
  `react/react-in-jsx-scope` is an error. Do not "clean up" that import.
- Data files carry provenance: every dependency-graph edge needs a citation
  (`udb`, `isa-manual`, or `clang`); an uncited edge fails `validateGraph`.
- Pure modules (`marchUtils.js`, `exportUtils.js`) take no React and don't
  import data — the catalog is passed in. Keep it that way.
- Tests are `node:test` + `assert`, one `*.test.mjs` per concern; no framework.
- Commit subjects: Conventional Commits (`fix:`, `feat:`, `chore:`, `data:`,
  `ci:`), imperative, often ending with the PR number.

## Gotchas / do-not-touch

- **`src/instr_dict.json` is hand-maintained, NOT regenerated.** It carries
  entries upstream lacks (252 expanded vector segment load/store forms; expanded MOP/C.MOP). A
  regenerate would delete them. `npm run opcodes:check` only *reports* drift and
  leaves the call to a human — never auto-apply it.
- **Extension metadata comes from riscv-unified-db, never from a hand edit.**
  `state`, `version` and `ratification_date` in `src/riscv_extensions.json` are
  written by `npm run sync:udb`. A PR that types them in by hand, even for an
  extension UDB does not carry yet, is redirected to riscv-unified-db: a hand
  value has no upstream to follow, so every freeze, version bump or ratification
  would need someone to remember it, and the explorer drifts from UDB (#670;
  #667 and #668 were closed for this). The one exception is the ISA manual
  outranking UDB on what is ratified (below).
  The sync reconciles all three fields with UDB on every run, not only when
  one is missing (`scripts/udb-status.cjs`, #734): filling gaps only meant
  Zibi kept 0.7.0 after UDB ratified 1.0.0 and dropped 0.7.0, and every
  export with Zibi failed `udb validate`. Where the manual lists an extension
  as ratified, a UDB value that contradicts it is not written; the sync prints
  it under "kept from the ISA manual". `tests/udb-status.test.mjs` fails when
  the catalogue and UDB disagree at the pinned commit.
- **The weekly UDB sync cannot ADD an extension.** `scripts/sync_udb_extensions.cjs`
  iterates the catalogue, so it enriches entries that already exist and is blind
  to anything upstream has that we do not. `npm run udb:check` watches that
  direction, and a weekly workflow files the result as one issue it keeps
  updated. Adding an extension stays a human decision: it needs a description, a
  use case, a doc link and a graph node, none of which UDB supplies.
  Its "Still missing from UDB" watchlist is *derived* — an entry carrying a
  `long_name` counts as already synced — so describing an extension ourselves is
  what drops it off the list. Anything UDB has never carried therefore has to be
  named in `ALWAYS_WATCH`, or the one part of the catalogue where we are ahead
  of UDB is the one part the report goes quiet about. It is empty since UDB
  shipped the SPMP family (2026-10); drop an id once UDB ships it, though a
  stale one no longer fails the weekly sync. `tests/sync-tooling.test.mjs`
  checks both directions against the UDB checkout.
- **Mutual UDB requirements are co-requisites, not cycles.** Smcdeleg and
  Ssccfg each require the other in UDB because they are implemented together.
  The seeder marks such pairs `corequisite: true` on both edges, and
  `validateGraph` accepts only a pair marked on both sides; any other cycle is
  still an error. `closure()` already walks the pair correctly (pick one, get
  both). A hand edge in `LOCAL_EDGES` that reverses a UDB edge makes a real
  cycle: SPMP's Smpmpdeleg -> Sspmp was removed for that reason.
- **Conditional requirements are `requiresWhen` edges, applied at resolution.**
  UDB writes some requirements as conditions: C requires Zcd when D is
  present, and Zcf when F is present below 64 bits; Zicfiss with U requires S;
  Supm requires Ssnpm or Smnpm depending on S. The seeder turns these into
  `requiresWhen` edges, and `resolveSelection()` applies them after the plain
  closure, repeating until nothing changes. `closure()` cannot see them, since
  a condition depends on the rest of the selection, so profile membership adds
  them through `conditionallyImplied()`. Conditions on parameter values
  (Smnpm, Shvsatpa) and Zce's per-version alternatives are not represented;
  those nodes keep `conditionalRequirements: true` (#587).
- **The Zve\* instruction sets are DERIVED, not synced.** riscv-opcodes has no
  `rv_zve*` tag and unified-db files all 627 vector instructions under one owner
  (`Zvl32b`), so nothing upstream says what each embedded subset contains. The
  rules in `scripts/sync_instructions.mjs` compute them from V using the EEW and
  FP table in unpriv §30.1.18.2. No upstream check can catch an error in this;
  `tests/zve-subsets.test.mjs` pins the rules and the exact counts instead.
  Change a rule, never the 2,500 generated entries.
- **`npm run udb:check` reports two coverage numbers, and only the first
  gates.** Global coverage asks "is this encoding in the catalogue anywhere" —
  that is `complete`, and a failure there is unambiguous. Per-extension coverage
  asks "does an extension upstream attributes it to actually list it", and sits
  far lower (≈54%) because attribution differences are often legitimate: UDB
  files VADD.VV under Zvl32b, this catalogue under V. Watch it move; do not
  gate on it. Reporting only the first is how five extensions shipped with empty
  instruction maps while every check passed.
  Pass `--published` (the weekly workflow does, and so does
  `tests/sync-tooling.test.mjs`) to also check every extension the catalogue
  lists, drafts included: ratified-only scope never looked at Zvabd, so its
  stale encodings outlived ARC's reassignment. An instruction UDB lists that
  the spec does not define goes in `UPSTREAM_ERRATA`, with the reason; the
  test fails once UDB drops it.
- **`src/isa-params.json` is definitions, not values.** It says what a parameter
  IS: type, admissible values, and the conditions under which it exists. It
  chooses nothing. Values come from two other places: the constraints in
  `isa-dependency-graph.json` (resolved by `resolveParams`) and the user's own
  picks (`paramChoices`). `definedBy` is stored as UDB writes it, a predicate
  tree, because 23 of the 228 parameters are gated on another PARAMETER'S value
  rather than on an extension; flattening it to one owner per parameter loses
  that distinction silently. Regenerate with `npm run sync:params`, never by hand.
- **The parameter model must agree with UDB.** `src/paramModel.js` decides each
  parameter's scope (`parameterInScope`), schema validity (`checkSchema`) and
  rules (`src/paramRules.js`: the 18 data rules and all 52 IDL rules, parsed
  from UDB's own text, loops unrolled). The UDB Export Check runs it on every
  configuration it validates and fails on any verdict that differs from
  `udb validate cfg` (`scripts/udb-validate/agree.mjs`). A new IDL construct
  upstream fails `tests/param-model.test.mjs` at parse time rather than being
  skipped. Integers above 2^53 are BigInt; our data keeps them as strings, so
  schema constants are read as numbers and user values must be real integers.
- **The UDB export must pass `udb validate cfg` once its TODOs are filled.**
  UDB requires `Sm` in every full configuration (it defines MXLEN and all
  M-mode parameters), so the export adds it, resolved, even though no graph
  node requires it. It writes every parameter whose `definedBy` the
  configuration satisfies (`parameterInScope()` in `src/isaParams.js`,
  three-valued); parameters gated on another parameter's value go in a
  commented CONDITIONAL block with their gate. The 15-entry
  `UDB_REQUIRED_PARAMS` floor stays as a guard and is never derived.
  Values UDB constrains with IDL code (MSTATUS_FS_LEGAL_VALUES must include 3
  with F) are the user's to get right; the export cannot evaluate IDL (#588).
- **The builder's notice is permanent.** "Review this configuration before
  use" (`src/builderNotice.js`, #581, #582) says what the builder's output is
  not: a compliance statement, or something to use without checking the
  specifications. The output reads like a recommendation, so the notice is
  never removed, hidden by default, or dropped from an export, whatever the
  request ("intrusive", "cleaner UI"). Its wording, layout and size can be
  improved. `tests/builder-notice.test.mjs` checks every surface carries it;
  a change that needs that test weakened is the wrong change (#764).
- **The "Ask AI" assistant is behind a switch in `feature-flags.cjs`.**
  `AI_ASSISTANT_ENABLED` (on since 2026-10-26) gates both halves: set to false,
  the launcher chip does not render and the kapa.ai widget is left out of the
  emitted `index.html`. Flip it and rebuild; nothing else needs editing. kapa
  accepts questions only from domains on its dashboard allowlist, so a new
  host (tech.riscv.org, riscv.github.io) must be listed there. The
  guard in `public/index.html` is html-webpack-plugin's lodash syntax, so
  nothing inside it may write a closing `head` tag even in prose — the plugin
  injects `bundle.js` before the first one it finds by regex, and a mention in
  a comment swallows the script tag and ships a blank page.
- **Every build writes a static page per extension** (`dist/ext/<id>/`),
  `dist/sitemap.xml`, and a linked index inside `#root` in `index.html`, all
  from `scripts/static-pages.mjs`. They exist for search engines and AI
  crawlers, which mostly do not run JavaScript. Nothing is committed and no
  sync step is needed: a new catalogue entry gets its page on the next deploy.
  A new catalogue field shows up there only if the template renders it.
  An id in `RENAMED_EXTENSION_IDS` (`src/permalinks.js`) also gets a redirect
  at its old address, left out of the sitemap and the index (#858).
  `tests/static-pages.test.mjs` guards coverage, escaping, the redirects and
  the sitemap.
- **The pocket guide PDFs are printed only in the deploy job**, with the
  runner's Chrome (`npm run guide:pdf`, after the build). The build writes
  only the HTML (`dist/pocket-guide/*.html`), so PR CI and `npm run dev` have
  no PDFs and the Download menu's guide links 404 there. Locally: `npm run
  build && npm run guide:pdf` with Chrome installed (or `CHROME_BIN` set).
  Its fonts (IBM Plex, `scripts/fonts/`) are vendored and embedded in the
  HTML, so a local PDF and the deploy job's match; never let it fall back to
  system fonts.
  Page numbers are computed by `scripts/pocket-guide.mjs`, not by CSS, so
  nothing on a page may grow with the data: raise a per-page cap
  (`INSTRUCTION_CAP` and friends) only after printing and looking at the
  worst-case page.
- **The instruction examples are generated and checked by assembling them.**
  `src/instructionUsage.js` turns each UDB operand template into a concrete
  line, and `tests/instruction-usage.test.mjs` assembles all of them, and
  compiles every intrinsic, when `RISCV_CLANG` names a RISC-V clang (CI's
  distro clang is too old, so it is opt-in: run it after a sync). A UDB
  template that is simply wrong goes in `ASSEMBLY_FIXES`, which the tests
  fail on once upstream is fixed. A UDB description that is wrong for an RV32
  row (`c.ldsp.rv32`) goes in `RV64_FORM_TEXT` (`src/instructionMetadata.js`),
  and the row shows the reason instead. Compiler Explorer links are pinned to
  clang 23.1; extensions it only takes as experimental are listed in
  `COMPILER_EXPLORER_UNSUPPORTED` and get no link.
  `tests/toolchain-support.test.mjs` checks that list against
  `src/toolchain-support.json` for the pinned version, so bumping the
  compiler tells you what to change.
- **Sail links come from a parser, not a table.** Sail shares one execute
  clause between many instructions and builds mnemonics from pieces
  (`"l" ^ width_mnemonic(width) ^ maybe_u(...)`), so `scripts/sail-assembly.mjs`
  expands each assembly mapping into a pattern and follows the enum to its
  match arm. A clause using a helper it cannot expand is skipped and the sync
  prints it; it never falls back to a wildcard, which would link instructions
  to another extension's code. Instructions sharing an encoding with another
  (hints, `c.addiw` in `c_jal.h`) are listed in `SHARED_ENCODING` in
  `scripts/sync_reference_impls.mjs`. The RV32 register-pair forms (`ld.rv32`)
  deliberately get no Sail link until Sail has Zilsd.
  `.github/workflows/sync-reference-impls.yml` re-syncs weekly but opens a
  pull request only when an instruction gains or loses a link (the sync's
  `--report` says which); new upstream commits alone don't, since every link
  is pinned and stays correct. A coverage drop fails the tests' floors and
  opens nothing: look at the parser first.
  ACT links need no parser: riscv-arch-test keeps one test per instruction
  at `tests/<xlen>/<Ext>/<Ext>-<mnemonic>-NN.S`. When several extensions test
  the same mnemonic (csrrs under Zicsr, Zicntr, Zihpm), the directory of an
  extension that owns the instruction in the catalogue wins, and an
  instruction that exists at one width only (`rdcycleh`, `c.jal`) takes that
  width's test. Vector, Q, H and
  the privileged instructions have no per-instruction test there yet, so they
  show greyed out; that is ACT's coverage, not a sync bug.
- **Toolchain versions are read from source, never typed in.**
  `scripts/sync_toolchain_support.mjs` fetches one file per release of LLVM
  (14+), GCC (12+), binutils (2.38+, from sourceware: there is no maintained
  GitHub mirror), QEMU (7.0+) and Linux (6.6+), and
  `scripts/toolchain-support.mjs` parses it. Those files have moved and
  changed format several times (listed in the parser's header); a release
  with no table found fails the sync rather than reading as "no extensions".
  Clang's and QEMU's experimental tiers are kept apart: one needs
  `-menable-experimental-extensions`, the other an `x-` CPU property.
  Linux starts at 6.6 because earlier kernels listed only multi-letter
  extensions and accepted any single letter, V included, before they could
  run vector code. Bases keep their width (`rv32i`, `rv64e`, `rv128i`):
  every tool lists one `e`, but RV64E came later (LLVM 17, GCC 14 with
  lp64e, binutils 2.42, QEMU 9.0), and RV128I is in no compiler, so
  `addBases` reads each tool's own XLEN restriction. QEMU also gets what it
  provides without naming it: Zvl128b-Zvl1024b from V and `RV_VLEN_MAX`, and
  anything a supported extension requires in the dependency graph
  (`addQemuImplied`); the tooltip names the source ("as part of V"). QEMU's
  experimental switches are stored as QEMU spelled them in each release
  (`x-aia` before `x-smaia`), never rebuilt from today's name.
  Versions compare by position in a tool's release list,
  never as numbers (Linux 6.10 follows 6.9). What the compilers' tables
  record is `-march` acceptance, not code generation: LLVM's
  `docs/RISCVUsage.rst` lists some extensions, and RV32E/RV64E, as
  "Assembly Support" only, and `parseLlvmUsage` marks those
  (`assemblyOnly`, from the newest release). Never describe the Tools row as
  "builds code". The builder's **Accepted by** row is Clang, GCC and
  binutils only: Linux never lists profile-only extensions such as Ssccptr,
  so every profile would read "not yet". A release whose table shrinks by
  more than 10% (and more than 5 entries) fails the sync as a likely format
  change (`suspiciousDrops`); `--allow-drop tool@version` accepts a real
  removal after checking upstream. Non-`-march` ids (S, U, Sv39…) have no
  entry and show no toolchain section. Each release carries its date (the
  annotated tag's, else the tagged commit's; binutils from sourceware's tag
  page), reused from the committed file so a run only looks up new releases. Bundles (B, A, Zk/Zkn/Zks, the Zvk
  shorthands, Zce, Sha: `BUNDLES` in the sync script, checked against the
  graph by the tests) are known to QEMU and Linux once every part is: Linux
  has no `b` entry but detects Zba, Zbb and Zbs (`through`). Compilers and
  binutils read `-march` literally (GCC 14 rejects `_b`), so for them the
  data only records when the parts were all accepted (`parts`). Add a
  bundle there only if its specification defines it purely as its parts. `COMPILER_EXPLORER_UNSUPPORTED` must
  equal what the pinned Compiler Explorer clang takes only as experimental;
  `tests/toolchain-support.test.mjs` checks it against this data.
  The gaps are read the other way round by `npm run toolchain:check`
  (`scripts/check-toolchain-gaps.mjs`): per tool, every ratified extension the
  newest release does not accept, oldest first, with Linux reported as leads
  because the kernel lists only what it uses. A monthly workflow, also run when
  the data changes, keeps one issue current. Ids that are not real gaps go in
  `NOT_GAPS` with a reason, links to upstream work in `TRACKING`; the tests
  fail once either goes stale.
- **The upstream history is collected, then summarised, and only the facts are
  collected.** `scripts/sync_upstream_history.mjs` finds, per extension Linux
  supports, the commit that added it to the kernel's extension table (read
  from a kernel clone with git, `scripts/kernel-git.mjs`, never GitHub's API,
  whose rate limits a weekly run hit), the patch
  series behind it on lore (grouped by `scripts/upstream-history-lib.mjs`), its
  versions, review and release. A commit adding more than three extensions,
  all single letters, is bookkeeping (`BULK`): the 6.6 commit listing 13
  letters dates none of them. A commit adding a family at once (scalar or
  vector crypto, Zve, Zc) is how the family landed and is an ordinary shared
  history (#665). Histories the table cannot give are named by hand in
  `scripts/upstream-curated.mjs` (V, H, the base port with RV64I, RV32I's 4.18
  build series, Sscofpmf, whose series title does not repeat its subject);
  Q is listed only, with a note that Linux has no quad-precision support code
  (`LISTED_NOTES`). For an extension Linux does not support, the sync records
  the series posted for it that has not landed (`pending`, shown as "in
  review"; `seriesFor`, consumer series left out, `SERIES_ALIASES` for series
  titled by name rather than id). A posting that answers someone else's message is a reply, even
  without "Re:" (`dropDisguisedReplies`), or reviewers end up listed as
  authors. `scripts/summarize_upstream_history.mjs` then asks Claude Haiku 5.5
  on Bedrock for one paragraph per series, only when the series' messages
  changed; every sentence must cite numbered messages (`checkCitations`), and a
  summary that fails twice is never published: the series keeps the checked
  summary it had, or none. `aboutInput` also rejects one that talks about the
  messages or about what they lack (#838). What the model was
  shown and answered is kept per series (`TRANSCRIPTS`) and uploaded with the
  run as `summary-transcripts`: check summaries against that (#832). The weekly
  workflow signs in through GitHub OIDC to a role that may only call that model
  through the explorer's inference profile; both ARNs are repository secrets.
  The dialog's Ask AI question is about the extension and its family, never the
  thread (`historyQuestion`).
  QEMU's history (#700) is collected the same way by
  `scripts/sync_qemu_history.mjs`, which passes its own project settings
  (list, subject prefix, release tags) to the same `seriesHistory()`.
  `scripts/qemu-git.mjs` reads `target/riscv/cpu.c`'s history in every form
  QEMU has listed extensions in (`DEFINE_PROP_BOOL`, `MULTI_EXT_CFG_BOOL`,
  `ISA_*EXT_DATA_ENTRY`), counting a name as added only when no earlier
  version of the file named it, so moves, macro changes and reorders add
  nothing. An extension that arrived as an `x-` switch records when it became
  a plain one (`experimental.until`). QEMU's 2018 port is curated
  (`QEMU_CURATED`): the base letters, RV32I/RV64I and the paging modes date
  from it, not from 4.1's commit listing ten letters as switches. QEMU commits carry a `Message-ID:`
  trailer, which names the applied series directly. The data is its own pair
  of files (`src/upstream-history-qemu*.json`); `summarize_upstream_history.mjs
  --qemu` writes its summaries. The interface is one dialog for both
  (`PROJECTS` in `src/UpstreamHistory.jsx`): the panel's Linux and QEMU chips
  open it and carry each project's one-line path in their tooltip (#742; a
  separate line repeated the release and could read as a different date), and
  only an extension with no chips (no `-march` token: S, Sv39) gets per-project
  lines with their own button. `?history=linux|qemu` names the project,
  and a switch in the dialog moves between them. Each project's data is its
  own lazy chunk; only the indexes are in the bundle.
  GCC's history (#708) is collected the same way by
  `scripts/sync_gcc_history.mjs`, which passes its own project settings
  (`https://inbox.sourceware.org` archive, `gcc-patches` list, subject prefix,
  `releases/gcc-N.1.0` tags, `searchSlackMs`) to the same `seriesHistory()`.
  `scripts/gcc-git.mjs` reads `gcc/common/config/riscv/riscv-common.c`,
  `gcc/common/config/riscv/riscv-common.cc` (`riscv_ext_version_table[]`), and
  `gcc/config/riscv/riscv-ext.def` (`DEFINE_RISCV_EXT`) in a single
  `git log -p` pass so the `.c` -> `.cc` rename (`5c69acb3232`), the May 2025
  move into `riscv-ext.def` (`48180266da1`), and dropping
  `riscv_ext_version_table[]` (`897bb6d4347`) add nothing and never date an
  extension. Pre-version-table and split histories are curated
  (`GCC_CURATED`): the 2017 RISC-V port (`RV32I`/`RV64I`/`M`/`A`/`F`/`D`/`C`
  in GCC 7), `RV32E` (GCC 9), `Zicsr`/`Zifencei` (GCC 11), `Zk`/`Zkn`/`Zks`
  (in the Scalar Cryptography series, GCC 12), and `RV64E` (GCC 14). Releases
  resolve to the first `releases/gcc-N.1.0` tag containing the commit
  (sorted numerically). The data lives in its own pair of files
  (`src/upstream-history-gcc*.json`); `summarize_upstream_history.mjs --gcc`
  writes its summaries (citing each series' sourceware/lore archive URL).
  GCC's and LLVM's tables list only the members of Zvdota and Zvbdota, so
  `FAMILIES` in `scripts/upstream-curated.mjs` names them: a family has landed
  once every member has, and is experimental while any member is (#831).
  LLVM's history (#709) is collected by `scripts/sync_llvm_history.mjs` using
  `scripts/llvm-git.mjs` and `scripts/llvm-review.mjs`. `tableCommits()` walks
  `llvm/lib/Target/RISCV/RISCV.td` and `RISCVFeatures.td` in one `git log -p`
  pass covering legacy `SubtargetFeature<"experimental-*">` forms, `RISCVExtension`,
  `FeatureRV32E`, `Zvl*b` loops, reverted promotions (`Zacas` `#83195`/`#99898`/
  `#109651`), and full reverts + recommits (`Zfinx`, `Zfa`); `releaseTableHistory()`
  checks `llvmorg-N.(0|1).0` tags directly (plus `RISCVISAInfo.cpp` for LLVM
  14–18) so release-branch backports (`Zfinx` 14, `Zicond` 18, `Zalasr` 22)
  match shipped releases. Reviews come from Phabricator (`reviews.llvm.org`)
  pre-Sept 2023 and GitHub PRs afterwards (`--weekly` skips committed
  Phabricator data in `sync_llvm_history.mjs` and already-summarized
  Phabricator revisions in `summarize_upstream_history.mjs --llvm --weekly`).
  Direct 2017 commits with no review (`M`,
  `A`, `RV64I`) sit under `listed`, while base ISAs and re-added drafts (`B`,
  `Zvkb`, `Zvl65536b`) are curated in `LLVM_CURATED`. The data lives in
  `src/upstream-history-llvm*.json`; `summarize_upstream_history.mjs --llvm`
  writes its summaries.
- **`dist/` and `node_modules/` are generated** (dist is git-ignored / rebuilt;
  eslint ignores both). Don't hand-edit `dist/`.
- **`gh-pages` branch is machine-published** by CI on every push to `main`.
  Don't commit to it by hand.
- After editing the catalogue, **re-run the graph seeder** or `tests/isa-graph.test.mjs`
  fails (every extension needs a node).
- Never declare a React component inside another component's render body — it
  remounts the whole subtree. `react/no-unstable-nested-components` is an error
  and there's a test for it.
- Three themes must all work: dark (the default), dusk and light
  (`data-theme` on `<html>`; dusk overrides tokens on top of dark). Text
  contrast must clear WCAG AA 4.5:1 and component edges 3:1. Category colours
  are per-theme tokens (`--tile-<hue>-bg/-edge`, `--section-<hue>`,
  `--tile-add`, `--tile-eol`) read by `data-hue` on each tile, never inline
  hex; `tests/theme-contrast.test.mjs` computes every pair from `index.css`.
- Unit tests don't render the UI (except the shallow `render-smoke` test) —
  verify interface changes in a real browser.

## Workflow

- Branch off `main`; branch names are prefixed (`fix/…`, `feat/…`, `docs/…`,
  `chore/…`). PRs merge squashed with the number in the subject.
- **Every commit must be signed off** (`git commit -s`, DCO 1.1). CI enforces it
  (`.github/workflows/dco.yml`). Fix a whole branch with
  `git rebase --signoff origin/main` then force-push with `--force-with-lease`.
- Before a PR: `npm run check` (build, lint, `sync:check` and tests, as CI runs
  them; it must pass — see the PR template checklist).
- **Every key part has a row in `docs/TESTING.md`** naming its files and
  tests, and `tests/coverage-map.test.mjs` fails when a file in `src/` or
  `scripts/` is missing from it. Adding a module means adding a row and a test
  that mentions it. `npm install` installs a pre-push hook (`.githooks/`)
  that runs CI's build, lint, `sync:check` and tests before a push.
- **The ISA manual outranks UDB on what is ratified.** `tests/manual-status.test.mjs`
  fails when a module the manual's preface lists as ratified is not ratified,
  or not at that version, in the catalogue. UDB lagged on Sm 1.13
  (riscv-unified-db#2740). Fix the catalogue entry by hand (the UDB sync only
  fills missing states, so it keeps the fix) and file the UDB issue; do not
  edit the snapshot. The same rule keeps out extensions only UDB defines,
  with no definition in the manual or the profiles: they are listed in
  `UPSTREAM_PHANTOM_EXTENSIONS` (`scripts/check-udb-completeness.mjs`) instead
  of the catalogue (#631). It is empty since UDB removed Ssu32xl, Ssube and
  Sstvecv (riscv-unified-db#2825); the test fails once UDB drops a listed id.
- CI clones riscv-unified-db at the commit `src/isa-dependency-graph.json`
  records, so the UDB checks never skip there. Every UDB-derived file must
  carry that same commit (`tests/pipeline.test.mjs`): never regenerate from a
  local UDB branch, whose commit GitHub does not have.
- CI (`.github/workflows/ci.yml`) runs install → build → test → feeds every
  generated `-march` string to clang. Distro clang (18) skips four `modern`
  profile strings; they're covered by tests instead. A `-march` string no
  compiler accepts fails the build.

## Where to look for more

- `docs/TESTING.md` — every key part, its files and its tests; what runs in
  CI and in the pre-push hook.
- `README.md` — feature tour, data-source authority table, Encoder Validator /
  Encoding Map explanations, regeneration commands.
- `CONTRIBUTING.md` — DCO details, the invariants the tests enforce (and why
  each exists), interface-change checklist.
- `src/isaGraph.js` and `src/marchUtils.js` header comments — the design
  rationale for the dependency model and `-march` assembly.
- `.github/workflows/` — exact CI, DCO, and scheduled sync/drift jobs.
