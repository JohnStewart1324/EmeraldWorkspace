"""Guard against SQL injection: raw SQL must only ever be a fixed string.

Every query in the application goes through SQLAlchemy expressions, which send
values as bound parameters. This test fails if anyone adds raw SQL built from
f-strings, concatenation, % formatting or .format(), the patterns that let
user input change a query.
"""

import ast
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
RAW_SQL_CALLS = {"text", "exec_driver_sql"}
# A server default that interpolates a module constant, not user input.
ALLOWED = {("infrastructure/ownership_migration.py", "server_default=text(f\"'{LOCAL_OWNER_ID}'\")")}


def _call_name(node: ast.Call) -> str | None:
    if isinstance(node.func, ast.Name):
        return node.func.id
    if isinstance(node.func, ast.Attribute):
        return node.func.attr
    return None


def _is_fixed_string(node: ast.AST) -> bool:
    return isinstance(node, ast.Constant) and isinstance(node.value, str)


def test_raw_sql_is_never_built_from_variables():
    problems = []
    for path in APP.rglob("*.py"):
        relative = path.relative_to(APP).as_posix()
        if relative.startswith("tests/"):
            continue
        source = path.read_text(encoding="utf-8")
        for node in ast.walk(ast.parse(source)):
            if isinstance(node, ast.Call) and _call_name(node) in RAW_SQL_CALLS and node.args:
                if _is_fixed_string(node.args[0]):
                    continue
                line = source.splitlines()[node.lineno - 1].strip()
                if any(relative == file and snippet in line for file, snippet in ALLOWED):
                    continue
                problems.append(f"{relative}:{node.lineno}: {line}")
    assert not problems, "Raw SQL built from variables (use SQLAlchemy expressions or bound parameters):\n" + "\n".join(problems)


def test_execute_is_never_given_a_formatted_string():
    problems = []
    for path in APP.rglob("*.py"):
        relative = path.relative_to(APP).as_posix()
        if relative.startswith("tests/"):
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and _call_name(node) == "execute" and node.args:
                first = node.args[0]
                if isinstance(first, (ast.JoinedStr, ast.BinOp)) or (
                    isinstance(first, ast.Call) and isinstance(first.func, ast.Attribute) and first.func.attr == "format"
                ):
                    problems.append(f"{relative}:{node.lineno}")
    assert not problems, "execute() called with a formatted SQL string:\n" + "\n".join(problems)
