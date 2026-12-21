"""Run riscv-unified-db's own config validator over many files in one process (#589).

`riscv-udb validate cfg` loads the whole database per invocation. This loads it
once and calls the same check, ConfiguredArchitecture.check(), per file.

Run with the environment of a riscv-unified-db checkout:
  uv run --project <udb> --no-dev --frozen python validate.py <out.json> <config.yaml>...

Writes [{name, file, valid, reasons[], error?}] to out.json. A file UDB cannot
even load (it raised) is recorded with `error`, never skipped.

UDB's check decides `valid`. On a conflict it names one minimal set of clashing
settings, not every broken rule, and agree.mjs compares rule by rule. So each
extension's and parameter's own condition is also evaluated, with UDB's
evaluator, and `reasons` lists all that fail, in the wording classify.mjs,
agree.mjs and baseline.json read. If the two disagree on whether the file is
valid, that is an `error`.
"""

import json
import sys
import time
from dataclasses import replace
from pathlib import Path

from riscv_udb.architecture.compiler.condition_binding import IdlConditionBinding
from riscv_udb.architecture.configuration import Configuration
from riscv_udb.architecture.configured import ArchitectureCheckStatus
from riscv_udb.architecture.diagnostics import format_check_diagnostics
from riscv_udb.conditions.expressions import (
    AllOf,
    AnyOf,
    ExactlyOne,
    ExtensionTerm,
    Implies,
    NoneOf,
    Not,
    ParameterTerm,
    TruthValue,
    XlenTerm,
)
from riscv_udb.database.database import Database
from riscv_udb.database.schema import SchemaStore

OPERATORS = {
    "equal": "==",
    "notEqual": "!=",
    "lessThan": "<",
    "lessThanOrEqual": "<=",
    "greaterThan": ">",
    "greaterThanOrEqual": ">=",
}


def show(condition):
    """One condition as text: extensions as `D>=0`, parameters as `(NAME==value)`."""
    if isinstance(condition, ExtensionTerm):
        return "`" + condition.name + ",".join(map(str, condition.requirements)).replace(" ", "") + "`"
    if isinstance(condition, XlenTerm):
        return f"`xlen={condition.value}`"
    if isinstance(condition, ParameterTerm):
        name = condition.name
        if condition.index is not None:
            name += f"[{condition.index}]"
        elif condition.size:
            name = f"size({name})"
        elif condition.bit_range is not None:
            name += "[{}:{}]".format(*condition.bit_range)
        operator = condition.operator.value
        return f"`({name}{OPERATORS.get(operator, f' {operator} ')}{condition.value})`"
    if isinstance(condition, Not):
        return "!" + show(condition.child)
    if isinstance(condition, Implies):
        return f"({show(condition.antecedent)} -> {show(condition.consequent)})"
    for kind, joiner in ((AllOf, " && "), (AnyOf, " || "), (ExactlyOne, " ^ "), (NoneOf, " nor ")):
        if isinstance(condition, kind):
            return "(" + joiner.join(map(show, condition.children)) + ")"
    return f"`{condition}`"


def failing(condition, context):
    """The parts of a false condition that make it false."""
    if isinstance(condition, AllOf):
        return [
            part
            for child in condition.children
            if child.evaluate(context) is TruthValue.FALSE
            for part in failing(child, context)
        ]
    return [show(condition)]


class Rules:
    """Every condition UDB attaches to an extension or a parameter, resolved once."""

    def __init__(self, database, configuration):
        binding = IdlConditionBinding(database, configuration)

        def resolve(record, raw, *path):
            return None if raw is None else binding.resolve_record(raw, record, path)

        self.extensions = {
            e.name: (
                resolve(e, e.data.get("requirements"), "requirements"),
                {
                    v["version"]: resolve(e, v.get("requirements"), "versions", i, "requirements")
                    for i, v in enumerate(e.data["versions"])
                },
            )
            for e in database.extensions
        }
        self.parameters = {}
        for p in database.objects("parameter"):
            defined_by = p.data.get("definedBy", True)
            if isinstance(defined_by, str):
                defined_by = {"extension": {"name": defined_by}}
            self.parameters[p.name] = (
                resolve(p, defined_by, "definedBy"),
                resolve(p, p.data.get("requirements"), "requirements"),
            )


def reasons_for(architecture, result, rules):
    configuration = architecture.configuration
    params = configuration.params
    # Names and values UDB does not know. It stops at these, before any rule.
    early = {
        "unknown-extension": [],
        "unknown-extension-version": [],
        "unknown-parameter": [
            f"Parameter has no definition: '{name}'" for name in params if name not in rules.parameters
        ],
        "parameter-domain": [
            f"Parameter value violates the schema: '{name}' = '{value}'"
            for name, value in params.items()
            if name in rules.parameters and not architecture.parameter_domains[name].accepts(value)
        ],
    }
    selected = {}
    for selection in configuration.extensions:
        version = str(selection.requirements[0].version)
        if selection.name not in rules.extensions:
            early["unknown-extension"].append(f"{selection.name} is not a known extension")
        elif selection.name not in architecture.evaluation_context.extensions:
            early["unknown-extension-version"].append(
                f"{version} is not a known version of extension {selection.name}"
            )
        else:
            selected[selection.name] = architecture.evaluation_context.extensions[selection.name]
    if any(early.values()):
        # Anything else UDB reported is kept in its own words.
        other = [d.message for d in result.diagnostics if d.code not in early]
        return [reason for group in early.values() for reason in group] + other

    # A parameter the file leaves out has no value, so UDB's solver leaves it
    # open. Evaluate it the same way: unknown, not false.
    context = replace(architecture.evaluation_context, closed_world_parameters=False)
    reasons = []

    def false(condition):
        return condition is not None and condition.evaluate(context) is TruthValue.FALSE

    def requirement(head, condition):
        parts = "\n".join(f"  - {part}" for part in failing(condition, context))
        reasons.append(f"{head} Failing condition(s):\n{parts}")

    for name, version in selected.items():
        always, by_version = rules.extensions[name]
        for condition in (always, by_version.get(version)):
            if false(condition):
                requirement(f"Extension requirement is unmet: {name}@{version}.", condition)
    for name, (defined_by, rule) in rules.parameters.items():
        in_scope = not false(defined_by)
        if name in params and not in_scope:
            requirement(f"Parameter is not defined by this config: '{name}'.", defined_by)
        elif name not in params and in_scope:
            reasons.append(f"Parameter is required but missing: '{name}'")
        if in_scope and false(rule):
            requirement(f"Parameter requirements not met: '{name}'.", rule)
    return reasons


def validate(path, database, schemas, rules):
    configuration = Configuration.load(str(path), schema_store=schemas)
    architecture = database.configure(configuration)
    result = architecture.check()
    valid = result.status is ArchitectureCheckStatus.VALID
    reasons = reasons_for(architecture, result, rules)
    out = {"valid": valid, "reasons": reasons}
    if valid and reasons:
        out = {"valid": False, "reasons": reasons, "error": "valid to UDB, yet a condition fails"}
    elif not valid and not reasons:
        out["error"] = f"{result.status}: " + " ".join(
            line.strip() for line in format_check_diagnostics(architecture, result)
        )
    return out


def main():
    if len(sys.argv) < 3:
        sys.exit("usage: validate.py <out.json> <config.yaml>...")
    out_path, *files = sys.argv[1:]
    database = Database.bundled()
    schemas = SchemaStore(database.schemas_root)
    rules = Rules(database, Configuration.load("rv64"))
    results = []
    for path in (Path(f).resolve() for f in files):
        started = time.monotonic()
        try:
            result = validate(path, database, schemas, rules)
        except Exception as error:  # record every failure, including UDB crashes
            first = str(error).split("\n")[0]
            result = {"valid": False, "reasons": [], "error": f"{type(error).__name__}: {first}"}
        seconds = round(time.monotonic() - started, 1)
        results.append({"name": path.stem, "file": str(path), **result, "seconds": seconds})
        print(f"{path.stem:<40} {seconds:6.1f}s", file=sys.stderr)
    Path(out_path).write_text(json.dumps(results, indent=2))
    valid = sum(r["valid"] for r in results)
    print(f"{valid}/{len(results)} configurations valid; results in {out_path}", file=sys.stderr)


if __name__ == "__main__":
    main()
