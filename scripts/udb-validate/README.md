# UDB export check

Runs riscv-unified-db's own config validator on the builder's UDB export
(#589). CI does this in `.github/workflows/udb-validate.yml`. This page is for
running it locally, which is also the way to check a configuration you cannot
paste into a public workflow run.

| File            | Does                                                                                                                                                                                                                                                          |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate.mjs`  | Writes the configurations: every profile, and each extension alone on RV64I and RV32I, or one `--selection` / `--cfg`                                                                                                                                         |
| `fill.mjs`      | Fills the export's TODO parameters with schema-valid values, and adds gated parameters the values bring into scope. `low` picks the smallest values; `high` (profiles, and extensions whose parameters carry UDB rules) the largest, so different rules break |
| `validate.py`   | Loads UDB once and runs `ConfiguredArchitecture.check()` (what `riscv-udb validate cfg` runs) on every file. That check names one conflict; `validate.py` also lists every extension and parameter rule that fails                                            |
| `classify.mjs`  | Sorts UDB's reasons into structural (the export's fault) and value (the filled values')                                                                                                                                                                       |
| `report.mjs`    | Compares with `baseline.json` and writes the summary; with `--configs`, also runs `agree.mjs`                                                                                                                                                                 |
| `agree.mjs`     | Runs the builder's parameter model (`src/paramModel.js`) on each configuration and compares its verdicts with UDB's: rule, schema, missing and undefined parameters. Any disagreement fails the check                                                         |
| `baseline.json` | Structural failures accepted for now, each with the reason it is accepted                                                                                                                                                                                     |

## Locally

Needs [uv](https://docs.astral.sh/uv/), which installs the Python and packages
UDB asks for.

```sh
# riscv-unified-db at the commit our data is pinned to
pin=$(node -p "require('./src/isa-dependency-graph.json').sources.udb.commit")
git -C ../riscv-unified-db fetch origin "$pin"
git -C ../riscv-unified-db worktree add --detach ../udb-pinned "$pin"
uv sync --project ../udb-pinned --no-dev --frozen

node scripts/udb-validate/generate.mjs --out out/udb      # or --selection RV64I,M,A,C
../udb-pinned/.venv/bin/python scripts/udb-validate/validate.py out/results.json out/udb/*.yaml
node scripts/udb-validate/report.mjs out/results.json --configs out/udb \
  --baseline scripts/udb-validate/baseline.json

# the validator's own test
UDB_PYTHON=$PWD/../udb-pinned/.venv/bin/python node --test tests/udb-validate.test.mjs
```

To check a file of your own as it is:
`uv run --project ../udb-pinned --no-dev --frozen riscv-udb validate cfg -c my-config.yaml`.

Each configuration takes a few seconds once UDB is loaded, so the full set takes
a while in one process. CI splits it into four.
