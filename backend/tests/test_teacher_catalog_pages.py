from datetime import datetime, UTC

from sqlalchemy import event, insert, select

from app.models import Chapter, KnowledgePoint, Material, MaterialChapter, Question, QuestionChapter, QuestionKnowledgePoint


def test_large_class_catalogues_page_before_loading_details(client, db, teacher, student, classroom):
    chapter = db.get(Chapter, 179)
    course_id = chapter.course_instance_id
    common = {"course_instance_id": course_id, "owner_id": teacher["id"]}
    questions = [{"id": f"bulk-{i:04}", "title": f"测试题{i}", "kind": "fill", "prompt": "100% Python"}
                 for i in range(1000)]
    db.execute(insert(Question), [{**common, **q} for q in questions])
    db.execute(insert(QuestionChapter), [{"chapter_id": chapter.id, "question_id": q["id"]} for q in questions])
    db.execute(insert(KnowledgePoint), [{**common, "chapter_id": chapter.id, "title": f"目录样例{i}"}
                                       for i in range(10000)])
    removed = datetime.now(UTC)
    db.get(Question, "bulk-0000").deleted_at = removed
    db.scalar(select(KnowledgePoint).where(KnowledgePoint.title == "目录样例0")).deleted_at = removed
    db.commit()
    base = {"classroom_id": classroom["id"]}

    def get(path, **filters):
        response = client.get(f"/api/teacher/courses/{course_id}/" + path, params={**base, **filters}, headers=teacher["headers"])
        assert response.status_code == 200, response.text
        return response.json()

    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(db.bind, "before_cursor_execute", capture)
    try:
        def question_page(size):
            statements.clear()
            data = get("questions", page=2, size=size, search="100%", kind="fill", source="imported", status="draft")
            return data, len(statements)

        small, small_count = question_page(10)
        large, large_count = question_page(100)
        assert small_count == large_count
        assert not any("question_secrets" in sql for sql in statements)
        assert small["total"] == large["total"] == 999
        assert len(small["items"]) == 10 and len(large["items"]) == 100
        row = small["items"][0]
        assert row["id"] == "bulk-0011" and row["chapter_ids"] == [chapter.id]
        assert row["prompt_preview"] == "100% Python"
        assert row["prompt_plain"] == "100% Python"
        assert row["knowledge_point_titles"] == []
        assert row["used_in_dynamic_practice"] is False and row["dynamic_practice_count"] == 0
        assert set(row) == {
            "id",
            "title",
            "prompt_preview",
            "prompt_plain",
            "kind",
            "source_type",
            "origin",
            "definition_revision",
            "status",
            "chapter_ids",
            "knowledge_point_titles",
            "difficulty",
            "coding_type",
            "usage",
            "usages",
            "used_in_assessment",
            "used_in_dynamic_practice",
            "dynamic_practice_count",
            "used_in_inserted_page",
            "used_in_practice",
            "created_at",
        }
        assert get(f"questions/{row['id']}")["prompt"] == "100% Python"
        last = get("knowledge-points", page=9999, size=10, chapter_id=chapter.id, search="目录样例")
        assert last["total"] == 9999 and last["page"] == 1000 and len(last["items"]) == 9
        assert set(get("catalog", view="chapters")) == {"chapters"}
        assert row["id"] in {q["id"] for q in get(f"chapters/{chapter.id}/question-candidates")}
        labels = get("knowledge-point-labels", ids=[p["id"] for p in last["items"]])
        assert {p["id"] for p in labels} == {p["id"] for p in last["items"]}
        point = last["items"][0]
        db.add(QuestionKnowledgePoint(question_id=row["id"], knowledge_point_id=point["id"]))
        db.commit()
        assert get("knowledge-points/" + str(point["id"])) == point
        filtered = get("questions", knowledge_point_id=point["id"], page=1, search="测试题")
        assert filtered["total"] == 1 and filtered["items"][0] == {**row, "knowledge_point_titles": [point["title"]]}
        assert get("questions", knowledge_point_id=point["id"], source="ai_generated")["total"] == 0
    finally:
        event.remove(db.bind, "before_cursor_execute", capture)
    for path in ("questions/bulk-0011", "knowledge-points"):
        assert client.get(f"/api/teacher/courses/{course_id}/" + path, params=base, headers=student["headers"]).status_code == 403


def test_material_catalog_filters_before_paging(client, db, teacher, classroom):
    chapter = db.get(Chapter, 179)
    rows = [Material(course_instance_id=chapter.course_instance_id, owner_id=teacher["id"], kind="presentation",
                     status="queued", title=f"工作区分页课件-{i}") for i in range(12)]
    db.add_all(rows)
    db.flush()
    db.add(MaterialChapter(material_id=rows[-1].id, chapter_id=chapter.id))
    db.commit()

    def get(**params):
        response = client.get(f"/api/teacher/courses/{classroom['course_id']}/materials", params={"search": "工作区分页课件",
                              "page": 2, "size": 10, "status": "converting", **params}, headers=teacher["headers"])
        assert response.status_code == 200
        return response.json()

    page = get()
    assert page["total"] == 12 and len(page["items"]) == 2
    assert page["items"][1]["chapter_ids"] == [chapter.id]
    assert "content" not in page["items"][1] and "pages" not in page["items"][1]
    assert get(kind="unassigned")["total"] == 11
    assert get(kind="pdf")["total"] == 0


def test_question_page_preview_kp_titles_and_dynamic_practice_pool_usage(client, db, teacher, classroom):
    from app.material_blocks.models import MaterialInsertedPage
    from app.models import Activity, ActivityQuestion
    from test_curriculum import another_teacher

    chapter = db.get(Chapter, 179)
    course_id = chapter.course_instance_id
    other = another_teacher(db)
    kp_a = KnowledgePoint(course_instance_id=course_id, chapter_id=chapter.id, owner_id=teacher["id"], title="变量与赋值")
    kp_b = KnowledgePoint(course_instance_id=course_id, chapter_id=chapter.id, owner_id=teacher["id"], title="数据类型")
    kp_other = KnowledgePoint(course_instance_id=course_id, chapter_id=chapter.id, owner_id=teacher["id"], title="未抽题知识点")
    mat = Material(
        course_instance_id=course_id,
        owner_id=teacher["id"],
        stable_id="dyn-mat",
        title="动态池测试课件",
        kind="pdf",
        status="ready",
        content={"pages": [{"id": 9901, "page_no": 1, "text": "变量"}]},
    )
    db.add_all([kp_a, kp_b, kp_other, mat])
    db.flush()
    db.add(MaterialChapter(material_id=mat.id, chapter_id=chapter.id))

    def add_q(qid: str, *, title: str, prompt: str, kind: str = "single_choice", status: str = "ready",
              source: dict | None = None, kps: list[KnowledgePoint] | None = None) -> Question:
        q = Question(
            id=qid,
            stable_id=qid,
            course_instance_id=course_id,
            owner_id=teacher["id"],
            title=title,
            prompt=prompt,
            kind=kind,
            status=status,
            options=["A", "B"] if kind in {"single_choice", "multiple_choice"} else [],
            samples=[{"input": "1", "output": "1"}] if kind == "python" else [],
            source=source or {},
        )
        db.add(q)
        db.flush()
        db.add(QuestionChapter(question_id=q.id, chapter_id=chapter.id))
        for kp in (kps or []):
            db.add(QuestionKnowledgePoint(question_id=q.id, knowledge_point_id=kp.id))
        return q

    q_pool = add_q("dyn-q-pool", title="变量命名基础", prompt="第一行题干\n  第二行   说明", kps=[kp_a, kp_b])
    q_bool_pool = add_q("dyn-q-bool", title="判断专项题", prompt="Python 变量无需提前声明类型。", kind="boolean", kps=[kp_b])
    q_draft = add_q("dyn-q-draft", title="草稿不入池", prompt="草稿题干", status="draft", kps=[kp_a])
    q_py = add_q("dyn-q-py", title="编程题不入客观池", prompt="输入输出", kind="python", kps=[kp_a])
    q_assess_only = add_q("dyn-q-assess-only", title="测验专用不入池", prompt="仅测验", source={"usage": "assessment"}, kps=[kp_a])
    q_in_boss = add_q("dyn-q-in-boss", title="已被测验占用", prompt="测验题干", kps=[kp_a])
    q_in_inline = add_q("dyn-q-in-inline", title="已被随堂占用", prompt="随堂题干", kps=[kp_a])
    q_idle = add_q("dyn-q-idle", title="真正闲置题", prompt="闲置题干", kps=[kp_other])

    act_pub = Activity(
        id="dyn-act-pub",
        stable_id="dyn-act-pub",
        course_instance_id=course_id,
        chapter_id=chapter.id,
        owner_id=teacher["id"],
        kind="practice",
        title="第1章动态练习（已发布）",
        content={
            "published": True,
            "practice_kind": "objective",
            "knowledge_point_ids": [kp_a.id],
            "practice_rules": {"goals": [{"knowledge_point_id": kp_a.id, "total": 1, "by_kind": {}}]},
        },
    )
    act_draft_typed = Activity(
        id="dyn-act-draft",
        stable_id="dyn-act-draft",
        course_instance_id=course_id,
        chapter_id=chapter.id,
        owner_id=teacher["id"],
        kind="practice",
        title="第1章判断专项（草稿）",
        content={
            "published": False,
            "practice_kind": "objective",
            "knowledge_point_ids": [kp_b.id],
            "practice_rules": {"goals": [{"knowledge_point_id": kp_b.id, "total": 1, "by_kind": {"boolean": 1}}]},
        },
    )
    act_other_teacher = Activity(
        id="dyn-act-private",
        stable_id="dyn-act-private",
        course_instance_id=course_id,
        chapter_id=chapter.id,
        owner_id=other["id"],
        kind="practice",
        title="他师私有动态练习",
        content={
            "published": True,
            "practice_kind": "objective",
            "knowledge_point_ids": [kp_other.id],
            "practice_rules": {"goals": [{"knowledge_point_id": kp_other.id, "total": 1, "by_kind": {}}]},
        },
    )
    act_boss = Activity(
        id="dyn-act-boss",
        stable_id="dyn-act-boss",
        course_instance_id=course_id,
        chapter_id=chapter.id,
        owner_id=teacher["id"],
        kind="assessment",
        title="第1章测验",
        content={"published": True, "required": True},
    )
    db.add_all([act_pub, act_draft_typed, act_other_teacher, act_boss])
    db.flush()
    db.add(ActivityQuestion(activity_id=act_boss.id, question_id=q_in_boss.id, order_index=0))
    db.add(
        MaterialInsertedPage(
            course_instance_id=course_id,
            material_id=mat.id,
            after_page_no=1,
            block_type="exercise",
            config={"question_ids": [q_in_inline.id]},
        )
    )
    db.commit()

    def get_page(**params):
        res = client.get(
            f"/api/teacher/courses/{course_id}/questions",
            params={"page": 1, "size": 100, **params},
            headers=teacher["headers"],
        )
        assert res.status_code == 200, res.text
        return {item["id"]: item for item in res.json()["items"]}

    all_rows = get_page()
    # 1) Stem preview normalization & KP titles
    assert all_rows[q_pool.id]["prompt_preview"] == "第一行题干 第二行 说明"
    assert all_rows[q_pool.id]["knowledge_point_titles"] == ["变量与赋值", "数据类型"]

    # 2) Dynamic practice pool membership (matches kp_a -> act_pub, NOT act_draft_typed which only wants boolean)
    assert all_rows[q_pool.id]["used_in_dynamic_practice"] is True
    assert all_rows[q_pool.id]["dynamic_practice_count"] == 1
    assert all_rows[q_pool.id]["used_in_practice"] is False
    assert all_rows[q_pool.id]["usages"] == [
        {
            "kind": "dynamic_practice",
            "id": act_pub.id,
            "title": act_pub.title,
            "chapter_id": chapter.id,
            "material_id": None,
            "after_page_no": None,
        }
    ]
    # Boolean question matches kp_b draft typed goal
    assert all_rows[q_bool_pool.id]["used_in_dynamic_practice"] is True
    assert all_rows[q_bool_pool.id]["dynamic_practice_count"] == 1
    assert all_rows[q_bool_pool.id]["usages"][0]["id"] == act_draft_typed.id

    # Non-eligible & mutually excluded questions are NOT marked as dynamic practice pool
    for q in (q_draft, q_py, q_assess_only, q_in_boss, q_in_inline, q_idle):
        assert all_rows[q.id]["used_in_dynamic_practice"] is False
        assert all_rows[q.id]["dynamic_practice_count"] == 0
    assert all_rows[q_in_boss.id]["used_in_assessment"] is True
    assert all_rows[q_in_inline.id]["used_in_inserted_page"] is True

    # 3) usage_state=used / unused stays consistent with dynamic practice pool
    used_rows = get_page(usage_state="used")
    unused_rows = get_page(usage_state="unused")
    for q in (q_pool, q_bool_pool, q_in_boss, q_in_inline):
        assert q.id in used_rows
        assert q.id not in unused_rows
    for q in (q_draft, q_py, q_assess_only, q_idle):
        assert q.id not in used_rows
        assert q.id in unused_rows


def test_question_page_prompt_plain_and_preview_strip_markdown_cleanly(client, db, teacher, classroom):
    chapter = db.get(Chapter, 179)
    course_id = chapter.course_instance_id

    long_md_prompt = (
        "### 任务说明\n"
        "请编写一个**多语言问候转换器**程序，从标准输入读取两行：第一行为语言代码（`zh`、`en` 或 `fr`），"
        "第二行为用户姓名 `<name>`。请__严格按以下格式__输出对应问候语，注意保留 `<name>` 与标点符号，避免多余空格：\n"
        "- 当语言代码为 `zh` 时，输出 `你好, <name>!`\n"
        "- 当语言代码为 `en` 时，输出 `Hi, <name>!`\n"
        "* 当语言代码为 `fr` 时，输出 `Bonjour, <name>!`\n\n"
        "示例参考：\n"
        "```python\n"
        "# 示例代码保留注释与运算符\n"
        "print(2 ** 3)\n"
        "```\n"
        "补全 `____` 与 `__name__` 时请保持原样。"
    )
    huge_prompt = "\n".join(f"- 第 {i} 条说明：输入 `<name>` 后输出 `Hello, <name>!`" for i in range(1, 80))

    q_greet = Question(
        id="md-q-greeting",
        stable_id="md-q-greeting",
        course_instance_id=course_id,
        owner_id=teacher["id"],
        title="多语言问候转换器",
        prompt=long_md_prompt,
        kind="python",
        status="ready",
        samples=[{"input": "en\nAlice", "output": "Hi, Alice!"}],
        source={"difficulty": "易"},
    )
    q_huge = Question(
        id="md-q-huge",
        stable_id="md-q-huge",
        course_instance_id=course_id,
        owner_id=teacher["id"],
        title="超长题干上限验证",
        prompt=huge_prompt,
        kind="python",
        status="ready",
        samples=[{"input": "1", "output": "1"}],
        source={"difficulty": "中"},
    )
    db.add_all([q_greet, q_huge])
    db.flush()
    db.add_all([
        QuestionChapter(question_id=q_greet.id, chapter_id=chapter.id),
        QuestionChapter(question_id=q_huge.id, chapter_id=chapter.id),
    ])
    db.commit()

    res = client.get(
        f"/api/teacher/courses/{course_id}/questions",
        params={"page": 1, "size": 100, "search": "多语言问候转换器"},
        headers=teacher["headers"],
    )
    assert res.status_code == 200, res.text
    items = {item["id"]: item for item in res.json()["items"]}
    row = items[q_greet.id]

    preview = row["prompt_preview"]
    plain = row["prompt_plain"]

    # Single-line preview has no raw Markdown fences, stray backticks, bold markers, or list dashes
    assert "\n" not in preview
    assert len(preview) <= 160
    assert "`" not in preview
    assert "```" not in preview
    assert "**" not in preview
    assert "- " not in preview
    assert "<name>" in preview

    # Full plain text preserves line breaks, bullet points, <name>, code content, and all 3 outputs
    assert "`" not in plain
    assert "```" not in plain
    assert "**多语言问候转换器**" not in plain
    assert "__严格按以下格式__" not in plain
    assert "多语言问候转换器" in plain
    assert "严格按以下格式" in plain
    assert "\n• 当语言代码为 zh 时，输出 你好, <name>!" in plain
    assert "\n• 当语言代码为 en 时，输出 Hi, <name>!" in plain
    assert "\n• 当语言代码为 fr 时，输出 Bonjour, <name>!" in plain
    assert "\n# 示例代码保留注释与运算符\nprint(2 ** 3)\n" in plain
    assert "____" in plain
    assert "__name__" in plain
    assert not any(line.lstrip().startswith(("- ", "* ")) for line in plain.splitlines())

    # Huge prompt respects 1200-char safe cap without leaking backticks or broken <placeholder
    res_huge = client.get(
        f"/api/teacher/courses/{course_id}/questions",
        params={"page": 1, "size": 100, "search": "超长题干上限验证"},
        headers=teacher["headers"],
    )
    assert res_huge.status_code == 200, res_huge.text
    huge_row = {item["id"]: item for item in res_huge.json()["items"]}[q_huge.id]
    assert len(huge_row["prompt_plain"]) <= 1200
    assert huge_row["prompt_plain"].endswith("…")
    assert "`" not in huge_row["prompt_plain"]
    assert huge_row["prompt_plain"].rfind("<") <= huge_row["prompt_plain"].rfind(">")

    # Chapter candidates also strip raw Markdown from prompt_preview
    cands = client.get(
        f"/api/teacher/courses/{course_id}/chapters/{chapter.id}/question-candidates",
        headers=teacher["headers"],
    )
    assert cands.status_code == 200, cands.text
    cand_row = {item["id"]: item for item in cands.json()}[q_greet.id]
    assert "`" not in cand_row["prompt_preview"]
    assert "- " not in cand_row["prompt_preview"]
    assert "<name>" in cand_row["prompt_preview"]
