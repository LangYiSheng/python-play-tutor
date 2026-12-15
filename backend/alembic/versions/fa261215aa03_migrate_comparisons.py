"""Wrap old comparison expressions and retain their first verified counterexample.

Only change definitions, never historical attempts, grades or practice receipts.
The former server generated the witness list from the entire integer domain.
No expression is evaluated during the migration.
"""

import ast
import logging

from alembic import op
import sqlalchemy as sa

revision = "fa261215aa03"
down_revision = "fa261215aa02"
branch_labels = None
depends_on = None


# Freeze the legacy grammar here so later changes to authoring cannot alter a replay.
_NODES = (
    ast.IfExp, ast.BinOp, ast.UnaryOp, ast.BoolOp, ast.And, ast.Or, ast.Compare, ast.Name, ast.Load, ast.Constant,
    ast.Add, ast.Sub, ast.Mult, ast.FloorDiv, ast.Mod, ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE,
    ast.USub, ast.UAdd, ast.Not,
)


def _expression(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 240 or any(c in value for c in "\r\n#"):
        raise ValueError("旧表达式须为单行")
    try:
        nodes = list(ast.walk(ast.parse(value.strip(), mode="eval").body))
    except (SyntaxError, ValueError, RecursionError, OverflowError):
        raise ValueError("旧表达式语法无效") from None
    if len(nodes) > 80 or any(
        not isinstance(n, _NODES) or (isinstance(n, ast.Name) and n.id != "x")
        or (isinstance(n, ast.Constant) and (not isinstance(n.value, int) or abs(n.value) > 10**9))
        for n in nodes
    ):
        raise ValueError("表达式超出旧版整数运算范围")
    return value.strip()


def _structure(data):
    if not isinstance(data, dict) or set(data) != {"programs", "min", "max"}:
        raise ValueError("无法识别旧题面")
    lo, hi = data["min"], data["max"]
    if type(lo) is not int or type(hi) is not int or not -10000 <= lo <= hi <= 10000 or hi - lo > 200:
        raise ValueError("旧输入范围无效")
    programs = data["programs"]
    if not isinstance(programs, dict) or set(programs) != {"A", "B"}:
        raise ValueError("缺少程序 A 或 B")
    functions = {key: f"def solve(x):\n    return {_expression(expr)}" for key, expr in programs.items()}
    if functions["A"] == functions["B"]:
        raise ValueError("两个程序完全相同")
    return {"programs": functions, "input": {"type": "integer", "min": lo, "max": hi}}


def _answer(value, status, domain):
    if status != "ready":
        if value is None:
            return None
        if isinstance(value, dict) and set(value) == {"reference"} and isinstance(value["reference"], str):
            if not value["reference"].strip():
                return None
            # Old drafts could contain an unfinished private specification. Do not
            # discard it or publish it in the question's public source metadata.
            raise ValueError("草稿仅有标准表达式，请先在旧版补全反例或备份后清空标准表达式")
    if (not isinstance(value, dict) or set(value) != {"program", "reference", "witnesses"}
            or value["program"] not in ("A", "B") or not isinstance(value["witnesses"], list) or not value["witnesses"]):
        raise ValueError("缺少旧版核验的答案或反例")
    _expression(value["reference"])
    previous = domain["min"] - 1
    for witness in value["witnesses"]:
        if not isinstance(witness, dict) or set(witness) != {"input", "A", "B"}:
            raise ValueError("反例格式无效")
        x, a, b = witness["input"], witness["A"], witness["B"]
        if type(x) is not int or not previous < x <= domain["max"]:
            raise ValueError("反例输入超出范围或顺序无效")
        if any(not isinstance(v, int) or abs(v) > 10**12 for v in (a, b)) or (type(a) is type(b) and a == b):
            raise ValueError("反例结果无效")
        previous = x
    return {"program": value["program"], "example": value["witnesses"][0]}


def upgrade() -> None:
    conn = op.get_bind()
    meta = sa.MetaData()
    meta.reflect(conn, only=["questions", "question_secrets", "course_instances"], resolve_fks=False)
    q, s, courses = (meta.tables[name] for name in ("questions", "question_secrets", "course_instances"))
    rows = sa.select(q.c.id, q.c.course_instance_id, q.c.status, q.c.structure, s.c.answer).select_from(
        q.outerjoin(s, q.c.id == s.c.question_id)
    ).where(q.c.kind == "code_compare")
    changes = []
    conflicts = []
    for row in conn.execute(rows):
        if isinstance(row.structure, dict) and set(row.structure) == {"input", "programs"}:
            continue
        try:
            structure = _structure(row.structure)
            answer = _answer(row.answer, row.status, structure["input"])
        except ValueError as exc:
            conflicts.append(f"{row.id}（{exc}）")
        else:
            changes.append((row.id, row.course_instance_id, structure, answer))
    if conflicts:
        raise RuntimeError("代码辨析题迁移已停止，未改写题目。请先核对备份并处理问题题目：" + "、".join(conflicts[:20]))

    logging.getLogger("alembic.runtime.migration").info(
        "旧代码辨析题 %d 道，保留首个已核验反例。回退须恢复升级前备份", len(changes),
    )
    for qid, _, structure, answer in changes:
        conn.execute(q.update().where(q.c.id == qid).values(structure=structure, content_revision=q.c.content_revision + 1))
        conn.execute(s.update().where(s.c.question_id == qid).values(answer=answer if answer is not None else sa.null()))
    for cid in {cid for _, cid, _, _ in changes if cid is not None}:
        conn.execute(courses.update().where(courses.c.id == cid).values(revision=courses.c.revision + 1))


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT 1 FROM questions WHERE kind = 'code_compare' LIMIT 1")):
        raise RuntimeError("无法无损还原代码辨析题的标准表达式和完整反例集，请恢复升级前备份")
