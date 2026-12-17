"""Replace fixed bug rules with browser comparators, preserving completed rounds."""
from datetime import UTC, datetime

from alembic import op
import sqlalchemy as sa

revision = "fa261217aa01"
down_revision = "fa261216aa02"
branch_labels = None
depends_on = None


def _count(test):
    return f"result = 0\nfor n in data:\n    if {test}:\n        result += 1"


# Frozen legacy semantics. Never execute an authored program during migration.
_RULES = {
    "nonnegative": ("统计大于或等于 0 的数有几个", _count("n >= 0"), lambda a: sum(x >= 0 for x in a)),
    "positive": ("统计大于 0 的数有几个", _count("n > 0"), lambda a: sum(x > 0 for x in a)),
    "even": ("统计偶数有几个，0 也算偶数", _count("n % 2 == 0"), lambda a: sum(x % 2 == 0 for x in a)),
    "positive_sum": ("把所有正数相加，没有正数时结果为 0",
                     "result = 0\nfor n in data:\n    if n > 0:\n        result += n", lambda a: sum(x for x in a if x > 0)),
    "unique": ("去掉重复数字，保留第一次出现的顺序",
               "result = []\nfor n in data:\n    if n not in result:\n        result.append(n)", lambda a: list(dict.fromkeys(a))),
    "distinct": ("统计不同数字的个数", "result = len(set(data))", lambda a: len(set(a))),
    "ascending": ("从小到大排序，保留重复数字", "result = sorted(data)", sorted),
    "first_max": ("找出最大值第一次出现的下标，空列表取 -1",
                  "result = -1\nif data:\n    result = data.index(max(data))", lambda a: a.index(max(a)) if a else -1),
    "reverse": ("把字符串倒过来", "result = data[::-1]", lambda a: a[::-1]),
    "palindrome": ("判断字符串正读和反读是否相同，得到布尔值", "result = data == data[::-1]", lambda a: a == a[::-1]),
    "abs_value": ("求这个整数的绝对值", "result = abs(data)", abs),
    "is_even": ("判断这个整数是否为偶数，得到布尔值", "result = data % 2 == 0", lambda n: n % 2 == 0),
    "pass_mark": ("判断分数是否达到 60 分，得到布尔值", "result = data >= 60", lambda n: n >= 60),
    "larger": ("取两个数中较大的数，相等时取这个数", "result = max(data)", max),
    "distance": ("求两个整数相差多少，结果非负", "result = abs(data[0] - data[1])", lambda a: abs(a[0] - a[1])),
}


def convert(structure, prompt, answer):
    goal = structure["goal"]
    key = dict(answer) if answer else None
    if goal["type"] == "bug" and "rule" in goal:
        wording, code, expected = _RULES[goal["rule"]]
        reference = "data = " + structure["parameter"] + "\n" + code
        structure = {**structure, "goal": {"type": "bug", "reference": reference}}
        prompt = prompt + "\n正确要求是" + wording + "。"
        for field, observed in (("witness", "observed"), ("control", "control_observed")):
            if key and observed in key:
                key[observed] = {**key[observed], "reference": expected(key[field])}
    elif goal["type"] == "target" and key and "control" in key:
        key.pop("control")
        key.pop("control_observed", None)
    else:
        return None
    if key:
        key.pop("verification", None)
    return structure, prompt, key


def upgrade():
    conn = op.get_bind()
    meta = sa.MetaData()
    names = ["questions", "question_secrets", "question_versions", "course_instances",
             "practice_round_items", "practice_rounds"]
    meta.reflect(conn, only=names, resolve_fks=False)
    q, secrets, versions, courses, items, rounds = (meta.tables[name] for name in names)
    changed = set()
    live = sa.select(rounds.c.id).where(rounds.c.status == "in_progress")
    for row in conn.execute(sa.select(q.c.id, q.c.definition_revision, q.c.course_instance_id)
                            .where(q.c.kind == "code_input")).all():
        old = conn.execute(sa.select(versions).where(
            versions.c.question_id == row.id, versions.c.revision == row.definition_revision)).one()
        public, private = old.public_payload, old.private_payload
        updated = convert(public["structure"], public["prompt"], private.get("answer"))
        if not updated:
            continue
        structure, prompt, key = updated
        current = old.revision + 1
        conn.execute(versions.insert().values(
            question_id=row.id, revision=current, created_at=datetime.now(UTC),
            public_payload={**public, "structure": structure, "prompt": prompt},
            private_payload={**private, "answer": key}, chapter_ids=old.chapter_ids,
            knowledge_point_ids=old.knowledge_point_ids))
        conn.execute(q.update().where(q.c.id == row.id).values(
            structure=structure, prompt=prompt, definition_revision=current))
        if key is not None:
            conn.execute(secrets.update().where(secrets.c.question_id == row.id).values(answer=key))
        # Earlier metadata revisions can also be pinned. Grading content is
        # unchanged; only outstanding slots require the new wire contract.
        conn.execute(items.update().where(items.c.question_id == row.id, items.c.round_id.in_(live),
                                         items.c.status == "unanswered").values(question_revision=current))
        changed.add(row.course_instance_id)
    if changed:
        conn.execute(courses.update().where(courses.c.id.in_(changed)).values(revision=courses.c.revision + 1))


def downgrade():
    raise RuntimeError("新版输入构造题的标准程序无法还原为固定规则，请恢复升级前备份")
