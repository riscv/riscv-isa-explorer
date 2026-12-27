# Contributing

Thanks for considering a contribution. This is a reference tool for the RISC-V
community, so correctness matters more than speed: a wrong dependency or a
malformed `-march` string is worse than a missing feature, because it looks
right.

## Developer Certificate of Origin

Every commit must be signed off. This project uses the
[Developer Certificate of Origin](DCO) (DCO 1.1), the same mechanism the Linux
kernel and Linux Foundation projects use. There is no CLA to sign.

Signing off adds one line to your commit message:

```
Signed-off-by: Your Name <your.email@example.com>
```

Git will add it for you:

```bash
git commit -s -m "your message"
```

The name and email must match the commit author. By signing off you certify the
statements in the [DCO](DCO): in short, that you wrote the contribution or
otherwise have the right to submit it under this project's licence.

CI checks this on every pull request. The one exception is a commit Dependabot
writes on a pull request it opened: a generated version bump has no author to
certify it. A commit a person adds to such a pull request is still checked. If
you forget:

```bash
git commit --amend -s              # the most recent commit
git rebase --signoff origin/main   # a whole branch
git push --force-with-lease
```

## Signed commits

`main` only accepts commits that GitHub shows as **Verified**, so every commit
in a pull request must also carry a signature. This is not the same as the
sign-off above: signing off certifies that you have the right to contribute the
change, and a signature proves the commit really comes from you. Both are
required.

If you already push over SSH, the same key can sign:

```bash
git config --global gpg.format ssh
git config --global user.signingkey ~/.ssh/id_ed25519.pub
git config --global commit.gpgsign true
```

Then add that public key to GitHub a second time, as a **Signing Key**
(*Settings → SSH and GPG keys → New SSH key → Key type: Signing Key*). A GPG key
works too; see GitHub's guide to
[signing commits](https://docs.github.com/en/authentication/managing-commit-signature-verification/signing-commits).
The email in your commits must be a verified email on your GitHub account.

A pull request with an unverified commit gets the `unsigned-commits` label and
a comment listing the commits and why each one is not verified. To fix them,
re-sign the branch; this also keeps your sign-off:

```bash
git fetch https://github.com/riscv/riscv-isa-explorer main
git rebase --force-rebase --signoff --gpg-sign FETCH_HEAD
git push --force-with-lease
```

The label comes off on its own once every commit is verified.

## Getting set up

Node.js and npm are the only requirements.

```bash
npm ci
npm run build     # outputs to dist/
npm test          # no network access needed
```

To see it running:

```bash
python3 -m http.server 8080 -d dist
```

## Before opening a pull request

```bash
npm run check
```

It must pass. It runs the build, lint, `sync:check` and the tests, the same
steps CI runs in the same order; CI then feeds every generated `-march` string
to clang, so a string no compiler accepts fails the build.

## How the data fits together

Three sources, each with different authority. It is worth knowing which one you
are changing:

| file | holds | regenerate with |
|---|---|---|
| `src/riscv_extensions.json` | the extension catalogue and instruction encodings | `npm run sync` (riscv-opcodes), `npm run sync:udb` (metadata) |
| `src/isa-dependency-graph.json` | dependencies, conflicts and parameters, with a citation on every edge | `node scripts/seed-dependency-graph.mjs --udb <path>` |
| `src/profiles.js` | supported profiles | by hand, from the specification |

An extension's `state`, `version` and ratification date come from
`riscv-unified-db` through `npm run sync:udb`. Do not set them by hand here: if
a value is wrong or missing, including for an extension UDB does not carry yet,
fix it in [riscv-unified-db](https://github.com/riscv/riscv-unified-db) and the
weekly sync brings it in. The one exception is a ratification the ISA manual
records and UDB has not caught up with (see `tests/manual-status.test.mjs`).

`riscv-unified-db` is the normative source for dependencies. clang is the check
that our output is usable in practice. `riscv-config`, RISC-V International's own
validator, disagrees with clang in places; where it does, both opinions are
recorded rather than one being silently preferred.

Two drift checks are available and are worth running if you touched the data:

```bash
npm run graph:check -- <path-to-udb>   # graph vs riscv-unified-db
npm run links:check                    # documentation links vs docs.riscv.org
```

## Invariants the tests enforce

`docs/TESTING.md` lists every part of the explorer and the tests behind it; a
new file in `src/` or `scripts/` fails `tests/coverage-map.test.mjs` until it
has a row there. `npm install` sets up a pre-push hook that runs the same build,
lint and tests as CI.

Each of these exists because it was once broken:

- **Every catalogue extension has a graph node.** Adding an extension without
  one fails `tests/isa-graph.test.mjs`. Run the seeder and commit the result.
- **Every graph edge carries a citation.** An uncited edge cannot be audited.
- **No component is declared inside another component.** A component defined in
  a render body is a new type on every render, which remounts its whole subtree.
  This once made selections take seconds.
- **The app renders.** `tests/render-smoke.test.mjs` mounts the built bundle and
  fails on a blank page. A change once shipped an empty grid with every other
  test green.
- **Generated `-march` strings compile**, checked against clang in CI.

## If you are changing the interface

- Light and dark themes both have to work. Contrast is measured rather than
  eyeballed: text pairings sit above the WCAG AA floor of 4.5:1, and new colours
  should clear it too.
- Verify in a browser, not only in the test suite. Nothing renders in the unit
  tests except the smoke test, and that one is deliberately shallow.

## Picking up an issue

- Comment on the issue and wait to be assigned before you start. Assignment is
  how two people avoid doing the same work. A pull request for an issue that is
  not assigned to you is closed without review, including an issue you opened
  yourself. The person who reports a bug is asked first whether they want to
  fix it.
- Open an issue and wait for it to be triaged before opening its pull request.
  Say what a user sees go wrong, not only what the code does.
- Look for an open pull request first. If one exists, review it rather than
  opening another.
- Keep at most one open pull request on a `good first issue` at a time. Those
  issues are there to bring new people in; once yours merges, pick the next.
- When two pull requests make the same change, the earlier one is kept.
- An assignment with no activity for 30 days is released for someone else.
  Activity means a comment on the issue or an update to your open pull request
  that links it. Seven days before, the issue gets a comment naming the date.
  An open pull request that links the issue keeps it yours while it waits for
  review. A daily workflow applies this (`scripts/release-stale-claims.mjs`).

## Pull requests

- Keep them focused. One concern per PR reviews far faster than five. Change
  only what the fix needs: no refactors of nearby code, no new helper where one
  exists.
- Every pull request has a test that fails without the change and passes with
  it. A pull request without one is not merged.
- Say what you verified and how. "Tested in both themes at 1280px" is worth more
  than "works". Every claim in the description has to be one you checked; a
  claim that does not hold up sends the pull request back.
- If an AI tool wrote or helped write the change, say so. You answer for every
  line either way. AI agents read `AGENTS.md`, which sets these same rules.
- If you found something surprising along the way, put it in the description.
  Several of the sharpest bugs here were found while fixing something else.

## Releasing

Releases are cut by hand. There is no release bot, and the version lives in one
place: `package.json` (with `package-lock.json` following it).

### Choosing the number

The catalogue in `src/riscv_extensions.json` is the product, so **a release that
changes what the catalogue contains is a minor bump even when no code changed**.
An entry that disappears takes any saved selection or `-march` string that
referenced it with it, and a reader should not have to open the diff to discover
that. Reserve a patch for fixes that leave the entry set intact.

### Steps

First, look at what is still open. A pull request opened shortly before the tag
otherwise misses the release without anyone deciding that it should (#644):

```bash
gh pr list --state open
gh issue list --state open
gh run list --status action_required   # fork PRs waiting for workflow approval
```

For each open pull request, decide whether it goes in this release (review and
merge it first) or waits for the next one, and say which in the release issue.
Do the same for open issues that report a bug. A first-time contributor's pull
request has no CI results until a maintainer approves its workflows, so an
empty checks list does not mean it is not ready.

Then branch and bump the version:

```bash
git checkout -b chore/release-X.Y.Z
npm version --no-git-tag-version X.Y.Z      # package.json + package-lock.json
```

Add the release section to `CHANGELOG.md`. CI will reject the pull request if the
version moved and no `## [X.Y.Z]` heading appeared, so this is not optional. The
Changelog workflow also prints which catalogue entry ids were added or removed
against the base — take that list, do not retype it from memory. It was written
because hand-counting produced two wrong numbers in a row.

Then verify, open the pull request, and merge it once CI is green:

```bash
npm run check
```

After the release commit is on `main`:

```bash
git checkout main && git pull
git tag -a vX.Y.Z <sha> -m "vX.Y.Z"
git push origin vX.Y.Z
gh release create vX.Y.Z --verify-tag --title "vX.Y.Z" --notes-file <notes>
```

Use the changelog section as the release notes, so the tag and the file cannot
disagree.

### Crediting contributors

End every release section with a `### Contributors` list, alphabetical by
GitHub login: everyone whose pull request was merged since the last release,
bots excluded, and everyone who reported an issue the release fixes. Build the
first half from the merged pull requests rather than from memory:

```bash
git log --format=%s vPREV..HEAD | grep -oE '\(#[0-9]+\)$' | tr -d '(#)' |
  while read -r n; do
    gh pr view "$n" --json author -q 'select(.author.is_bot | not) | .author.login'
  done | sort -fu
```

Then add the reporters of the issues the section cites. Write each login as
`@login`, so GitHub links it and lists the contributors on the release page.

### What a release entry carries

- The catalogue size, as `before -> after`, whenever it moved
- Every entry id added or removed, named individually. A rename is stated as a
  rename, with both ids, so nobody reads it as an extension disappearing
- Any change to exported output, since that breaks consumers silently
- The pull request number against each line

## Reporting problems

Open an issue with what you did, what you expected, and what happened. For
anything data-related, a wrong dependency, a missing instruction, a bad
encoding, cite the specification section or the UDB file. That turns a guess
into a fix.

For security reports, see [SECURITY.md](SECURITY.md). Participation is governed
by our [Code of Conduct](CODE_OF_CONDUCT.md).

## Contributors

The original concept and implementation of the RISC-V ISA Explorer are by
**Rafael Sene** ([@rpsene](https://github.com/rpsene)). Aryan Patel and Rohit
Sharma, mentees on the project, helped it grow:

- **Aryan Patel** ([@ARYANPATEL-BIT](https://github.com/ARYANPATEL-BIT)) -
  automated the sync of extension metadata from riscv-unified-db, including the
  scheduled workflow that keeps the catalogue in step with upstream; mapped the
  riscv-opcodes tags onto every catalogue entry; and brought CSR bitfield data
  into the catalogue.
- **Rohit Sharma** ([@caffeine-rohit](https://github.com/caffeine-rohit)) -
  built the synchronization and visualization engine the explorer runs on, the
  ISA Configuration Builder, the side-by-side comparison, the expanded
  instruction details and the Custom Extension Sandbox, along with much of the
  interface, mobile layout and light-theme work.
