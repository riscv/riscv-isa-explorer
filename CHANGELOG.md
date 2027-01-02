# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Because the catalogue in `src/riscv_extensions.json` is the product, a release
that changes what the catalogue _contains_ is treated as a minor bump even when
no code changed. An entry that disappears takes any saved selection or `-march`
string referencing it with it, and that is the change most likely to affect
someone silently. Each release below records its catalogue size.

## [Unreleased]

### Fixed

- **The builder switches RV32I back to RV64I after C has added Zcf** (#900).
  With RV32I, F and C, C adds Zcf, which only RV32 supports. C held it, so it
  could not be removed, and adding RV64I was refused. A base swap now drops
  what the new base does not support when something that stays holds it, and
  the notice names it. Anything else, such as a Zilsd picked by hand, still
  blocks the swap.

## [1.22.0] - 2026-12-29

Catalogue: 215 -> 216 entries. `Smidctrl` is added (#840), and `Zvdot4a` is
renamed `Zvdot4a8i` (#846); nothing else is added or removed. Exports and
`-march` strings write the new name, and the YAML export lists different
instructions for some selections: see the entries on RV32 shifts, Zabha,
Svinval, Zk, Zfbfmin and instructions that need two extensions. RV64-only
extensions are now refused on RV32 bases (#917).

### Added

- **Smidctrl is in the catalogue** (#840). The Machine-level interface to a
  hart-local APLIC domain on ACLIC systems, in development at 0.8.0, requires
  Smaia and Smcsrind.
- **The builder's instruction catalogue has pages** (#769). It stopped after
  the first 200 rows, and RVA23 has over 1,000. Previous and Next now reach
  the rest.
- **The header and footer link to Learn RISC-V** (#774).
- **71 CSRs that seven extensions were missing** (#853). The UDB sync skipped
  any extension that already had a CSR list, so H had no `hideleg`, `hie` or
  `hvip`. H, Sdtrig, Smctr, Sscofpmf, Sscsrind, Sstc and Zkr gained entries.
- **Pull requests with unsigned commits are labelled and told how to fix
  them** (#885). `main` only accepts verified commits, and nothing said why
  the merge was blocked. A bot now adds the `unsigned-commits` label and one
  comment, kept up to date, listing each unverified commit, why GitHub did not
  verify it and how to sign it. `CONTRIBUTING.md` documents the requirement.
- **Compressed encodings show their UDB field names** (#861). The 16-bit
  diagram labelled every variable bit `operand`; it now names each field from
  riscv-unified-db, and a field split across the word is labelled with its bit
  range, such as `shamt (12|6-2)` in `C.SLLI`.

### Changed

- **A single `VLEN` dropdown under `Zvl32b` replaces the top vector length
  picker** (#807). The Parameters tab showed both a "Vector length (VLEN):"
  button row at the top and a `VLEN` dropdown under `Zvl32b`. Only the `VLEN`
  control under `Zvl32b` remains; changing, clearing, or resetting it updates
  the `Zvl*b` extensions and `-march` string while keeping any higher floor a
  selected vector extension requires.
- **The UDB export states each parameter's rule and flags a value that breaks
  it** (#859). With F, `MSTATUS_FS_LEGAL_VALUES` must include 3; the export
  left it as a TODO without saying so, and wrote `[0, 1]` with no warning.
- **CSR details say when a register exists** (#895). RV32-only registers such
  as `mcycleh` and the odd `pmpcfg` ones no longer offer an RV64 layout, and
  a "Present when" line gives the condition from riscv-unified-db.
- **The AI history summaries are more careful** (#829, #835, #839). Every cited
  message is checked and listed, dates and authors come from the message
  itself, and a rewrite that fails the checks is not published.
- **Data synced from upstream**: extension metadata and parameters from
  riscv-unified-db (#820, #886), Sail, Spike and ACT links (#898), the ISA
  manual's ratified list (#793, #813), and how each extension got into Linux,
  QEMU, GCC and LLVM (#825, #902).
- **The graph check covers more than plain requirements** (#882, #914). It
  missed drift from riscv-unified-db in conflicts, parameters, one-of settings
  and conditional requirements.
- **Issue assignments with no activity for 30 days are released** (#851), after
  a comment seven days before.
- `npm run test:fast` runs the tests that need no build (#867), and webpack is
  held below 5.114, which builds a blank page (#855).
- Dependency updates: GitHub Actions (#808), webpack-cli (#791) and
  postcss-selector-parser (#860).

### Removed

- **Six mnemonics no ratified extension defines are gone** (#868).
  `CSRRAND` and `CSRRAND64` (Zkr, Zk), `FMV.X.Q` and `FMV.Q.X` (Q), `URET` (U)
  and `HRET` (H) are in neither riscv-opcodes nor UDB, and the ISA manual does
  not define them. Zkr and U now list no instructions.

### Fixed

- **RV64-only extensions are refused on RV32I and RV32E** (#917). Sv39, Sv48,
  Sv57, Svnapot, Svrsw60t59b, Svukte, Smmpm, Smnpm, Ssnpm, Sspm, Supm and
  Ssu64xl could be added to an RV32 base, and Svpbmt too once Sv39 was
  selected, which gave impossible strings such as `rv32i_smmpm`. The
  Parameters tab also reports an `MXLEN` an extension requires when it differs
  from the base's.
- **Search finds an extension by its long name** (#911). Searching
  `Quality-of-Service` found nothing, though Ssqosid and Smqosid carry it in
  the long name the comparison shows.
- **RV32 instruction rows show their description** (#913). `LD.RV32`,
  `ZEXT.H.RV32`, `C.SLLI.RV32` and the other eight had no name, description or
  link to riscv-unified-db. They now show UDB's text, or its RV32 part when it
  covers both widths. Where that text only fits RV64 (`C.LDSP.RV32`,
  `C.SDSP.RV32`), they say so and link to it. `REV8.RV32` drops UDB's
  "(RV64 encoding)" from its name. `C.SLLI.RV32`, `C.SRLI.RV32`, `C.SRAI.RV32`
  and `REV8.RV32` also get the data-independent timing label.
- **A profile name pasted as an `-march` string gets a clear note** (#904).
  `rva23u64` is a valid `-march` value, but the builder answered "Could not
  parse XLEN". It now says the string is a profile name and which profile to
  load, and lists any extra extensions, as in `rva22u64_v`.
- **RV32 selections use the RV32 encodings of C.SLLI, C.SRLI and C.SRAI**
  (#894). On an RV32 base with C, Zca or Zce, the builder and YAML export
  showed the RV64 forms with bit 12 left variable (`0xe003` and `0xec03`). The
  catalogue now carries `C.SLLI.RV32`, `C.SRLI.RV32` and `C.SRAI.RV32` with
  bit 12 fixed at zero (`0xf003` and `0xfc03`).
- **Zcd, Zcf, Zcb and Zicfiss compressed instructions show their standard
  equivalent** (#775). `C.FLD`, `C.FLW`, `C.LBU`, `C.SSPUSH` and eleven more
  had no Compressed Mapping, and `FLD`, `LBU` and the others listed no
  compressed forms. Each expansion is the one riscv-unified-db states.
- **Sm is highlighted under Volume II** (#789). Sm (Machine ISA) was dimmed
  under the Vol II filter, so searching `mret` found nothing and `mie` opened
  Smrnmi; it is now classified with S, U, H and N.
- **Extensions compare side by side again** (#815). The longest description set
  the width of every column, so only the first of three extensions was visible
  at 1440 pixels wide. Three now fit from 1024 pixels up.
- **AMOCAS.B and AMOCAS.H are listed under Zabha as well as Zacas** (#816).
  They exist only when both are implemented, which each page now says. The
  builder and its YAML export list them only when both are selected; Zacas
  alone used to include them.
- **The details panel agrees with the tiles on profile membership** (#837). With
  RVA23 highlighted it said "Not required" for Zca and Zvl128b, which RVA23
  implies. The panel and the expanded view now say Mandatory, Implied (and by
  what) or Optional.
- **The UDB import accepts `[name, version]` extension entries** (#799).
  Two-item `implemented_extensions` lists such as `[M, "2.0"]` were ignored
  silently, causing configurations that use them (including six in
  `riscv-unified-db`'s `cfgs/`) to fail to import. They now import alongside
  strings and `{ name, version }` objects; a list of any other length is
  skipped with a warning.
- **Zvdot4a is renamed Zvdot4a8i and lists its seven instructions** (#846).
  Zvdot4a8i is the id its specification and UDB use. This is a rename, not a
  removal, so the number of entries does not change. Under the old id the UDB
  sync never matched it, so it had no state, version or instructions; it now
  has UDB's (development, 0.1.0), requires Zve32x, and lists VDOT4A.VV/.VX,
  VDOT4AU.VV/.VX, VDOT4ASU.VV/.VX and VDOT4AUS.VX. Exports and `-march`
  strings now write `zvdot4a8i`. `?ext=Zvdot4a` links, shared configurations
  and saved Builder state that name Zvdot4a open it as Zvdot4a8i.
- **The `-march` decoder notes are readable in light theme** (#852). Their
  headings and chips kept the dark theme's pale green, yellow and orange on a
  white background. They now use each theme's own colours.
- **The builder lists the instructions of a sub-extension selected on its own**
  (#856). Adding Zmmul, Zaamo, Zca, Zve64d, Zkn or another subset to a base
  added no instructions, or only some, to the instruction list and the YAML
  export, because they are tagged for the parent extension. An instruction that
  several selected extensions list appears once and names each of them.
- **The builder's Accepted by row no longer shows "null+"** (#778). It read
  the toolchain requirements back from the `-march` string, which failed on
  some selections. It now takes the tokens the builder emits.
- **A locked profile keeps its base ISA** (#863). With RVA23 locked, adding
  RV32I replaced RV64I and the header still said RVA23. The swap is now refused
  until the profile is released, and re-locking leaves the profile released when
  its base cannot be restored.
- **HINVAL.VVMA and HINVAL.GVMA are listed under Svinval as well as H** (#888).
  They exist only when both are implemented, which each page now says. The
  builder and its YAML export list them only when both are selected; H alone
  used to include them.
- **HTVAL, VSTVAL and VSTVEC show the right privilege mode** (#889). HTVAL
  said M instead of S, and the other two said S instead of VS. The UDB sync now
  corrects the mode of a CSR the catalogue already has. VSTVEC is also named
  Virtual Supervisor Trap Vector.
- **Zfbfmin lists FLH, FSH, FMV.H.X and FMV.X.H** (#909). It had only its two
  conversions, so its page and the builder showed no way to load, store or move
  a BF16 value. Zfhmin still lists the four as well.
- **The static page of a renamed extension redirects to its new page** (#890).
  `ext/zvdot4a/` returned 404 once Zvdot4a became Zvdot4a8i. It now leads to
  `ext/zvdot4a8i/`, and any later rename gets the same redirect.
- **Comparison links naming Zvdot4a open Zvdot4a8i** (#893). The rename in #846
  kept details and builder links working, but `?cmp=e:Zvdot4a,Zvbb` dropped the
  extension as "Not in the catalog".
- **The builder requires both extensions for `C.NTL.*`, `C.SSPUSH`/`C.SSPOPCHK`,
  and `FCVT.H.Q`/`FCVT.Q.H`** (#905). Selecting Zihintntl, Zicfiss, or Zfhmin
  without Zca, Zcmop, or Q respectively listed instructions that need both
  extensions (matching `defined_by` in riscv-unified-db). The builder and its
  YAML export now omit them unless both are selected, and the Zihintntl,
  Zicfiss, and Zfhmin pages name both required extensions.
- **Zk no longer lists the SM3 and SM4 instructions** (#910). Zks was one of its
  members, so SM3P0, SM3P1, SM4ED and SM4KS appeared on its page, in the
  builder and in the YAML export. Zk is Zkn, Zkr and Zkt, so it lists 45
  instructions, down from 51 with the two mnemonics removed above; the four
  stay under Zks.
- **Compressed instructions are drawn as 16 bits** (#762). `C.ADDI` and the
  others were drawn as 32-bit words and overflowed the comparison columns.
- **`C.FLW`, `C.FLWSP`, `C.FSW` and `C.FSWSP` say RV32 only** (#811).
- **Sha's Read Online link opens the RVA23 profile, which defines it** (#812).
  It opened the Vector Crypto chapter, where "SHA-2" matched the name.
- **The builder's start page explains a pasted `-march` string** (#842). An
  error or an extension not in the catalogue got no message there; it now
  shows the same notes as the Decode tab.
- **Undoing a UDB import restores the locked profile** (#847). Undo brought
  back the extensions and values but left the profile as Custom Base.
- **An unrelated QEMU patch is no longer shown as Sm support in review**
  (#827).
- **Zvkgs's dependency on Zvkg cites clang and the open proposal** (#780). It
  cited the ISA manual, which does not define Zvkgs yet.

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @AdityasagarR123: the 16-bit encoding diagrams and their field names, the UDB export's parameter rules, the Accepted by row and the graph check; reported the comparison layout and four of those issues
- @ARYAN10227: search by long name and renamed extensions in comparison links, and reported both
- @Goyamjain06: the Zvdot4a8i rename and its page redirect, and the RV32 row descriptions; reported the first two
- @hharshhsaini: Smidctrl, and reported it
- @jordancarlin: reported the duplicate VLEN control
- @LakshyaBagani: the start page notes, the Zcf width and Sha's link; reported those and the UDB `[name, version]` entries
- @Madhavraj03: the Zfbfmin, Zk, Svinval and sub-extension instruction lists, and CSR privilege modes; reported those and the Zabha AMOCAS lists
- @NeoSamyak: profile membership in the details, the locked profile's base and Sm under Volume II, and reported all three
- @philip-lloyd: the RV32 compressed shifts, and reported them
- @rpsene: Zabha's AMOCAS, the comparison layout, light theme notes, the AI history summaries, UDB's Python validator, unsigned-commit labels, release
- @shubhamrai9122-creator: the undefined mnemonics and the Zvkgs citation, and reported both
- @Siraryansingh: UDB `[name, version]` entries and instructions that need two extensions, and reported the second
- @Spy1198: the profile name note, and reported it
- @sridhar-git05: conditional drift in the graph check and the UDB sync's failure count, and reported both
- @tuhinbuilds: RV64-only extensions on RV32, catalogue pages, the single VLEN control, undo after an import, the missing CSRs and register availability; reported all but the VLEN control
- @vikash2006-dot: the standard equivalents of compressed instructions, and reported them

## [1.21.0] - 2026-12-11

Catalogue: 215 entries, unchanged; nothing is added or removed. Zibi is now
ratified at 1.0.0 (was frozen, 0.7.0), so an export that names Zibi carries
the new version; `-march` strings carry no versions and do not change. Zvabd
moves to 0.9.0 and Zvfofp8min to `development` (#735). The builder's YAML export lists only the instructions
the selected base's width has (#720).

### Added

- **How each extension got into GCC is collected, as for Linux and QEMU**
  (#716). For the 152 extensions GCC has released from GCC 7 onward, the data
  records the commit that added each one to
  `gcc/common/config/riscv/riscv-common.c{,c}` or
  `gcc/config/riscv/riscv-ext.def`, the patch series behind it on
  `gcc-patches` (`inbox.sourceware.org`), its versions, review, and first
  `releases/gcc-N.1.0` release. Extensions merged on trunk for GCC 17 or under
  review appear under `pending`. The weekly `sync-upstream-history` workflow
  refreshes and summarizes them alongside Linux and QEMU. The data is
  collected only; the interface follows.
- **How each extension got into LLVM/Clang is collected too** (#740). For 169
  extensions, the data records the commit adding each one to `RISCV.td` or
  `RISCVFeatures.td`, including the pre-2021 `experimental-*` names, when it
  stopped needing `-menable-experimental-extensions` (reverted promotions
  such as Zacas's are skipped), backports onto release branches, and the
  review on Phabricator (`reviews.llvm.org`, before September 2023) or on
  GitHub after it. Phabricator is read once and committed; the weekly
  workflow refreshes the GitHub pull requests. The data is collected only;
  the interface follows.
- **QEMU's history starts at its RISC-V port** (#711). A, C, D, F, M, S, U,
  RV32I, RV64I and the Sv32, Sv39, Sv48 and Sv57 paging modes now open the
  history of Michael Clark's port series (v1 to v8 on qemu-devel, 142 review
  replies from 27 people, QEMU 2.12 in 2018). Before, the letters were listed
  only, dated to QEMU 4.1's commit making them switches, and the bases and
  paging modes had no QEMU history at all.

### Changed

- **The toolchain section says when once** (#743). The Linux and QEMU lines
  under the chips repeated each release and could read as a different date:
  B showed `QEMU 7.0+` beside "experimental (x-) until QEMU 9.1", which is
  QEMU's own `b` switch. Each line is now in its chip's tooltip, after the
  standing, and the chip still opens the history.
- **The upstream history's cards lead with the release a reader can rely on**
  (#707). For QEMU, the first card is the release where the extension became an
  ordinary switch, with the option to type (`-cpu rv64,b=on`); one that arrived
  as an `x-` switch gets a card for that period and its option; one QEMU always
  enables says it has no switch. "First patch to" now ends at the release that
  counts: B took 7 months to its plain switch in 9.1, where the card read 3, to
  the experimental 9.0. Versions and review share a card, for Linux too. QEMU's
  switch names come from `target/riscv/cpu.c`, including its old ones (`x-aia`
  for Smaia, `debug` for Sdtrig).
- **The weekly UDB sync keeps each extension's version and state current**
  (#735). It filled these only when they were missing, so a later version
  bump or ratification never arrived: Zibi stayed at 0.7.0 after UDB ratified
  1.0.0. The ISA manual still outranks UDB on what is ratified.
- **Data synced from upstream**: extension metadata and CSRs from
  riscv-unified-db (#731), the ISA manual's ratified list (#732), and how each
  extension got into Linux and QEMU (#712, #733).
- **Search matching is a pure module with a test per rule** (#717). No change
  to what a search finds.
- **Contributing rules for pull requests** (#763, #765). A pull request needs
  an assigned issue and a test that fails without the change, and says if an
  AI tool helped. The builder's notice is recorded as permanent.
- Dependency updates: GitHub Actions (#729) and the webpack toolchain (#730).

### Fixed

- **The builder's locks follow conditional, choice and co-requisite rules**
  (#744). In Locked RVA23, Zcd (required by C when D is present) could be
  removed; Smcdeleg and Ssccfg locked each other so neither could go; and
  removing the only choice that satisfied Zvl128b (Zve32x) left it
  unsatisfied. Each now behaves as the dependency graph says.
- **The builder's instruction catalogue matches the base's width** (#720).
  An RV32 base listed RV64-only instructions (C.ADDIW, C.LD, LD) and an RV64
  base listed RV32-only ones (C.JAL, ZEXT.H.RV32), which also inflated the
  instruction counts and the YAML export.
- **An RV32 width row shows its syntax** (#738). `LD.RV32`, `SD.RV32`, the
  Zclsd `C.*.RV32` rows, `ZEXT.H.RV32` and `REV8.RV32` said no assembly syntax
  was recorded; they now use their base mnemonic's syntax, example and
  Compiler Explorer link, still marked RV32 only.
- **Selecting Zvkgs brings in Zvkg** (#728). The ISA manual says Zvkgs
  depends on Zvkg; selecting Zvkgs alone gave `rv64i_zvkgs` with no vector
  base.
- **An imported `-march` must start with its base** (#723). `rv64mafdc`,
  `rv64h` and `rv32_zba` loaded extensions with no base ISA and no warning;
  they are now refused, as compilers refuse them.
- **The UDB import keeps an integer below the safe range exact** (#755).
  `-9007199254740993` was rounded to `-9007199254740992`; it is now kept, as
  one above the range already was.
- **The UDB import accepts Sm spelled `sm`** (#757). It reported Sm missing.
- **A compare link with a prefix such as `constructor` is refused** (#752).
  `?cmp=constructor:...` opened comparison mode with nothing in it; it is now
  dropped like any unknown prefix.
- **A `?history=` link naming no project no longer blanks the page** (#748).
  `?history=constructor`, `toString` or `__proto__` passed a plain lookup of
  the project table and crashed the first render; such a value is now dropped,
  as `?history=gcc` already was.
- **The search hit list starts on the instruction that opens** (#750).
  Searching `c.addi` opened C.ADDI but counted C.ADDIW as hit 1 of 5.
- **Searching an exact CSR name or extension id opens only that** (#739).
  Searching `mstatus` also selected WFI and `Zba` selected ADD.UW; an exact
  CSR or id now opens the register or extension alone, as clicking it does.
- **The Standard Equivalent and Compressed Equivalents buttons work after a
  search** (#715). Searching `c.addi` and clicking ADDI stayed on C.ADDI;
  following an equivalent now clears the search, as a tile click does.
- **The Parameters tab takes true and false in Sdtrig's trigger lists** (#719).
  Typing `true, false` in one of the four `SDTRIG_*_SUPPORTED_TRIGGERS` fields
  stored the words as text, so the value was always invalid, the UDB export
  wrote `["true", "false"]`, and `SDTRIG_ITRIGGER_SUPPORTED_INTERRUPTS` never
  came into scope.
- **The Encoding Validator and Sandbox fields are named by their labels**
  (#759). Their headings were `<div>`s or `<label>`s tied to nothing, so a
  screen reader read the placeholder (`-----------------000-----1100111`,
  `0x67`), or nothing for the Sandbox's Opcode Space select; each label now
  names its field, and clicking it focuses the field.
- **The builder's Configuration view is its tab's panel** (#726). Both tabs
  pointed `aria-controls` at an element that existed only on the Parameters
  tab.
- **The clang 21 job treats Zibi as a known gap** (#737). UDB ratified Zibi
  1.0.0, and clang 21 does not accept it yet.
- **The UDB validation test runs from a path with a space, or on Windows**
  (#724). It built its paths from a URL-encoded string and crashed at load.

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @AdityasagarR123: the GCC and LLVM upstream history; reported the search hit list
- @LakshyaBagani: the compare link, UDB integer, UDB `sm` and search hit list fixes, and reported the first three
- @Mani7527: the equivalent-instruction and Sdtrig boolean fixes
- @NeoSamyak: the exact CSR and id search, the search module, and reported both
- @rpsene: QEMU's port history, the history cards and toolchain chips, the UDB version sync, contributing rules, release
- @shubhamrai9122-creator: the Zvkgs dependency and the `-march` base check, and reported the second
- @tuhinbuilds: the builder's locks and XLEN filter, and reported both
- @vikash2006-dot: the `?history=` fix, the RV32 width rows, the Configuration tab panel, the label fix, the test paths, and reported the `?history=` and tab panel issues

## [1.20.0] - 2026-12-02

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string or exported file changes.

### Added

- **How each extension got into QEMU is collected, as for Linux** (#700, #701). For
  the 137 extensions QEMU names, the data records the commit that made each one
  selectable, the patch series behind it on qemu-riscv, its versions, review
  and release, and, for one that arrived as an experimental `x-` switch, when
  it became a plain one (43 did: V, H and Zba/Zbb/Zbc/Zbs in 7.0, the vector
  crypto set in 8.2, Zvfh in 9.0, B in 9.1).
  Seven extensions QEMU has not merged show their series in review. The weekly
  upstream-history workflow refreshes it and writes its summaries; the first
  run wrote 93 of them (#703).
- **The upstream history shows QEMU beside Linux** (#700, #702). The details panel's
  QEMU chip, and a QEMU line under the toolchain rows, open the same history
  dialog on QEMU, and a Linux | QEMU switch moves between the two. An extension
  that arrived as an `x-` switch shows when it became a plain one, on the
  chart and in the timeline. `?history=qemu` links to it.

### Fixed

- **A patch subject with an apostrophe or ampersand is read from lore** (#701).
  Lore marks such a title as HTML, and the history sync read it as empty, so
  QEMU's B series ("Add support for 'B' extension") was not found.

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @rpsene: the QEMU upstream history, release

## [1.19.1] - 2026-12-01

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string changes. One exported field does: `isa_string` no longer names
RERI or HTI (#689).

### Changed

- **Data synced from upstream**: the ISA manual's ratified list, which now
  includes Ssctr (#683), and how each extension got into Linux (#684).

### Fixed

- **Search finds, highlights and opens sandbox extensions** (#678, #681). A
  match was found but nothing opened, because the panel looked only at the
  catalogue.
- **Supervisor and hypervisor CSRs are drawn at their real width under
  RV32** (#679, #682). sepc, stvec, stval, sscratch, sip, senvcfg, vsepc and
  vstvec were stored as 64 bits; the UDB sync now writes MXLEN where UDB gives
  an XLEN width.
- **An `-march` string whose first multi-letter name joins the single letters
  reads correctly** (#677). RV32IMACZicsr_Zifencei, the manual's own example, and
  the ISA line of the riscv-config export, such as RV64IMACSUSvnapot, no longer
  load the wrong extensions.
- **The tests no longer write into the repository being pushed** (#687). Run
  from the pre-push hook, the upstream-history tests' git commands followed the
  hook's `GIT_DIR` instead of their temporary repository, and left a test
  identity, unsigned commits and two tags in the clone. The hook now clears
  git's per-repository variables, and the tests ignore them.
- **The exported `isa_string` no longer names RERI or HTI** (#686). They are
  platform specifications, not ISA extensions; `march` and the riscv-config
  ISA line already left them out, but `isa_string` wrote `RV64IReri`, which
  the builder read back as RV64E. They stay under `extensions:`.
- **A rejected `-march` import leaves the builder as it was** (#690). Importing
  rv64i_zcf with RV64I selected reported the conflict but still cleared the
  selection and its profile; the import is now checked before anything is
  replaced, and "loaded to builder" shows only when it loaded.
- **Importing a UDB config no longer warns about a version that differs only by
  trailing zeros** (#692). 2.0 and 2.0.0 are the same version, as in UDB.
- **A parameter value that is not a list, where UDB has one, no longer blanks the
  page** (#693). SXLEN: 64, from a UDB config or a share link, loads and is shown
  as invalid.
- **A share link keeps a text value that looks like a number** (#694).
  VECTOR_LS_INDEX_MAX_EEW "64" arrived as the number 64, which is invalid.

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @Mani7527: `-march` strings with a joined multi-letter name, UDB import versions,
  parameter values that are not lists, text values in share links
- @NeoSamyak: sandbox extensions in search
- @rpsene: RERI and HTI in `isa_string`, the tests' git environment, release
- @tuhinbuilds: CSR widths under RV32, rejected `-march` imports

## [1.19.0] - 2026-11-28

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string or exported file changes.

### Added

- **The upstream history covers every extension Linux supports** (#665, #666).
  Commits that added a family at once (scalar and vector crypto, Zve, Zc,
  Zicntr/Zicsr/Zifencei/Zihpm) now give those extensions the history of the
  series that landed them, instead of "listed only". Sscofpmf, RV32I and RV64I
  are mapped by hand; Q says plainly that Linux has no quad-precision support.
- **"In review"** for extensions Linux does not support yet: the patch series
  posted for one that has not landed, with its versions, people, review and a
  summary (#666).

### Changed

- **Extension state and version come from riscv-unified-db only** (#670). The
  contributing guide, AGENTS.md and the pull request template now say so: a
  wrong or missing state, version or ratification date is fixed in UDB, and the
  weekly sync brings it in (#671).
- **Ssu32xl, Ssube and Sstvecv are no longer watched as UDB-only extensions**
  (#673): riscv-unified-db removed all three, so the list that kept them out of
  the catalogue is empty and the weekly UDB sync passes again. The data is
  synced from riscv-unified-db af3eaf91 (#674).

### Fixed

- **Intrinsic examples under the vector subsets compile.** An instruction listed
  under Zve32x, Zve64x, Zve32f, Zve64f, Zvfh or Zvfhmin now gets a `-march` that
  enables the vector types its intrinsic uses: Zve32f for float32 elements,
  Zve64x or Zve64d for 64-bit ones, and Zve64x for a fractional LMUL that an
  ELEN of 32 cannot hold. Before, 463 of the 2555 examples under those subsets
  failed to compile, and their Compiler Explorer links opened on an error
  (#669).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @Mani7527: intrinsic examples that compile under the Zve subsets
- @rpsene: Linux coverage for every extension and "in review", the UDB sync, release

## [1.18.1] - 2026-11-27

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string or exported file changes.

### Changed

- **The upstream history sync reads the kernel from a git clone** instead of
  GitHub's API. Commits, diffs, trailers and release tags come from a blobless
  clone the weekly workflow makes, so the sync no longer meets GitHub's rate
  limits, which the first weekly run hit (#657, #658, #659, #660). The
  collected data is unchanged.

### Fixed

- **A long lane name no longer runs into its bar** in the upstream history's
  Progression chart: the name column fits the longest name, and a name too
  long even for that is shortened ("Za64rs, Ziccamoa +1") (#661, #662).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @rpsene: upstream history sync from a git clone, lane names, release

## [1.18.0] - 2026-11-27

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string or exported file changes.

### Added

- **Upstream history.** The details panel's Linux chip opens how the
  extension got into Linux: the patch series that landed and its versions,
  earlier attempts, who wrote, reviewed and applied it, the release, and a
  Progression chart of the whole path. An AI summary of the review discussion
  cites the messages it rests on. Bundles show their parts, and extensions that
  landed together share one history, with Previous and Next between them. Ask
  AI asks about the extension shown. `?history=linux` links to it, and a weekly
  workflow keeps it current (#649, #653).

### Fixed

- **Examples under Zfinx, Zdinx, Zhinx and Zhinxmin use integer registers**,
  which those extensions keep floating-point values in; Zdinx operands start on
  even registers, as RV32's register pairs need. All 84 used FP registers that
  an assembler for those extensions rejects (#646, #651).
- **Search opens the extension a word names.** Registers match by name only,
  and extension names are checked before the deep search, so `vector` opens V
  and `counter` opens Zicntr rather than an H register whose description
  mentions the word (#650, #652).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @Mani7527: integer registers in the Zfinx family's examples (#651)
- @NeoSamyak: search opening the extension a word names (#652); reported #650
- @rpsene: upstream history, release

## [1.17.2] - 2026-11-27

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string or exported file changes. The per-instruction `-march` changes
for the 26 instructions listed under Zfinx (see Fixed).

### Fixed

- **Instructions shown under Zfinx get an `-march` clang accepts.** UDB
  defines `fmadd.s` and the other single-precision instructions by F alone,
  so under Zfinx, which forbids F, they got `rv64if_zfinx_zicsr -mabi=lp64f`.
  They now get `rv64i_zfinx_zicsr -mabi=lp64`, in the compile tooltip and the
  Compiler Explorer link. An extension from UDB's definition that would
  conflict with the one shown is left out (#639).

### Changed

- **The release steps start by checking open work.** Before branching, list
  the open pull requests, the open issues and any fork runs awaiting
  approval, and decide whether each goes in this release (#644, #645).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @Mani7527: Zfinx `-march` fix (#639); found #646
- @rpsene: release check, release

## [1.17.1] - 2026-11-27

Catalogue: 215 entries, unchanged; nothing is added or removed. No profile
`-march` string or exported file changes.

### Fixed

- **Highlighting a profile closes the extension selected before it.** The
  tile stayed selected, its details panel stayed open over the profile's
  highlight, and `?ext=` stayed in the address bar, so it read as part of
  the profile. Choosing Vol I or Vol II does the same (#640, #641).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @rpsene: reported #640, fix, release

## [1.17.0] - 2026-11-25

Catalogue: 218 -> 215 entries. Removed: **Ssu32xl**, **Ssube** and
**Sstvecv**, which no specification defines (see Removed). Nothing is added
or renamed. No profile `-march` string changes. The toolbar's export now
includes the Parameters tab's values and offers the UDB and riscv-config
files (see Changed).

### Added

- **Direct links to an instruction.** `?insn=C.JAL` opens that
  instruction's details, under the first extension that lists it. Adding
  `?ext=` picks the extension. The instruction card gains a Share button,
  and the address bar follows the instruction you open (#633, #634).
- **A report of the ratified extensions the toolchains don't accept yet.**
  `npm run toolchain:check` lists them per tool from the committed data,
  oldest first, with a link to the upstream work for each gap. A monthly
  workflow keeps one issue up to date (#622, #623, #625, #626).
- **Dusk, a third theme** between dark and light. The theme button cycles
  Dark, Dusk and Light (#613, #614).
- **Every link is checked.** Each test run follows every `?ext=` and
  `?insn=` link the explorer can produce. A weekly workflow checks every
  outbound link (docs, UDB, Sail, Spike, ACT, intrinsics) and keeps one
  issue listing any that are broken (#635, #636).
- **`npm run check`** runs build, lint, `sync:check` and the tests in the
  order CI uses, and `.nvmrc` sets the Node version for every workflow
  (#621, #629).

### Changed

- **One export menu for the toolbar and the builder panel.** It offers the
  Standard .yaml, the UDB config and the riscv-config ISA spec, and says
  what each file contains. The toolbar's file used to drop the Parameters
  tab's values. On narrow screens the menu opens as a sheet instead of
  being clipped (#611, #612).
- **Data synced** from riscv-unified-db (commit `5d1ded1`) and from the ISA
  manual's ratified list (#619, #620). Dependencies updated (#615, #616).

### Removed

- **Ssu32xl, Ssube and Sstvecv.** They come only from UDB; neither the ISA
  manual nor riscv-profiles defines them. A saved selection or share link
  that named one loses it. `npm run udb:check` lists them separately, and
  the tests fail once UDB drops one (#631, #632).

### Fixed

- **Contrast in all three themes.** Tile edges, section titles, the tile's
  + button and the EOL badge read per-theme tokens and clear WCAG AA
  (#613, #614).
- **Narrow extension tiles** keep the name whole, and the instruction count
  no longer overlaps the status line (#617, #618).
- **QEMU 11.1 is credited with Svbare.** The toolchain parser now reads
  QEMU's boolean properties (#627, #628).
- **Tests without a build** report one clear failure per render test file,
  and Node's module-type warnings are gone (#621, #630).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @NeoSamyak: `npm run check`, `.nvmrc`, and clearer test output (#629,
  #630); reported #621
- @rpsene: instruction links, link checks, toolchain gap report, Dusk
  theme, export menu, release

## [1.16.0] - 2026-11-22

Catalogue: 218 entries, unchanged; nothing is added or removed. The profile
`-march` strings of RVA20, RVA22, RVA23, RVA23.1, RVB23 and RVB23.1 gain
`zcd`, because C with D now requires Zcd (see Changed). The UDB config export
changes shape and now passes `udb validate cfg` once its TODOs are filled.

### Added

- **A Parameters tab in the ISA Configuration Builder.** It lists every
  riscv-unified-db parameter in scope for the configuration, only once its
  gate is met. Each value is checked against its schema and against UDB's
  rules, using the same model `udb validate cfg` applies, and a broken rule is
  shown with UDB's reason. Values travel with share links (#596, #597, #600,
  #601, #606, #607).
- **Import a UDB config.** Load a riscv-unified-db configuration into the
  builder, with a report of what was read, what was left out and what is
  invalid (#604, #605).
- **An activity log for the Parameters tab.** Rows with a value are tinted,
  and the log records every change and the errors it causes or clears. Undo
  and redo cover the last 30 moves, and reset clears every value as one
  undoable move. The log exports as text. **Back up** saves the
  configuration, its values and the log as one JSON file; **Restore**
  validates it before loading. Selecting a parameter gives the Ask AI chip
  its question (#608, #609).
- **Profile gap check.** The builder shows what a configuration lacks for a
  chosen profile (#583, #584).
- **A notice when the builder opens**, asking users to verify dependencies
  and extension order against the specifications (#581, #582).
- **A UDB Export Check workflow.** CI runs `udb validate cfg` in a container
  on exported configurations, and on demand with parameters (#589, #593).

### Changed

- **UDB's conditional requirements are applied.** C requires Zcd when D is
  present, and Zcf when F is present below 64 bits. Zicfiss with U requires
  S, Supm requires Ssnpm or Smnpm depending on S, and Sspmp with Sm requires
  Smpmpdeleg. Each of the six profiles above gains `zcd`, and a selection of
  Supm alone now resolves to Smnpm (#587, #590).
- **The seeder reads requirements UDB writes as IDL, and grouped parameter
  constraints.** Shgatpa and Shcounterenw now require H, and Sscounterenw
  requires S and Zihpm (#591, #592).
- **The UDB config export** adds `Sm` and writes every parameter whose
  definition the configuration satisfies. Parameters gated on another
  parameter's value go in a commented CONDITIONAL block (#588, #592).
- **The YAML and riscv-config exports** carry the Parameters tab's values
  (`physical_addr_sz` in riscv-config) (#602, #603).
- **The builder toolbar** labels and places its Open panel and Start from
  profile buttons where they can be found (#585, #586).
- **README** documents the checked UDB export and how to validate a config
  (#594, #595).
- **Every release credits its contributors** (#577, #578).

### Fixed

- **Svade and Svadu pick a satp mode that matches the base XLEN.** An RV64
  export no longer pairs xlen 64 with an Sv32 mode (#563, #568, #569).
- **The pocket guide embeds IBM Plex**, so every PDF prints the same (#579,
  #580).
- **The extension tile's instruction count** no longer collides with the
  Compare and + buttons (#598, #599).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @NeoSamyak: satp mode matching the base XLEN (#569); reported #563 and #568
- @rpsene: Parameters tab, UDB import and export checks, conditional
  requirements, activity log, release

## [1.15.0] - 2026-11-20

Catalogue: 218 entries, up from 217; Smqosid is added and nothing is removed.
The data is synced from riscv-unified-db 88cf3bf. No profile's `-march` string
changes. The requirements of six supervisor-level extensions change, as listed
under Changed.

### Added

- **A printable PDF pocket guide.** Every deploy publishes an A6 guide in
  `/pocket-guide/`, with one page per ratified extension (encodings, toolchain
  support and `-march` token), profile pages, a list of drafts and an index.
  There is a full edition and one per profile. It is linked from the footer and
  from the profile Download menu (#573, #574).
- **Smqosid** (Machine-Mode QoS Identifiers, 0.9.0, development), with the
  `mrmcfg` CSR and its three parameters (#560, #564, #565).
- **A feature-request issue template** (#514, #562).

### Changed

- **Synced from riscv-unified-db 88cf3bf** (#565). 38 instructions gain names
  and descriptions: the half-precision floating-point instructions, the vector
  add-with-carry and subtract-with-borrow instructions, and `lr.w`/`lr.d`.
  `QRID_WIDTH` is a new parameter, and `MSTATEEN1/2/3_SE0_TYPE` are renamed
  `SE1`, `SE2` and `SE3`.
- **Smcsrind and Sscsrind no longer require each other.** Following
  riscv-unified-db#2802, Smcsrind is a superset of Sscsrind. Ssccfg, Smcdeleg
  and Ssctr accept either one, and default to Sscsrind (#565, #566, #567).
  Smcsrind now requires Sm instead of S.
- **Synced the ISA manual's ratified list** (#561).
- **Every GitHub Action is pinned to a commit**, and a test fails on any
  unpinned one (#556, #558).

### Fixed

- **Esc closes the details panel at desktop widths**, unless you are typing,
  a menu or dialog is open, or Ask AI is open. In compact mode the panel's card
  now fits the bottom sheet (#210, #547).
- **Smsdia** links to its current specification page and is described as
  Supervisor Domain Interrupt Assignment, not as a debug feature (#570, #571).
- **The test suite passes on Windows** (#537, #557).

### Removed

- **The stale `mcp/explorer/` copies** of `src/` files, left over from the
  closed MCP server draft (#555, #572).

### Contributors

Thanks to everyone who wrote code or reported an issue for this release:

- @AdityasagarR123: feature-request template (#562); reported #555
- @ARYANPATEL-BIT: Esc closes the details panel (#547)
- @jjscheel: reported #210
- @LUPASOS: Windows test fixes (#557)
- @NeoSamyak: GitHub Actions pinned to commits (#558); reported #556
- @rpsene: pocket guide, Smqosid, Smsdia and indirect-CSR fixes, release

## [1.14.0] - 2026-11-09

Catalogue: 217 entries, unchanged from 1.13.0; none added or removed. Eight
instructions join Zihintntl and Zicfiss. The data is synced from
riscv-unified-db fbffb11. No profile's `-march` string changes, and no existing
extension's requirements change. The UDB export changes for the entries that
gained a version or a state, as listed under Changed.

### Added

- **Eight instructions from riscv-unified-db.** `C.NTL.P1`, `C.NTL.PALL`,
  `C.NTL.S1` and `C.NTL.ALL` under Zihintntl; `SSPUSH`, `SSPOPCHK`, `C.SSPUSH`
  and `C.SSPOPCHK` under Zicfiss. They use UDB's names and encodings. The
  register field of `SSPUSH` and `SSPOPCHK` stays open, because the catalogue
  cannot express UDB's restriction to x1 and x5 (#544).
- **Long instruction lists collapse.** The details panel shows 30 instruction
  chips with Show all and Show less; a search lifts the cap (#548).
- **A Compare button in the details panel** pins the extension for comparison
  without going back to its tile (#549).

### Changed

- **Status and versions filled in.** N is marked withdrawn, at version 1.1
  (#533). RV32E and RV64E gain version 2.0.0 (#526). Sdtrigepm and Sdtrigpend
  (#528), Smclic, Smclicconfig, Smclicshv and Ssclic (#527), and Zvknf, Svatag,
  Smvatag, Ssdtso, Zjid, Smsdia and Smtdeleg (#531) are marked development;
  Smcfiss is marked draft (#531). Smcfiss 0.7.0, Svatag and Smvatag 0.51.0,
  Ssdtso 1.0.0 and Smtdeleg 0.7.7 gain versions (#531).
- **The UDB export follows those fields.** An entry that gained a version is
  now listed with it, instead of a comment asking for one. A non-ratified entry
  that gained a state now carries a comment saying its version may still change.
- **More extensions link to their specification** instead of the
  riscv-isa-manual front page (#527, #528, #529, #532, #536).
- **Synced from riscv-unified-db fbffb11** (#550). Thirteen vector instruction
  descriptions are reworded, `mseccfg` lists its Smepmp fields, and two Sdtrig
  parameters now exist only when `MCONTEXT_IMPLEMENTED` or
  `SCONTEXT_IMPLEMENTED` is set. Also synced: the ISA manual's ratified list
  (#512, #552) and the Sail, Spike and ACT links (#551).
- **UDB encodings are read by one shared reader**, which also understands
  quoted `match:` values. That is how the eight instructions above were found
  (#541).

### Fixed

- **The checkmark on extension tiles is hidden from screen readers**, since its
  button already carries a label (#523).

### Known issues

- Sandbox extensions pinned to Compare are lost on reload and in shared links.
  This predates the release, but the new Compare button is one more way to pin
  them.

## [1.13.0] - 2026-11-01

Catalogue: 217 entries, up from 211: Zvl2048b, Zvl4096b, Zvl8192b, Zvl16384b,
Zvl32768b and Zvl65536b were added; none removed. The data is synced from
riscv-unified-db cadd46e. No profile's `-march` string changes, and no
existing extension's requirements change. Exported ISA strings change order,
as listed under Fixed.

### Added

- **Zvl2048b through Zvl65536b.** The six minimum-VLEN extensions the ISA
  manual now lists in its Zvl table are in the catalogue and the dependency
  graph. Each requires the next smaller Zvl and, like the smaller ones, needs
  V or a Zve\* profile beside it. The builder's VLEN picker goes up to 65536
  bits. Clang, GCC and binutils accept all six; QEMU and Linux do not
  (#508, #509).
- **Extensions without instruction encodings say why.** The detail panel no
  longer leaves the instruction section silently empty. It says whether the
  extension sets a VLEN parameter, touches CSRs, or describes behaviour only;
  drafts say no encodings are listed yet (#367).

### Changed

- **Instruction descriptions name operands as UDB now does:** `xs1` and `xd`
  rather than `rs1` and `rd`, from the riscv-unified-db sync (#509).

### Fixed

- **The landscape `isa_string` orders Z-extensions by category**, in the ISA
  manual's order IMAFDQLCBKJTVPH, then alphabetically:
  `RV64IZicsr_Zifencei_Zaamo`, not `RV64IZaamo_Zicsr_Zifencei` (#504, #505,
  #506, #507).
- **The riscv-config export lists S-extensions after Z-extensions**, by
  privilege level, with custom X names still last: `RV64IZca_Smdbltrp`, not
  `RV64ISmdbltrp_Zca` (#503).

## [1.12.3] - 2026-10-27

Catalogue: 211 entries, unchanged from 1.12.2; none added or removed. The data
is synced from riscv-unified-db 84a4104. No profile's `-march` string changes.
Three extensions now resolve more of what they require: Ziccamoa adds Zaamo,
Ziccamoc adds Zaamo and Zacas, and Shvsatpa adds H (with S, Sm and U), so a
selection holding one of them gets a longer `-march` string and export.
Exported output also changes in the ISA strings, as listed under Fixed.

### Added

- **Ask AI is back, with a new icon.** The assistant is switched on again,
  and its launcher is now a navy tile with a speech bubble and orange
  sparkles. The assistant's own window shows the same tile (#490, #491).

### Fixed

- **The builder no longer marks tiles it cannot unmark.** With ISA Builder
  off, tiles in a saved configuration kept the amber ring, but the button
  that removes them only shows in builder mode. RV64I and the rest of a
  saved configuration looked selected with no way to deselect them (#495).
- **The riscv-config export loads in riscv-config.**
  - B is written as its parts, `Zba_Zbb_Zbs`, with a note in the file:
    riscv-config has no letter B and rejected any string carrying it (#492,
    #500).
  - Custom X extensions are kept and listed after every Z and S extension:
    `RV64IZca_X`, not `RV64IXZca`, and `Xfoo` is no longer dropped. A name
    riscv-config cannot parse, such as `Xfoo_bar`, is listed in the file
    instead of breaking it (#487, #501).
- **The landscape `isa_string` follows the ISA manual's naming order.**
  Standard Z names come first, then S names by privilege level (Su, Ss and
  Sv, Sh, Sm, then Sd), then custom X names: `RV64IM_Zca_Smdbltrp`, not
  `RV64IM_Smdbltrp_Zca` (#493, #494, #496, #499). B sorts before V and H
  again (#467, #468).
- **No extension is listed twice in an export.** Privileged extensions
  appeared twice under the landscape `extensions:` and the UDB
  `implemented_extensions:` (#485, #486). Two sandbox extensions whose names
  differ only in case, such as Xfoo and XFOO, are now one extension in every
  export, and the sandbox flags the second name (#497, #498).
- **.xlsx exports keep characters outside the Basic Multilingual Plane**,
  such as emoji, instead of dropping them (#448, #449).
- **The weekly UDB completeness check no longer files a false report.** It
  read a missing npm dependency as gaps in the catalogue (#480, #481).

### Changed

- **Synced from riscv-unified-db 84a4104** (#479) and the ISA manual's
  ratified list (#482). Besides the three new requirements above, every CSR
  now links to its definition at that commit.
- **UDB instruction reading is shared** between the completeness check and
  the ownership report, and fails loudly on a condition it cannot read
  (#469, #477). A scheduled check that fails to run now raises the same
  alert as a failed sync (#470).
- **Development dependencies updated** to clear every open security
  advisory; none of them ship in the published site (#472). Dependabot's own
  commits pass the sign-off check (#476).

## [1.12.2] - 2026-10-23

Catalogue: 211 entries, unchanged from 1.12.1; none added or removed. The data
is synced from riscv-unified-db 71ad457. No `-march` string changes. Exported
output changes in one place: a selection containing Smmpm, Smnpm or Ssnpm
now also resolves the privileged modes they require (Sm, U, or S with Sm and
U), so a YAML export of it lists them, and Smmpm carries an MXLEN=64 constraint.

### Added

- **CSR details expand to a full-width view.** An Expand button next to the
  CSR's close button opens the register in the same full-width dialog the
  instruction details use. The RV32/RV64 choice carries over, and field names
  are set vertically only when they do not fit: MSTATUS goes from 20 vertical
  names in the side panel to 2 on a desktop, while on a phone the dialog falls
  back to the panel's rule rather than cutting names off (#462, #463).

### Fixed

- **The weekly UDB sync no longer fails whenever upstream moves.** It
  regenerated three of the five UDB-derived files, so the test requiring one
  UDB commit across all of them failed in every week UDB changed. It now
  regenerates `instruction-metadata.json` and `profile-optional.json` too (#450,
  #464).

### Changed

- **Synced from riscv-unified-db 71ad457.** Smmpm requires Sm (and MXLEN=64),
  Smnpm requires U, and Ssnpm requires S (and UXLEN 64), per upstream #2752.
  `mie.VSTIE` is RW and `mip.VSTIP` RO-H rather than "dynamic" (#2759). The
  c.bnez and fcvt.q.d descriptions are corrected (#2758), and new parameter
  definitions arrive for the stateen bits and Sdtrig. UDB no longer lists
  VABS.V (Zvabd 0.9, #2732), so it comes off the known-errata list (#464).
- **The specification button reads "Read Online".** It no longer names the
  site; the tooltip still shows the full URL, and GitHub sources keep their own
  labels (#465).

## [1.12.1] - 2026-10-22

Catalogue: 211 entries, unchanged from 1.12.0; none added or removed.
Exported output is unchanged.

### Fixed

- **Search respects a highlighted profile or volume.** With RVA23
  highlighted, searching "Sspmp" lit the tile up and selected it, as if it
  belonged to the profile. Matches outside the highlighted profile or volume
  now stay dimmed (#458), and search only selects and counts that filter's
  members. When nothing inside it matches, the message names the filter and
  says to clear the highlight to search the whole catalogue (#459).

### Added

- **UDB instruction ownership report.** `node scripts/report-instruction-owners.mjs
  <path-to-udb>` reads each instruction's `definedBy` in riscv-unified-db and
  reports which owners match a catalogue id and which do not. It is
  read-only and the baseline for sourcing instructions from UDB (part of
  #205) (#456). The mnemonic suffix rule it uses is now shared with the
  completeness checker (#457).

### Changed

- **CONTRIBUTING.md credits the original concept and implementation**, and
  introduces Aryan Patel and Rohit Sharma as mentees who helped it grow (#460).

## [1.12.0] - 2026-10-19

Catalogue: 211 entries, unchanged from 1.11.1; none added or removed. Zvabd's
instruction list changes (VABS.V removed, four `.vx` forms added), which is
why this is a minor release. Exported output changes in two places: a YAML
export that includes the instruction catalogue carries the new Zvabd
encodings, and a selection containing Sspmp no longer pulls in Smpmpdeleg, so
its `-march` string and export are shorter.

### Fixed

- **Zvabd's encodings match the v0.9 draft.** ARC reassigned them
  (riscv-isa-manual#3279): VABD and VABDU moved to funct6 0x15 and 0x16, and
  VWABDA and VWABDAU to 0x3D and 0x3E in the OPIVV space. The four `.vx` forms
  the draft adds are now listed, and VABS.V is gone: the draft defines it as an
  assembler alias for `vabd.vx vd, vs2, x0`, not an encoding of its own. Sail
  and Spike link all eight (#453).
- **The Use Case box is readable in the light theme.** A rule meant to darken
  the catalogue's coloured group headings also caught the details panel's own
  sections, so the white Use Case box was halved to mid-grey with muddy text,
  and the Description and Toolchain support sections were dimmed too. The rule
  now stops at the details panel; Use Case text reads at 6.6:1 (#446).

### Changed

- **CSR details are drawn like the ISA manual's register figures.** The
  register is laid out in 32-bit rows with bit numbers on every field, one-bit
  fields labelled vertically, and each field coloured by what software can do
  with it (writable, hardware-updated, read-only, configuration-dependent),
  with a legend. Pointing at a field highlights its table row. The table now
  says "Any legal value" and "Config-dependent" instead of UDB's raw
  `UNDEFINED_LEGAL` and `dynamic`, shows conditions as short terms ("RV64",
  "F or Zvl32b") instead of `allOf`/`anyOf`, and lists only the fields that
  exist at the chosen XLEN. The RV32/RV64 switch appears only for registers it
  changes, and a fixed 32-bit CSR is no longer drawn half "Unspecified" on a
  64-bit strip (#447).
- **Numbered CSR families fold into one chip.** PMPADDR0–63, PMPCFG0–15 and
  the HPM counters each take one chip that opens a grid of their members, and
  the list is in natural order (PMPADDR2 before PMPADDR10). Sm's list goes
  from 223 chips to about 40. The selected chip is readable in the light theme
  (#447).
- **Instruction details in clear sections.** The card is grouped into three
  titled sections, Write it (assembly, intrinsic, Compiler Explorer), Encoding
  (bit fields, variable fields, match and mask, compressed forms) and
  Implementations and tests (Sail, Spike, ACT), each a heading a screen reader
  can jump to. Jump links under the description move straight to a section,
  Close is a proper button, and the source link says it points at
  riscv-unified-db (#445).
- **Synced with riscv-unified-db `3c02662`.** Sspmp needs Smpmpdeleg only
  alongside Machine ISA 1.13, so the builder no longer adds it to every SPMP
  configuration; `menvcfg` and `henvcfg` gain Smcdeleg's CDE bit; VABD and
  VABDU accept SEW=32 (and 64 with Zve64x). UDB now writes the hypervisor
  loads and stores and FLQ with their address in parentheses, so the local
  corrections for them are gone (#453).
- **Linux 7.3 in the toolchain data.** It detects Smcdeleg, Smcntrpmf,
  Smcsrind, Ssccfg, Sscsrind, Ssqosid, Za64rs, Ziccamoa, Ziccif and Zicclsm
  (#453).
- **BEQI and BNEI link to their riscv-arch-test tests**, and the Sail and
  Spike links follow those projects' current commits (#451).

### Added

- **The catalogue is checked against the ISA manual's list of ratified
  modules.** Both prefaces of the ISA manual list every ratified module and its
  version. A snapshot of those lists, refreshed weekly, is now compared with
  the catalogue on every test run, so the next time riscv-unified-db lags the
  manual (as it did on Sm 1.13) CI fails and an issue opens, instead of a
  reader noticing (#444, #452).
- **Draft extensions we publish are checked against upstream, bit for bit.**
  The UDB check now covers every extension the catalogue lists, not only
  ratified ones, and the riscv-opcodes drift report compares encodings rather
  than names. Either would have caught the stale Zvabd encodings; CI and the
  weekly reports now do (#454).

## [1.11.1] - 2026-10-15

Catalogue: 211 entries, unchanged from 1.11.0. No saved selection or `-march`
string is invalidated by this release, and exported files are unchanged.

### Changed

- **This week's riscv-unified-db data.** The SPMP family (Sspmp, Sspmpen,
  Smpmpdeleg) is now synced from UDB instead of transcribed from its
  specification, CSR field maps follow UDB's current modelling (fields whose
  behaviour depends on the configuration are marked dynamic), and every CSR
  source link points at the same UDB commit as the rest of the data (#439).

### Fixed

- **Sm shows the ratified 1.13.** The Machine ISA tile said 1.12.0 (2021-12)
  while Supervisor said 1.13.0, because riscv-unified-db still lists Sm 1.13.0
  as frozen. The ISA manual lists Machine ISA 1.13 as ratified, so Sm is now
  1.13.0, ratified 2024-10 like Supervisor 1.13 from the same specification.
  The profile names for each privileged version (Sm1p11 to Ss1p13), which
  showed no status, are marked ratified with their versions' dates. Reported
  by a reader (#443).
- **Instruction source links open again.** Every instruction's link to its
  riscv-unified-db definition pointed at a commit that exists only in a local
  checkout, so all 1,200 led to a GitHub 404. The descriptions are regenerated
  from riscv-unified-db main at the same commit as the rest of the data, which
  also picks up 27 upstream wording fixes (#440).
- **Closing the instruction details reliably returns to the extension.** Focus
  moved back to the extension's name before the details had gone, and on a
  slow machine the re-render could take it away again (#440).
- **An `?ext=` link no longer takes focus back.** It focuses the extension's
  tile shortly after the page loads, and did so even if the reader had already
  moved focus elsewhere. It now leaves focus where the reader put it (#442).
- **The weekly UDB sync runs again, and a failed sync is reported.** On
  2026-10-12 UDB started shipping the SPMP family and a mutual requirement
  between Smcdeleg and Ssccfg, and the sync's own checks stopped it. SPMP now
  syncs like any other extension, extensions defined to be implemented
  together are modelled as co-requisites (#438), and a scheduled sync that
  fails now opens an issue with the run and the failing step, closed when a
  later run succeeds (#440).

## [1.11.0] - 2026-10-14

Catalogue: 211 entries, unchanged from 1.10.3. No saved selection or `-march`
string is invalidated by this release, and exported files are unchanged.

### Added

- **When the toolchains caught up.** The Evolution dialog gains a second chart:
  one stepped line per tool, a step per release, showing how many of the
  catalogue's extensions each Clang, GCC, binutils, QEMU and Linux release
  knew, against a dashed line of how many had been ratified by then. Hovering
  a step names the release, its date and what it added. Release dates come
  from each project's tags (#436).

## [1.10.3] - 2026-10-13

Catalogue: 211 entries, unchanged from 1.10.2. No saved selection or `-march`
string is invalidated by this release, and exported files are unchanged.

### Fixed

- **Bundles count as known when every part is.** Linux has no `b` entry: it
  detects Zba, Zbb and Zbs, so B showed no Linux support at all. B, A, Zk,
  Zkn, Zks, the vector-crypto shorthands, Zce and Sha are now known to QEMU
  and Linux once all their parts are (B: Linux 6.6 and QEMU 7.0, through Zba,
  Zbb and Zbs). Compilers and binutils still need the name in `-march`, as GCC
  14 rejects `_b`, so their tooltips add when the parts were accepted instead
  (GCC 12 for Zba, Zbb and Zbs) (#434).
- **Experimental Clang extensions keep their "assembly only" mark.** Zvfbfa and
  Zvfofp8min are both, and showed only "experimental"; the builder also left
  them out of the extensions Clang only assembles (#433).
- **A first scanned release reads as "or earlier" for experimental support
  too.** RV128I said "experimental in QEMU since 7.0", and Smaia "experimental
  from 7.0", though 7.0 is only where the scan starts (#433).
- **An accepted drop in the toolchain sync stays accepted.** The guard now
  judges only releases a run adds, so a removal allowed once with
  `--allow-drop` and committed does not stop every later monthly run. It now
  also covers LLVM's list of assembly-only extensions (#433).

## [1.10.2] - 2026-10-13

Catalogue: 211 entries, unchanged from 1.10.1. No saved selection or `-march`
string is invalidated by this release, and exported files are unchanged.

### Fixed

- **Toolchain support says what the tools do, not more.** The compilers'
  tables record what `-march` accepts, which the page described as building
  code. LLVM documents some extensions, and RV32E and RV64E, as assembly-only:
  Clang accepts and assembles them but generates no code. Those Clang chips
  now say "assembly only", the panel row is **Tools** rather than **Build**,
  and the builder's row reads **Accepted by** rather than **Needs**, naming
  any extension Clang only assembles (#431).
- **Privilege and satp modes show no toolchain section.** S, U, N, Sm and
  Sv32 to Sv57 are not `-march` extensions, but their panels listed every
  tool as "not yet" (#431).
- **The monthly toolchain sync stops on a likely parser failure.** A release
  whose extension table shrinks sharply against the one before now fails the
  sync instead of reading as support withdrawn (#431).

## [1.10.1] - 2026-10-13

Catalogue: 211 entries, unchanged from 1.10.0. No saved selection or `-march`
string is invalidated by this release, and exported files are unchanged.

### Added

- **binutils, QEMU and Linux in toolchain support.** Beside Clang and GCC,
  each extension now shows the first binutils release that assembles it, the
  first QEMU that emulates it (marking the ones QEMU still keeps behind an
  `x-` CPU property) and the first Linux that detects it, in a Build row and a
  Run row. The builder's **Needs** adds binutils, which GCC relies on to
  assemble: RVA23 needs binutils 2.45. The versions come from each release's
  source: binutils 2.38 to 2.47, QEMU 7.0 to 11.1 and Linux 6.6 to 7.2
  (#427).

### Changed

- **Picking an instruction takes you to its details.** Clicking an instruction
  in the Instruction Set Snapshot scrolls the panel to its Instruction Details
  and moves focus there; Close scrolls back to the extension and focuses its
  name. The details open below every chip and the toolchain rows, so a click
  used to look as though nothing had happened (#429).

### Fixed

- **RV64E and RV128I no longer inherit RV32E's and RV32I's toolchain
  support.** Toolchain support kept one entry for `e` and one for `i`, so
  RV64E showed Clang 14 (it arrived in Clang 17) and an `rv128i` builder
  string showed Clang, GCC and binutils versions though none of them takes
  it. Each base now has its own entry: RV64E needs Clang 17, GCC 14 and
  binutils 2.42, and RV128I runs only on QEMU's experimental `x-rv128`
  (#428).
- **QEMU support counts what QEMU provides with another extension.** Its V
  already brought Zve64d and VLEN 128 to 1024 in 7.0, but only extensions
  QEMU named on their own were counted, so the Zvl ones showed no QEMU at
  all. They now show QEMU 7.0, "as part of V" (#428).
- **QEMU's experimental switches are spelled as QEMU spelled them.** The
  tooltip suggested `x-smaia` for releases that called it `x-aia` (#428).
- **The Ratified badge and the green toolchain chips are readable in the light
  theme.** Their green measured 4.15:1, under the 4.5:1 floor; it is now
  5.90:1 (#427).

## [1.10.0] - 2026-10-13

Catalogue: 211 entries, unchanged from 1.9.0. No saved selection or `-march`
string is invalidated by this release, and exported files are unchanged.

### Added

- **Which Clang and GCC accept each extension.** Each extension shows the first
  Clang and GCC release whose `-march` accepts it, with the extensions Clang
  still takes only as experimental marked. Under the builder's `-march` string,
  **Needs** gives the oldest Clang and GCC that accept all of it (RVA23 needs
  Clang 20 and GCC 16), or names the extensions no release takes yet. The
  versions come from each release's own extension table, LLVM 14 to 23 and GCC
  12 to 16, and match what Clang 20 and GCC 14.2 accept. A monthly workflow
  adds new releases; by hand, `npm run sync:toolchains` (#424).
- **Links to Sail, Spike and the Architectural Certification Tests for each
  instruction.** The instruction panel links to the instruction's code in the
  Sail formal model (the match arm or execute clause that defines it), in the
  Spike simulator (its `riscv/insns` file), and to its test in riscv-arch-test,
  each pinned to a commit. One that does not cover the instruction yet is shown
  greyed out: Sail lacks Q and Zilsd, and riscv-arch-test has no
  per-instruction tests for vector, Q, hypervisor or privileged instructions.
  Of 1,230 instructions, 1,153 link to Sail, 1,222 to Spike and 441 to a test.
  A weekly workflow re-syncs all three and opens a pull request when an
  instruction gains or loses a link; by hand, `npm run sync:references --
  <sail-riscv> <riscv-isa-sim> <riscv-arch-test>` (#416, #417, #418, #423).
- **A clear link to each extension's specification.** The linked name alone
  read as a heading, so people missed it. A "Read Online at docs.riscv.org"
  button, tinted in the name's gold, now says where it goes; extensions whose
  specification lives only on GitHub say "ISA manual source on GitHub"
  instead. The name leads the panel header on its own, with the status,
  Read Online and Share small on the right of the same line (#419, #420, #421,
  #422).
- **The release version is shown.** The header's counts row and the footer
  name the running release, linked to its release notes, so a report or
  screenshot says which build it came from. The number comes from
  `package.json` at build time, so a release's version bump updates it (#415).

## [1.9.0] - 2026-10-13

Catalogue: 211 entries, unchanged from 1.8.0. No saved selection or `-march`
string is invalidated by this release.

### Added

- **Share links for a profile and for a configuration.** Highlighting a profile
  now puts `?profile=` in the address bar, matched case-insensitively, and a
  Share button beside Download copies the link. The ISA Configuration Builder
  has a Share button beside Export YAML that copies a link to the whole
  configuration: the profile it started from, extensions added and removed,
  the profile-floor lock and the chosen parameters, written as a short,
  readable `?cfg=` value rather than the full export. Opening one checks every
  field against the current catalogue, as a restore from the browser does. If
  the visitor has a different configuration saved, a banner asks before
  replacing it. Suggested by Nicolas Brunie (#407, #409).
- **How to write each instruction.** The instruction details now show the
  assembly syntax as the specification writes it, a concrete line that
  assembles, RV32-only, RV64-only and data-independent-timing facts, and the C
  intrinsic that emits the instruction, with a count of its type variants and
  a link to the intrinsics specification. A Compiler Explorer button opens the
  intrinsic, or the assembly line where there is none, compiled by clang 23.1
  for the instruction's `-march`. Intrinsics come from rvv-intrinsic-doc and
  riscv-c-api-doc (`npm run sync:intrinsics`); the syntax comes from
  riscv-unified-db (#413).

### Changed

- **Every share button says Share, with one share icon.** The extension link,
  the profile and configuration links, the comparison link and the sandbox
  link had used different labels ("Link", "Share", "Share Link") and
  different icons (#410).
- **Clear highlight is easier to find.** The highlight banner has a gold edge,
  and Clear highlight is a solid gold button at its start instead of a plain
  link at its end, above 4.5:1 contrast in both themes (#411).

### Fixed

- **An `?ext=` link scrolls to its extension and focuses it**, as a search
  result does. Before, the details opened but the page did not scroll to the
  extension's tile (#411).

## [1.8.0] - 2026-10-11

Catalogue: 211 entries, unchanged from 1.7.0. No saved selection or `-march`
string is invalidated by this release.

### Added

- **A highlighted profile shows all of its extensions, not only the mandatory
  ones.** Extensions implied by a mandatory one carry a teal "implied" tag
  naming what implies them. Optional ones carry a gold "optional" tag and a
  dashed outline. Before, both were dimmed like extensions outside the profile.
  The banner counts the optional ones. The grid uses the same classification
  as the profile download and comparison, and both tags stay above 4.5:1
  contrast in both themes. The idea and first version are by Nicolas Brunie
  (#397, #402, #403).
- **Filter a profile comparison to required or optional extensions.** A Show:
  All / Required / Optional control sits beside the profile picker. Required
  keeps an extension that any compared profile mandates, or implies when
  "Include implied" is on. Optional keeps one that any compared profile lists
  as optional. An extension that moved between the two, such as V (optional
  in RVA22, mandatory in RVA23), shows under both. Group headings recount, and
  the Markdown copy follows the filter (#404).

### Changed

- **Profiles are treated as Volume III of the ISA manual**, which the manual
  adopted in 2026 (riscv-isa-manual#2771). The header counts three volumes,
  the profile picker is labelled Vol III, and a highlighted ratified profile
  links its specification on docs.riscv.org. The profile download carries the
  same link as `specification`. RVA23.1 and RVB23.1 are not ratified yet, and
  the banner says so (#400, #401).
- **34 catalogue entries link to the page that defines them** instead of the
  ISA manual repository root:
  - 28 link to docs.riscv.org. The profile-named extensions (Ziccrse, Za64rs,
    Sstvala, Shgatpa and the rest) go to the ratified profile specification
    that defines them. The privileged version tags (Sm1p11 to Ss1p13) go to
    the privileged preface. `scripts/map-doc-links.mjs` now reads the profile
    pages, so these links are generated rather than hand-written (#401).
  - Six link to the specification source: P, Svatag, Smvatag, Zvknf, Smsdia
    and Ssdtso. Thanks to shubhamrai9122-creator (#399).
- **P (Packed SIMD) is marked as in development, v0.6.0.** It used to show
  "Status unknown" while RV128I showed Draft, which made P look further along
  than it is. The status comes from the P specification's v0.6 release
  (Development Milestone Approved, 2026-09-29), since riscv-unified-db does
  not carry P yet (#405).

## [1.7.0] - 2026-10-10

Catalogue: 211 entries, unchanged from 1.6.0. No saved selection or `-march`
string is invalidated by this release.

### Added

- **Download a highlighted profile's extensions** as YAML, JSON, CSV or Excel
  (`.xlsx`). Each row says whether the extension is mandatory, implied by a
  mandatory one (and by which), or optional, with its status, version,
  ratification date, group and specification link. The `.xlsx` is written
  without a new dependency (#394).
- **Compare profiles** button beside the Highlight Profile picker, shown while
  Compare is on, opening the profile comparison directly with a picker for
  which profiles to include (#394, #395).
- Profile comparisons group extensions under **Mandatory, Implied and
  Optional** by default, each under the strongest requirement any compared
  profile gives it; a switch returns to plain alphabetical order (#395).
- **A static page for every extension** at `ext/<id>/`, plus `sitemap.xml`
  and structured data, generated from the catalogue on every build. Search
  engines and AI crawlers that do not run JavaScript can now read what each
  extension is, its status, dependencies, instructions and CSRs (#392). The
  crawler index this adds to the app page is hidden from browsers that run
  JavaScript (#393).
- A Contributors section in `CONTRIBUTING.md` (#365).

### Changed

- The public URL is `https://tech.riscv.org/isa-explorer/`. Canonical and
  Open Graph URLs, the README and `package.json` now say so;
  `riscv.github.io/riscv-isa-explorer/` keeps working (#390).
- Profile comparison cells now read Mandatory, Optional or (with "Include
  implied") Implied, instead of present/absent over the mandatory list only.
  Optional extensions are part of the comparison, and columns follow profile
  order rather than the order they were picked (#394).

### Removed

- `Dockerfile`, `docker-compose.yml`, the `gh-pages` package and the
  `deploy` script. CI publishes every push to `main`; none of these were used
  (#391).

## [1.6.0] - 2026-10-10

Catalogue: 211 entries, down from 219. Removed 12: the five vector naming
prefixes `Zv`, `Zve`, `Zvf`, `Zvk` and `Zvw`; six names no specification defines,
`Smrnpt`, `Smrntt`, `Ssvxscr`, `Zilsme`, `Zilsmea` and `Zilsp`; and the misspelled
`Smdid`. Added 4 from riscv-unified-db: `Shlcofideleg`, `Smpmpdeleg`, `Sspmp` and
`Sspmpen`. **A saved selection or `-march` string naming one of the removed
entries no longer resolves**; none of them was a real extension, so no compiler
accepted those strings either.

### Added

- **Custom Extension Sandbox** (#295): draft a custom extension or a proposed
  addition to a standard one, place its instructions in legal opcode space, and
  check them for conflicts against every catalogued encoding. A user guide is in
  `docs/sandbox.md` (#318)
- **RVA23.1 and RVB23.1 profiles** (#382), the frozen add-ons from
  riscv/riscv-isa-manual#3298. Each inherits its parent's mandatory and optional sets
  and adds the five 23.1 options. Profile highlighting is now a single dropdown
- **CSR details** (#320, #374): CSR chips open a view of each register's fields
  for RV32 and RV64, with access and reset values, the conditions a field depends
  on, and which catalogued extensions include the register
- **Sourced instruction descriptions** (#374, #375) for 1,210 mnemonics, from
  riscv-unified-db with commit-pinned links. The 20 mnemonics UDB has no record
  for are shown without a description rather than given an invented one
- Extension tiles show status, version and ratification date, and say so when a
  value is unknown (#374)
- A test that fails if any removed name returns to the catalogue or the
  dependency graph (#388)

### Changed

- The Ask AI assistant is switched off, behind a build-time flag in
  `feature-flags.cjs` (#364)
- Zibi moves from System to Integer, next to Zicond (#386)
- Compare and the ISA Configuration Builder share one explicit on/off switch
  style (#378)
- Desktop toolbar stays on one row, its labels stay visible at laptop widths, and
  "Encoding Mapping" is now "Encoding Map" (#379, #380, #381, #383)
- Accessibility: keyboard-reachable tile controls, focus trapping and restoration
  in every modal, landmark and heading semantics, and mobile layout fixes (#372)
- Data checks are stricter: UDB completeness fails on missing extensions or
  instructions and on encoding mismatches; match/mask are derived and checked for
  every encoding; and every ratified selection is compiled with modern Clang
  (#370)
- 426 CSR addresses normalised to canonical hexadecimal during UDB sync (#374)
- Weekly riscv-unified-db syncs (#319, #322–#324, #327, #363, #366, #368)
- Dependencies: React 19, Tailwind CSS 4, and Babel 8 with the classic JSX
  runtime pinned (#358, #359, #360), plus routine Renovate updates

### Fixed

- A white page when selecting Volume I or II (#384)
- Closing the details panel no longer reopens it from a lingering search (#376)
- Instruction descriptions no longer show raw AsciiDoc markup (#375)
- Hex parsing no longer corrupts BigInt input such as `0x33n` (#344)
- YAML export sorts unrecognised single-letter extensions after recognised ones
  (#338)
- The UDB completeness parser handles CRLF line endings (#316)

## [1.5.0] - 2026-09-05

Catalogue: 219 entries, unchanged from 1.4.0. No saved selection or `-march`
string is invalidated by this release.

### Added

- **The Ask AI assistant now opens with a question about whatever is on
  screen.** Looking at an extension asks about that extension; selecting an
  instruction inside it asks about that instruction; opening the ISA
  Configuration Builder opens a sentence to finish. The first two are sent
  automatically, so a click produces an answer rather than an empty box. Built
  on kapa's documented `open({ mode, query, submit })`, so nothing reaches into
  the widget's DOM
- The launcher gives a short buzz when the context changes, so a reader who has
  just opened an extension notices the assistant can now answer about it

### Changed

- Comparing extensions now lists every instruction each one carries, not just a
  count. The chips container is bounded so the list wraps instead of stretching
  its column: an unbounded 30-chip row grew the column to 2000px and pushed the
  second extension off the viewport entirely

- The usage blurb is now behind an **About** button in the header row, between
  the counts and Report an issue, instead of three lines of prose above the
  grid. It cost roughly 100px above the fold to say something a returning
  visitor already knows. Hovering the button shows the same text without
  opening anything

- The header and footer now carry the official RISC-V wordmark in place of the
  generic circuit icon and the words "RISC-V", so the title reads as the mark
  followed by "ISA Explorer". Geometry and colours come from the RISC-V brand
  kit's primary horizontal logo: the Color variant on light, White / Yellow on
  dark, each used verbatim rather than one tinted to imitate the other
- "ISA Explorer" in the header is now a flat Berkeley Blue on light and
  California Gold on dark, the two UC Berkeley colours, in place of the previous
  gold gradient. The wordmark beside it is sized so the words never stand taller
  than the mark

- The Selected Details panel is no longer rendered while nothing is selected,
  and the catalogue takes the full width until then. The panel used to hold a
  third of the viewport to say "No Extension Selected" while the catalogue ran
  underneath it, clipping `RV128I` in half and truncating the third column of
  every group below
- Extension groups flow as columns rather than a fixed grid, so a three-tile
  group no longer reserves a row as tall as the 27-tile group beside it. This
  trades row-major reading order for column-major, which is what reclaims the
  space
- The Ask AI question uses only the extension id and instruction mnemonic. The
  catalogue's readable label was being included, and it is text written for the
  tiles that appears nowhere in the specifications the assistant searches, so it
  diluted the query against the one token that does appear. It also produced
  "the Shvstvala extension (Virtual Supervisor Trap Value (vstval) provides all
  needed values)", one of 41 entries whose label contains parentheses

### Fixed

- **The ISA Configuration Builder showed a white page.** Opening the panel and
  loading any profile threw `DATA_PROVENANCE.map is not a function`, unmounting
  the entire application rather than just the panel. A provenance array that a
  component maps over had been replaced by an object of prose. Two guards now
  cover it, including one that reads every component for `CONSTANT.map(` and
  requires the export to actually be an array
- The details panel's `position: sticky` had never pinned. The application root
  carried `overflow-x-hidden`, which per the CSS overflow specification computes
  the other axis to `auto` and makes the root a scroll container, so the panel
  stuck relative to it instead of the viewport and sat 3,500px above the fold.
  Changed to `overflow-x: clip`, which contains overflow identically without
  establishing a scroll container
- The details panel can now be dismissed on desktop, by button or Escape. The
  close control existed but was hidden above the mobile breakpoint, from when
  the panel was permanently open and there was nothing to dismiss it to
- Selecting an extension is announced to screen readers again. Hiding the panel
  with `display: none` removed its live region from the accessibility tree, so
  the region was created and populated in the same render and the announcement
  was lost for exactly the readers who depend on it
- `-march` strings carrying extension version suffixes now parse. `rv64i2p0`
  fragmented into unknown tokens while `p` resolved as the retired P extension,
  and `zba1p0` missed the catalogue entirely
- A mistyped sub-extension no longer resolves to an umbrella tag. `zve32`
  silently became `Zve`, discarding the bit width the reader typed
- The `riscv-config` export folds shorthand bundles into their shorthand, which
  that tool requires, and no longer emits two mutually exclusive base letters
- An absorbed extension is reported once, by the bundle that absorbed it.
  Selecting `Zk` and `Zkn` together attributed the same members to both
- The compiler compatibility note is generated from one source instead of three
  hand-maintained copies that had drifted apart

## [1.4.0] - 2026-09-01

Data release. Catalogue **228 → 219 entries**, 17 → 18 groups.

### Removed

Nine entries that appeared in no specification, were naming prefixes, or were
mistaken spellings (#254, and see #250 for the full research):

`K` · `Sscntrcfg` · `Sshpmcfg` · `Ssptead` · `Zcmlsd` · `Zicntrpmf` ·
`Zilsm*` · `Zilsm<x>b` · `Zitagelide`

`Zilsm*` and `Zilsm<x>b` carried those literal ids, glob characters and all.

### Added

- `Ziccid`, replacing `Zccid` (#253). This is a rename, not a new extension, and
  it is the only entry-id change outside #254.

### Changed

- Every extension now has a researched description and a use case, written
  against riscv-unified-db, the ISA manuals and the individual specifications
  rather than paraphrased from the name (#249)
- Misfiled extensions regrouped (#251, #252)
- Every privileged group classified as Volume II (#253)
- Extension data synced from riscv-unified-db (#257)

### Fixed

- **YAML export**: the `Sd*` and `Su*` privileged families now appear under
  `privilege_extensions:` instead of falling through to the general
  `extensions:` list. `isPrivilegeTag` matched only `Sv`/`Sm`/`Ss`. Anything
  parsing the export should expect the corrected placement (#259)

### Notes

Twelve catalogue entries flagged in #250 remain open, pending a source-or-remove
decision: six phantom names, five naming prefixes (#256), and `Smdid`, which
`riscv-smmtt` spells `Smsdid`.

## [1.3.0] - 2026-08-30

Catalogue 228 entries.

### Added

- Full-screen ISA builder studio, with persistence and profile conformance (#244)
- kapa.ai assistant on the page (#241), upgraded to a draggable branded widget (#245)
- A profile's mandatory set is held in place, and the tool states what it is for (#237)

### Changed

- **Renamed to RISC-V ISA Explorer** (#238), with every link repointed at the
  `riscv-isa-explorer` slug (#239) and the rename finished in proposal and
  workflow step names (#240)

### Fixed

- Atomics extensions moved out of the System group (#246)

## [1.2.0] - 2026-08-26

Catalogue 228 entries.

### Added

- Comparison mission-control dock and enhanced diff matrix (#223)
- Expanded full-screen instruction details modal (#222)
- UDB architecture configuration export for riscv-arch-test (#221)
- A configuration can choose its `oneOf` parameters (#235)
- A profile's optional extensions are offered in the builder (#234)
- UDB extension version captured during sync (#219), and versions synced (#220)
- `AGENTS.md` for AI agent contributors (#227)

### Fixed

- Profile menu kept inside the viewport (#233)
- Profile filter named for what it does (#231)
- Export popover made readable on light theme (#224)
- Light-theme classes the expand modal left paired (#228)
- UDB sync bot commits now pass the DCO gate (#229)

## [1.1.1] - 2026-08-25

Catalogue 228 entries.

### Added

- Skip link, focus trapping and the missing ARIA state (#204)
- Tests for the synchronisation tooling (#203)

### Fixed

- `SCTRCLR` attributed to `Smctr` as well as `Ssctr` (#207)
- Remaining workspace toasts held in a cleared timer (#202)

## [1.1.0] - 2026-08-25

Catalogue 227 → 228 entries.

### Added

- Side-by-side comparison of extensions, instructions and profiles (#191)
- Encoding-space map (#184), made readable (#186) and scaled against a
  meaningful interval (#187)
- Extension data synced from riscv-unified-db (#190)

### Changed

- riscv-opcodes drift is reported weekly rather than synced (#185)

### Fixed

- `RV128I` no longer claims `RV64I`'s ratification and instruction set (#193)
- `Sv32`'s level count, `Zvknhb`'s chapter link, and stale doc claims (#196)
- The E bases labelled ratified, and the badge no longer names a source it
  cannot vouch for (#195)
- Missing `Sm` extension added, `Zvfofp8min` labelled a draft (#199)
- `clang` declared in the graph provenance, `Zk` pointed at its chapter (#200)
- The sync-internal `tags` key is no longer shown as an extension attribute (#192)
- Comparison dialog made usable on a phone (#194)
- `graph:check` names the UDB branch it compared against (#198)
- `0x5b` corrected to `custom-2`, allocation separated from dataset (#188)

## [1.0.0] - 2026-08-20

First tagged release. Catalogue 227 entries.

### Added

- Ratification status shown, so a proposal cannot pass for a standard (#182)
- Shareable permalinks to an extension (#180)
- Pseudo-instructions carried for extensions with no new opcodes (#179)
- `.editorconfig` and a prettier config matching the code (#181)

### Changed

- URLs pointed at the `riscv` organisation ahead of the transfer (#183)

### Fixed

- Ratification dates that are not a year-month are rejected (#182)

[1.4.0]: https://github.com/riscv/riscv-isa-explorer/releases/tag/v1.4.0
[1.3.0]: https://github.com/riscv/riscv-isa-explorer/releases/tag/v1.3.0
[1.2.0]: https://github.com/riscv/riscv-isa-explorer/releases/tag/v1.2.0
[1.1.1]: https://github.com/riscv/riscv-isa-explorer/releases/tag/v1.1.1
[1.1.0]: https://github.com/riscv/riscv-isa-explorer/releases/tag/v1.1.0
[1.0.0]: https://github.com/riscv/riscv-isa-explorer/releases/tag/v1.0.0
