"""Phase 1 tests for Course Studio pure engine DAG, DB models, job queue, and API scoping."""

from __future__ import annotations

import io
import warnings
import zipfile
from typing import Any

import pytest
from fastapi import HTTPException
from openpyxl import load_workbook

from app import course_studio
from app.auth import hash_password, issue
from app.course_studio import adapter, jobs
from app.course_studio.engine import exams, exercises, export, knowledge, ooxml, pacing, text_utils
from app.course_studio.models import CourseStudioExam, CourseStudioJob
from app.models import Material, Question, User, now
from app.narration.models import PageContent


def _zip_names(payload: bytes) -> set[str]:
    with zipfile.ZipFile(io.BytesIO(payload)) as zf:
        return set(zf.namelist())


def test_ooxml_text_utils_and_export() -> None:
    docx_bytes = ooxml.build_docx_zip([ooxml.docx_paragraph("Hello", "Title")])
    assert {"[Content_Types].xml", "word/document.xml", "word/styles.xml"} <= _zip_names(docx_bytes)

    xlsx_bytes = ooxml.build_xlsx([["列A", "列B"], ["值1", "值2"]], sheet_name="测试", header_fill="D9EAD3")
    assert {"[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"} <= _zip_names(xlsx_bytes)
    with warnings.catch_warnings():
        warnings.simplefilter("error", UserWarning)
        book = load_workbook(io.BytesIO(xlsx_bytes))
        assert "Normal" in book.named_styles
        assert book["测试"]["A2"].value == "值1"
        book.close()

    assert text_utils.format_page_ranges([1, 2, 3, 5]) == "1-3, 5"
    assert text_utils.clean_script("[Slide 2 - 标题]\n大家好，今天我们开始。\n这里[pause]讲循环。") == "这里[停顿]讲循环。"
    assert text_utils.extract_json_payload("```json\n{\"ok\": true}\n```") == {"ok": True}

    assert set(export.EXPORT_KINDS) == {"source", "script"}
    pages = [export.ExportPage(index=1, topic="变量", text="先定义变量。[停顿]再赋值。")]
    md = export.build_markdown("Python 基础", pages, kind="script")
    assert "[停顿]" not in md
    assert "先定义变量。再赋值。" in md
    doc = export.build_docx("Python 基础", pages, kind="source")
    assert "word/document.xml" in _zip_names(doc)


def test_pacing_calculations_and_styles() -> None:
    assert pacing.count_spoken_chars("Python 支持 RGB 和 1024。[停顿]") == 6
    assert pacing.classify_slide(1, 5, "第一章 Python 入门\n授课教师：张老师") == "cover"
    assert pacing.classify_slide(2, 5, "目录\n1.1 变量\n1.2 循环") == "toc"
    assert pacing.classify_slide(5, 5, "谢谢观看") == "ending"

    pages = [
        {"page_no": 1, "raw_text": "1.1 变量定义\n变量是存储数据的名字。" * 6},
        {"page_no": 2, "raw_text": "1.2 条件判断\nif 语句用于分支控制。" * 6},
    ]
    budgets = pacing.budget_for_pages(pages, section_minutes=10.0, chapter_minutes=90.0)
    assert budgets[1]["section"] == "1.1"
    assert budgets[2]["section"] == "1.2"
    assert budgets[1]["char_budget"] >= pacing.MIN_PAGE_BUDGET
    assert "节奏紧凑" in pacing.build_style_hint("concise", "")


def test_knowledge_extraction_and_exports() -> None:
    pages = [
        {"page_no": 1, "text": "第一章 导论", "raw_text": "第一章 导论"},
        {"page_no": 2, "text": "1.1 变量与类型\n变量用于绑定对象。", "raw_text": "1.1 变量与类型\n变量用于绑定对象。"},
        {"page_no": 3, "text": "1.1 变量与类型\n常见类型有 int、str。", "raw_text": "1.1 变量与类型\n常见类型有 int、str。"},
    ]
    sections = knowledge.sections_from_pages(pages)
    assert sections[0]["number"] == "1.1"

    class FakeLLM:
        model = "fake-model"

        def chat_json(self, messages: list[dict[str, Any]], **_: Any) -> tuple[dict[str, Any], dict[str, int]]:
            return (
                {
                    "sections": [
                        {
                            "section": "1.1",
                            "points": [{"name": "变量绑定与基本类型", "pages": [2, 3], "brief": "理解变量引用与基础类型"}],
                        }
                    ]
                },
                {"prompt_tokens": 10},
            )

    res = knowledge.extract_knowledge_points(pages, FakeLLM())  # type: ignore[arg-type]
    assert res["points"] == 1
    chapters_payload = [{"title": "第一章", "sections": res["sections"]}]
    assert {"content.xml", "content.json"} <= _zip_names(knowledge.export_knowledge_xmind("课程", chapters_payload))
    assert "xl/worksheets/sheet1.xml" in _zip_names(knowledge.export_knowledge_xlsx("课程", chapters_payload))
    assert "word/document.xml" in _zip_names(knowledge.export_knowledge_docx("课程", chapters_payload))


def test_outline_quoted_section_and_pdf_radicals() -> None:
    sections = knowledge.sections_from_pages([{"text": text} for text in (
        "3.1、认识数字", "3.2、“0”和“1”的思维", "内容", "3.3、⽂本与分⽀", "示例",
    )])
    assert [(s["title"], s["pages"]) for s in sections] == [
        ("认识数字", [1]), ("“0”和“1”的思维", [2, 3]), ("文本与分支", [4, 5])
    ]
    assert knowledge.headings('• 3.2 "a"') == []


def test_bullet_float_literal_and_stray_section_number_are_ignored() -> None:
    float_slide = (
        "数字类型\n"
        "• Python语言包括四种数字类型\n"
        "•整数 int\n"
        "• 1\n"
        "•浮点数（小数）float\n"
        "• 1.1\n"
        "•复数 complex\n"
        "• 1 + 2j\n"
        "•布尔值 bool\n"
        "• True, False"
    )
    assert knowledge.headings(float_slide) == []
    assert pacing.SECTION_RE.search(float_slide) is None

    # Genuine TOC bullets with titles and non-bullet stacked headings still work.
    assert knowledge.headings("• 3.1 认识“0”和“1”") == [("3.1", "认识“0”和“1”")]
    assert knowledge.headings("3.3\n数值信息表示及计算") == [("3.3", "数值信息表示及计算")]

    # Stray out-of-chapter decimal heading sandwiched inside Chapter 3 is filtered out.
    deck = [
        (2, "• 3.1 认识“0”和“1”\n• 3.3 数值信息表示及计算\n• 3.4 文字信息表示及计算"),
        (3, "3.1 认识“0”和“1”\n二进制基础"),
        (26, "3.3 数值信息表示及计算\n数字与运算"),
        (31, float_slide),
        (35, "1.1 杂项示例\n普通例子"),
        (47, "random库的使用\n引入第三方库"),
        (52, "3.4 文字信息表示及计算\n字符编码"),
    ]
    sections = knowledge.outline(deck)
    assert [(s["number"], s["title"]) for s in sections] == [
        ("3.1", "认识“0”和“1”"),
        ("3.3", "数值信息表示及计算"),
        ("3.4", "文字信息表示及计算"),
    ]
    sec33 = next(s for s in sections if s["number"] == "3.3")
    assert 31 in sec33["pages"] and 47 in sec33["pages"]


def test_chapter_toc_ignores_nested_subnumbering_and_strips_point_prefixes() -> None:
    from types import SimpleNamespace

    ch8_deck = [
        (1, "第八章图形化用户界面"),
        (2, "目录\n• 8.1、图形化用户界面介绍\n• 8.2、主窗体和控件设计"),
        (3, "8.1、图形化用户界面介绍\nGUI界面"),
        (7, "8.2、主窗体和控件设计\n根窗体"),
        (23, "1.1 标签（Label）\n标签用于呈现文本信息"),
        (27, "1.2 文本框\n多行文本"),
        (29, "1.3 输入框\n单行文本输入"),
        (30, "2 按钮\n按钮绑定命令"),
        (38, "3 单选按钮\n单选控件"),
    ]
    sections = knowledge.outline(ch8_deck)
    assert [(s["number"], s["title"]) for s in sections] == [
        ("8.1", "图形化用户界面介绍"),
        ("8.2", "主窗体和控件设计"),
    ]
    sec82 = next(s for s in sections if s["number"] == "8.2")
    assert {7, 23, 27, 29, 30, 38} <= set(sec82["pages"])

    slides = [SimpleNamespace(index=no, raw_text=text, section="") for no, text in ch8_deck]
    groups = pacing.assign_sections(slides, level=2)
    assert [sec for sec, _ in groups if sec != pacing.UNLABELED_SECTION] == ["8.1", "8.2"]

    parsed = knowledge.parse_points(
        {
            "sections": [
                {
                    "section": "8.2",
                    "points": [
                        {"name": "1.1 标签控件用法", "pages": [23], "brief": "标签呈现文本"},
                        {"name": "0和1的思维", "pages": [7], "brief": "保留非序号开头的正常数字"},
                    ],
                }
            ]
        },
        sections,
        {no for no, _ in ch8_deck},
    )
    sec82_pts = next(s["points"] for s in parsed if s["number"] == "8.2")
    assert [p["title"] for p in sec82_pts] == ["标签控件用法", "0和1的思维"]


def test_knowledge_sections_follow_unambiguous_pages_after_merging() -> None:
    outline = [
        {"number": "8.1", "title": "图形化用户界面介绍", "pages": [3, 4, 5, 6]},
        {"number": "8.2", "title": "主窗体和控件设计", "pages": [7, 8, 9, 10]},
    ]
    parsed = knowledge.parse_points([
        {"section": "8.1", "points": [
            {"name": "图形化编程步骤", "pages": [8]},
            {"name": "界面设计", "pages": [8]},
            {"name": "目录提及", "pages": []},
            {"name": "跨节示例", "pages": [8, 2]},
        ]},
        {"section": "未知分组", "points": [{"name": "主窗体布局", "pages": [9, 10]}]},
        {"section": "8.2", "points": [{"name": "界面设计", "pages": [5]}]},
    ], outline, set(range(1, 11)))
    assert [(p["title"], p["pages"]) for p in parsed[0]["points"]] == [
        ("界面设计", [5, 8]), ("目录提及", []), ("跨节示例", [2, 8]),
    ]
    assert [p["title"] for p in parsed[1]["points"]] == ["图形化编程步骤", "主窗体布局"]


def test_exercises_single_blank_and_xuexitong_exports() -> None:
    assert exercises.is_single_blank_fill("Python 中定义函数的关键字是 ____。", "def")
    assert not exercises.is_single_blank_fill("Python 中 ____ 和 ____ 是容器。", ["列表", "字典"])
    assert not exercises.is_single_blank_fill("Python 中定义函数的关键字是 ____。", "def；function")
    assert not exercises.is_single_blank_fill("Python 中定义函数的关键字是什么？", "def")

    raw_reply = {
        "questions": [
            {"type": "blank", "question": "使用 ____ 关键字定义函数。", "answer": "def", "page_number": 2, "explanation": "def 定义函数。"},
            {"type": "blank", "question": "____ 和 ____ 都是序列。", "answer": ["list", "tuple"], "page_number": 2, "explanation": "多空应过滤。"},
        ],
        "summary": "函数基础",
    }
    good, summary, rejected = exercises.parse_questions(raw_reply, "fill_blank", {2}, single_blank_only=True)
    assert summary == "函数基础"
    assert len(good) == 1
    assert good[0]["question"] == "使用 ____ 关键字定义函数。"
    assert good[0]["answer"] == ["def"]
    assert len(rejected) == 1

    sample_qs = [
        {
            "id": "q1",
            "type": "single",
            "question": "哪个关键字用于定义函数？",
            "options": {"a": "def", "b": "func", "c": "lambda", "d": "class"},
            "answer": "a",
            "explanation": "使用 def 定义命名函数。",
            "knowledge_points": ["函数定义"],
            "page": 2,
        },
        *good,
    ]
    check = exercises.validate_xuexitong_export(sample_qs)
    assert check["ok"], check
    assert "xl/worksheets/sheet1.xml" in _zip_names(exercises.export_xuexitong_xlsx(sample_qs, "第一章"))
    assert "xl/worksheets/sheet1.xml" in _zip_names(exercises.export_exercises_xlsx(sample_qs))
    txt = exercises.export_xuexitong_txt(sample_qs)
    assert "1.【单选题】" in txt and "2.【填空题】" in txt


def test_exercise_self_contained_validation_and_auto_retry() -> None:
    # Missing instruction sequences, dangling references, and external figures are rejected
    assert exercises.check_stem_self_contained("执行以下指令序列后，最终寄存器值为多少？") is not None
    assert exercises.check_stem_self_contained("根据上述指令序列，输出结果是什么？") is not None
    assert exercises.check_stem_self_contained("如下图所示的流程图执行完毕后，结果是？") is not None
    assert exercises.check_stem_self_contained("根据下表数据，哪一项复杂度最低？") is not None

    # Complete stems with embedded code, inline instructions, or normal conceptual wording pass
    assert exercises.check_stem_self_contained("执行以下代码后，输出结果是？\nx = [1, 2]\nx.append(3)\nprint(len(x))") is None
    assert exercises.check_stem_self_contained("执行以下指令序列：1. 置x=0；2. x+=5；最终x的值为？") is None
    assert exercises.check_stem_self_contained("下列关于 Python 列表中切片操作的说法正确的是？") is None

    # Auto-retry feeds rejection reason back and fills remaining count
    calls: list[list[dict]] = []

    class StubLLM:
        def chat_json(self, messages, **kwargs):
            calls.append(messages)
            if len(calls) == 1:
                return {
                    "questions": [
                        {
                            "type": "single",
                            "question": "执行以下指令序列后，最终输出是什么？",
                            "options": {"a": "1", "b": "2", "c": "3", "d": "4"},
                            "answer": "a",
                            "difficulty": "中",
                            "explanation": "因为缺少指令序列，本题应该被残题自检自动拦截并触发重试。",
                            "page_number": 1,
                        },
                        {
                            "type": "single",
                            "question": "执行以下代码后输出是什么？\na = [1, 2]\nb = a\nb.append(3)\nprint(len(a))",
                            "options": {"a": "2", "b": "3", "c": "4", "d": "报错"},
                            "answer": "b",
                            "difficulty": "中",
                            "explanation": "b = a 是引用赋值，两者指向同一列表对象，b.append(3) 会修改原列表，因此 len(a) 为 3。",
                            "page_number": 1,
                        },
                    ],
                    "summary": "列表引用",
                }, {}
            return {
                "questions": [
                    {
                        "type": "single",
                        "question": "表达式 7 // 2 的计算结果是？",
                        "options": {"a": "3", "b": "3.5", "c": "4", "d": "1"},
                        "answer": "a",
                        "difficulty": "易",
                        "explanation": "// 是整除运算符，7 除以 2 向下取整为 3，3.5 是普通除法 / 的结果，1 是取余 % 的结果。",
                        "page_number": 1,
                    }
                ],
                "summary": "运算符",
            }, {}

    res = exercises.generate_exercises_from_pages(
        [{"page_no": 1, "text": "Python 列表引用赋值与整除运算 // 示例。"}],
        StubLLM(),  # type: ignore[arg-type]
        counts={"single": 2},
        difficulty="challenging",
    )
    assert len(calls) == 2
    assert "综合拔高" in calls[0][1]["content"]
    assert "指令序列" in calls[1][-1]["content"]
    assert len(res["questions"]) == 2
    assert res["questions"][0]["difficulty"] == "中"
    assert all("指令序列" not in q["question"] for q in res["questions"])

    # Pre-export validator flags legacy incomplete stems and overly short explanations
    check = exercises.validate_xuexitong_export(
        [
            {
                "type": "single",
                "question": "执行以下指令序列后，最终结果是？",
                "options": {"a": "1", "b": "2", "c": "3", "d": "4"},
                "answer": "a",
                "explanation": "选A",
            }
        ]
    )
    assert any("可能不完整" in w for w in check["warnings"])
    assert any("解析偏简略" in w for w in check["warnings"])


def test_exercise_blocks_monologue_contradiction_and_wrong_python_output() -> None:
    # 1. Exact real-world failure: model writes scratchpad self-correction inside explanation
    _, reason_mono = exercises.normalize_question(
        {
            "type": "judge",
            "question": "在Python中，执行以下代码后，输出结果是 'ytho'。\n\ns = \"= python= \"\nprint(s.strip(\" =np\"))",
            "options": {"a": "正确", "b": "错误"},
            "answer": "a",
            "explanation": "左端删除 '=' 后但材料中例子输出是 'ytho'，我仔细看材料后确认最终输出 'ytho' 正确。",
            "page_number": 1,
        },
        "true_false",
        {1},
    )
    assert "自言自语" in reason_mono

    # 2. Exact real-world failure: x = 2025, x // 100 % 10 == 0 is True, yet answer marked False ("b")
    _, reason_expr = exercises.normalize_question(
        {
            "type": "judge",
            "question": "在Python中，已知整数 x = 2025，表达式 x // 100 % 10 的值为 0。",
            "options": {"a": "正确", "b": "错误"},
            "answer": "b",
            "explanation": "2025 除以 100 整除得 20，再对 10 取余得 0。",
            "page_number": 1,
        },
        "true_false",
        {1},
    )
    assert "实际运行结果" in reason_expr

    # 3. Exact real-world failure: Python snippet prints 6, yet marked answer option is "10"
    _, reason_code = exercises.normalize_question(
        {
            "type": "single",
            "question": "在Python中执行以下代码，输出结果是（ ）。\na = 5\nb = 2\nc = a // b + a % b * b ** 2\nprint(c)",
            "options": {"a": "10", "b": "5", "c": "7", "d": "8"},
            "answer": "a",
            "explanation": "先算幂运算 b ** 2 得 4，再算整除和取余。",
            "page_number": 1,
        },
        "single",
        {1},
    )
    assert "实际运行结果" in reason_code and "6" in reason_code

    # 4. Contradiction between judge answer and explanation conclusion (without Python execution)
    _, reason_contra = exercises.normalize_question(
        {
            "type": "judge",
            "question": "Python 中元组创建后支持原地修改元素。",
            "options": {"a": "正确", "b": "错误"},
            "answer": "a",
            "explanation": "元组属于不可变序列，创建后无法修改内部元素，因此该说法错误。",
            "page_number": 1,
        },
        "true_false",
        {1},
    )
    assert "矛盾" in reason_contra

    # 5. Clean self-consistent questions with internal `reasoning` pass and strip `reasoning`
    ok_q, ok_reason = exercises.normalize_question(
        {
            "reasoning": "2025 // 100 = 20, 20 % 10 = 0，与题干说法一致，因此答案为 a。",
            "type": "judge",
            "question": "在Python中，已知整数 x = 2025，表达式 x // 100 % 10 的值为 0。",
            "options": {"a": "正确", "b": "错误"},
            "answer": "a",
            "difficulty": "中",
            "explanation": "// 与 % 同优先级按从左到右结合：2025 // 100 得 20，再计算 20 % 10 得 0，因此该说法正确。",
            "page_number": 1,
        },
        "true_false",
        {1},
    )
    assert ok_reason == "" and ok_q is not None
    assert "reasoning" not in ok_q
    assert ok_q["answer"] == "a"

    ok_strip, ok_strip_reason = exercises.normalize_question(
        {
            "type": "judge",
            "question": "在Python中，执行以下代码后，输出结果是 'ytho'。\n\ns = \"= python= \"\nprint(s.strip(\" =np\"))",
            "options": {"a": "正确", "b": "错误"},
            "answer": "a",
            "difficulty": "中",
            "explanation": "strip(' =np') 会从字符串两端持续移除属于集合 {' ', '=', 'n', 'p'} 的字符：左端依次去掉 '='、空格、'p' 后遇到 'y' 停止；右端依次去掉空格、'='、'n' 后遇到 'o' 停止，最终得到 'ytho'。",
            "page_number": 1,
        },
        "true_false",
        {1},
    )
    assert ok_strip_reason == "" and ok_strip is not None

    # 6. Pre-export validator flags legacy wrong-answer & monologue questions in existing bank
    audit = exercises.validate_xuexitong_export(
        [
            {
                "type": "true_false",
                "question": "在Python中，已知整数 x = 2025，表达式 x // 100 % 10 的值为 0。",
                "options": {"a": "正确", "b": "错误"},
                "answer": "b",
                "explanation": "我设置 answer 为 b 是错误的。需要修正：答案为 a。",
            }
        ]
    )
    assert any("解析异常" in w for w in audit["warnings"])
    assert any("答案疑有误" in w for w in audit["warnings"])


def test_exercise_prunes_monotonous_templates_and_generates_diverse_titles() -> None:
    from app.course_studio import exercise_store

    # 1. Opening template skeleton collapses boilerplate clones regardless of literal values
    k1 = exercises.opening_template_key("在Python中，执行以下代码后，输出结果是 3。\nprint(1 + 2)")
    k2 = exercises.opening_template_key("在Python中，执行以下代码后，输出结果是 'ytho'。\nprint('ytho')")
    k3 = exercises.opening_template_key("在Python中，执行以下代码后，输出结果是 <class 'str'>。\nprint(type('a'))")
    k4 = exercises.opening_template_key("在Python中，字符串属于不可变序列，无法通过下标原地修改字符。")
    assert k1 == k2 == k3 and k1 != k4

    # 2. Batch of 6 all using the same boilerplate gets capped to 2 and triggers angle-diverse retry
    calls: list[list[dict]] = []

    class MonotonousThenDiverseLLM:
        def chat_json(self, messages, **kwargs):
            calls.append(messages)
            if len(calls) == 1:
                return {
                    "questions": [
                        {
                            "title": f"代码输出题{i}",
                            "type": "judge",
                            "question": f"在Python中，执行以下代码后，输出结果是 {i}。\nprint({i})",
                            "options": {"a": "正确", "b": "错误"},
                            "answer": "a",
                            "difficulty": "易",
                            "explanation": f"print({i}) 直接向标准输出打印整数 {i}，结果与题干一致。",
                            "page_number": 1,
                        }
                        for i in range(1, 7)
                    ],
                    "summary": "输出",
                }, {}
            return {
                "questions": [
                    {
                        "title": "字符串不可变性辨析",
                        "type": "judge",
                        "question": "在Python中，可以直接执行 s[0] = 'A' 原地修改字符串的第一个字符。",
                        "options": {"a": "正确", "b": "错误"},
                        "answer": "b",
                        "difficulty": "中",
                        "explanation": "Python 字符串是不可变对象，尝试按索引赋值会抛出 TypeError，需通过拼接或切片生成新字符串。",
                        "page_number": 1,
                    },
                    {
                        "title": "split() 默认与空格参数差异",
                        "type": "judge",
                        "question": "对含连续多个空格的字符串，s.split() 与 s.split(' ') 的切分结果完全相同。",
                        "options": {"a": "正确", "b": "错误"},
                        "answer": "b",
                        "difficulty": "中",
                        "explanation": "无参 split() 会折叠连续空白并忽略首尾空格，而 split(' ') 每次遇到单个空格都切分，会产生空字符串元素。",
                        "page_number": 1,
                    },
                ],
                "summary": "字符串",
            }, {}

    res = exercises.generate_exercises_from_pages(
        [{"page_no": 1, "text": "Python print 输出、字符串不可变性与 split() 切分差异。"}],
        MonotonousThenDiverseLLM(),  # type: ignore[arg-type]
        counts={"true_false": 4},
    )
    assert len(calls) == 2
    assert "句式雷同" in calls[1][-1]["content"]
    assert len(res["questions"]) == 4
    # At most 2 boilerplate clones kept, replaced by concept & comparison questions
    clones = [q for q in res["questions"] if exercises.opening_template_key(q["question"]) == k1]
    assert len(clones) == 2

    # 3. Title resolution prefers descriptive model title, and adds code preview fallback for generic leads
    p_named = exercise_store.convert_generated_to_reborn(
        {
            "title": "strip() 两端字符集去除",
            "type": "true_false",
            "question": "在Python中，执行以下代码后，输出结果是 'ytho'。\ns = '= python= '\nprint(s.strip(' =np'))",
            "answer": "a",
        },
        stable_id="q-named",
        chapter_id=1,
        knowledge_point_ids=[],
        source={},
    )
    assert p_named is not None and p_named["title"] == "strip() 两端字符集去除"

    p_fallback = exercise_store.convert_generated_to_reborn(
        {
            "type": "true_false",
            "question": "在Python中，执行以下代码后，输出结果是 3。\nx = [1, 2, 3]\nprint(len(x))",
            "answer": "a",
        },
        stable_id="q-fb",
        chapter_id=1,
        knowledge_point_ids=[],
        source={},
    )
    assert p_fallback is not None and "len(x)" in p_fallback["title"]


def test_exercise_near_duplicate_detection_and_avoid_prioritization() -> None:
    # Near-duplicate fill/boolean/single rewordings are caught
    assert exercises.is_near_duplicate_stem(
        "程序对输入数据进行计算产生输出结果的过程称为____。",
        "程序对输入数据进行计算并产生输出结果的过程称为____。",
        same_kind=True,
    )
    assert exercises.is_near_duplicate_stem(
        "在Python中，注释以“#”号开头，会被计算机执行。",
        "Python中的注释以“#”号开头，并且会被计算机执行。",
        same_kind=True,
    )
    # Blatant cross-kind sentence copy-paste is caught
    assert exercises.is_near_duplicate_stem(
        "在Python中，使用random.randint(0,20)获取数据属于____输入方式。",
        "在Python中，使用 random.randint(0,20) 获取数据属于哪种输入方式？（ ）",
        same_kind=False,
    )
    # Distinct code operators/numbers/identifiers are NOT falsely blocked
    assert not exercises.is_near_duplicate_stem(
        "在Python中，表达式 7 // 2 的值是？",
        "在Python中，表达式 7 % 2 的值是？",
        same_kind=True,
    )
    assert not exercises.is_near_duplicate_stem(
        "Python内置函数 len() 的主要作用是什么？",
        "Python内置函数 ord() 的主要作用是什么？",
        same_kind=True,
    )
    # Opposite polarity questions are NOT falsely blocked
    assert not exercises.is_near_duplicate_stem(
        "Python语言的特点包括（ ）。",
        "Python语言的特点不包括（ ）。",
        same_kind=True,
    )

    # Smart avoid list prioritizes current-batch KPs + same kind + newest stems even beyond 40 items
    entries = [
        {"stem": f"早期无关知识点题目 {i}", "kind": "fill_blank", "points": ["其他知识点"]}
        for i in range(55)
    ]
    entries.append({"stem": "目标知识点最新单选题", "kind": "single", "points": ["变量与命名"]})
    entries.append({"stem": "目标知识点最新判断题", "kind": "true_false", "points": ["变量与命名"]})
    picked = exercises._select_avoid_stems(entries, kind="single", batch_points=["变量与命名"], limit=10)
    assert picked[0] == "目标知识点最新单选题"
    assert picked[1] == "目标知识点最新判断题"
    assert len(picked) == 10


def test_exams_ab_generation_patching_and_zip_export() -> None:
    pool = [
        {
            "id": f"q{i}",
            "chapter": "第1章" if i <= 4 else "第2章",
            "type": "single" if i <= 6 else "true_false",
            "question": f"测试题目 {i}：关于 Python 语法的描述正确的是？",
            "options": {"a": "选项A", "b": "选项B", "c": "选项C", "d": "选项D"} if i <= 6 else {"a": "正确", "b": "错误"},
            "answer": "a",
            "explanation": "解析内容。",
            "knowledge_points": [f"知识点{(i % 3) + 1}"],
            "page": i,
            "reviewed": True,
        }
        for i in range(1, 11)
    ]
    blueprint_sections = [{"type": "single", "count": 2, "scoreEach": 25}, {"type": "true_false", "count": 2, "scoreEach": 25}]
    gaps = exams.compute_gaps(pool, blueprint_sections, ["第1章", "第2章"], ab_mode=True, max_overlap_rate=0.0)
    assert gaps["ok"] is True

    exam = exams.generate_exam_variants(
        pool,
        title="期中测试",
        chapters=["第1章", "第2章"],
        sections=blueprint_sections,
        ab_mode=True,
        max_overlap_rate=0.0,
        seed=42,
    )
    assert exam["stats"]["overlapCount"] == 0
    assert exam["totalScore"] == 100

    first_uid = exam["variants"]["A"]["questions"][0]["uid"]
    cands = exams.find_candidates(exam, "A", first_uid, pool)
    assert cands
    patched = exams.apply_exam_patch(
        exam,
        {"action": "replace", "variant": "A", "uid": first_uid, "candidateId": cands[0]["id"]},
        pool,
    )
    assert patched["variants"]["A"]["questions"][0]["sourceId"] == cands[0]["id"]

    archive_names = _zip_names(exams.export_exam_zip(exam))
    assert "期中测试-A卷-学生卷.docx" in archive_names
    assert "期中测试-B卷-答案解析卷.docx" in archive_names
    assert "期中测试-命题双向细目表.xlsx" in archive_names


def test_job_detail_resolves_only_visible_outputs_in_generation_order(client, db, teacher, student, classroom, admin_account) -> None:
    course_id = classroom["course_id"]
    other_id = client.post("/api/teacher/courses", headers=teacher["headers"], json={"name": "其他课程"}).json()["id"]
    other_teacher = User(student_id="56637818393", name="其他教师", role="teacher", password_hash=hash_password("fixture-password"))
    db.add(other_teacher)
    db.flush()
    for key, instance, owner in [("z", course_id, teacher["id"]), ("a", course_id, None), ("deleted", course_id, teacher["id"]),
                                 ("other", other_id, teacher["id"]), ("private", course_id, other_teacher.id)]:
        db.add(Question(id=key, course_instance_id=instance, owner_id=owner, title=f"{key} 题", kind="boolean", prompt="合成题",
                        deleted_at=now() if key == "deleted" else None))
    result = {"question_ids": ["z", "missing", "other", "deleted", "a", "private"]}
    job = CourseStudioJob(course_instance_id=course_id, kind="exercises_generate", status="failed",
                          scope_key="test-question-detail", progress={"done": 1, "total": 2}, result=result)
    db.add(job)
    db.commit()
    base = f"/api/teacher/courses/{course_id}/course-studio/jobs"
    url = f"{base}/{job.id}"
    snapshot = client.get(base, headers=teacher["headers"]).json()["jobs"][0]
    assert "output_questions" not in snapshot
    outputs = [{"id":"z", "title":"z 题"}, {"id":"a", "title":"a 题"}]
    assert client.get(url, headers=teacher["headers"]).json() == {**snapshot, "output_questions": outputs}
    assert client.get(url, headers=admin_account["headers"]).json()["output_questions"] == [*outputs, {"id":"private", "title":"private 题"}]
    assert client.get(f"/api/teacher/courses/{other_id}/course-studio/jobs/{job.id}", headers=admin_account["headers"]).status_code == 404
    assert client.get(url, headers=student["headers"]).status_code == 403
    other_headers = {"Authorization": "Bearer " + issue(db, other_teacher)["access_token"]}
    assert client.get(url, headers=other_headers).status_code == 403


def test_course_studio_jobs_api_isolation_lifecycle_and_adapter(client, db, teacher, student, classroom) -> None:
    instance_id = db.info["fixture_course_instance_id"]

    # Auth & isolation checks
    assert client.get(f"/api/teacher/courses/{instance_id}/course-studio/jobs").status_code == 401
    assert client.get(f"/api/teacher/courses/{instance_id}/course-studio/jobs", headers=student["headers"]).status_code == 403

    other_teacher = User(
        student_id="1999999999999",
        name="其他教师",
        role="teacher",
        password_hash=hash_password("other-teacher-password"),
    )
    db.add(other_teacher)
    db.commit()
    other_headers = {"Authorization": "Bearer " + issue(db, other_teacher)["access_token"]}
    assert client.get(f"/api/teacher/courses/{instance_id}/course-studio/jobs", headers=other_headers).status_code == 403

    # Register test handlers
    def ok_handler(session, job):
        jobs.update_progress(session, job.id, done=1, total=1, message="完成")
        return {"created": 3}

    def cancel_handler(session, job):
        job.cancel_requested_at = job.created_at
        session.commit()
        jobs.check_cancel(session, job.id)
        return {"never": True}

    def fail_handler(session, job):
        raise RuntimeError("测试异常")

    jobs.register_handler("test_ok", ok_handler)
    jobs.register_handler("test_cancel", cancel_handler)
    jobs.register_handler("test_fail", fail_handler)

    job1 = jobs.enqueue_job(db, course_instance_id=instance_id, kind="test_ok", scope_key="chapter:1", user=other_teacher, total=1)
    with pytest.raises(HTTPException) as exc_info:
        jobs.enqueue_job(db, course_instance_id=instance_id, kind="test_ok", scope_key="chapter:1")
    assert exc_info.value.status_code == 409

    listing = client.get(f"/api/teacher/courses/{instance_id}/course-studio/jobs", headers=teacher["headers"])
    assert listing.status_code == 200
    assert listing.json()["jobs"][0]["id"] == job1.id

    assert jobs.run_next(db) is True
    detail = client.get(f"/api/teacher/courses/{instance_id}/course-studio/jobs/{job1.id}", headers=teacher["headers"])
    assert detail.status_code == 200
    assert detail.json()["status"] == "done"
    assert detail.json()["result"] == {"created": 3}
    assert detail.json()["output_questions"] == []

    # Cancel queued job via HTTP
    job2 = jobs.enqueue_job(db, course_instance_id=instance_id, kind="test_ok", scope_key="chapter:2")
    cancelled = client.post(f"/api/teacher/courses/{instance_id}/course-studio/jobs/{job2.id}/cancel", headers=teacher["headers"])
    assert cancelled.status_code == 200
    assert cancelled.json()["status"] == "cancelled"
    assert cancelled.json()["cancel_requested"] is True

    # Running job cancellation & failure handling
    job3 = jobs.enqueue_job(db, course_instance_id=instance_id, kind="test_cancel", scope_key="chapter:3")
    assert jobs.run_next(db) is True
    assert db.get(CourseStudioJob, job3.id).status == "cancelled"

    job4 = jobs.enqueue_job(db, course_instance_id=instance_id, kind="test_fail", scope_key="chapter:4")
    assert jobs.run_next(db) is True
    failed_row = db.get(CourseStudioJob, job4.id)
    assert failed_row.status == "failed"
    assert "测试异常" in failed_row.error

    # Restart recovery marks queued/running as interrupted
    job5 = jobs.enqueue_job(db, course_instance_id=instance_id, kind="test_ok", scope_key="chapter:5")
    assert course_studio.interrupt_running(db) >= 1
    assert db.get(CourseStudioJob, job5.id).status == "interrupted"

    # Exam model persists without FK to questions
    exam_row = CourseStudioExam(
        course_instance_id=instance_id,
        stable_id="exam-1",
        title="单元测试卷",
        mode="single",
        blueprint={},
        variants={"A": {"questions": []}},
        stats={},
    )
    db.add(exam_row)
    db.commit()
    assert db.get(CourseStudioExam, exam_row.id) is not None

    # Adapter material_pages prefers PageContent
    mat = Material(
        course_instance_id=instance_id,
        title="示例课件",
        kind="presentation",
        content={"pages": [{"page_no": 1, "title": "旧标题", "text": "原始解析文本"}]},
    )
    db.add(mat)
    db.flush()
    db.add(PageContent(material_id=mat.id, page_no=1, title="整理标题", text="整理后文本"))
    db.commit()
    merged = adapter.material_pages(db, mat)
    assert merged == [{"page_no": 1, "title": "整理标题", "text": "整理后文本", "raw_text": "原始解析文本"}]


def test_studio_job_completion_overwrites_stale_in_progress_message(db, classroom) -> None:
    instance_id = db.info["fixture_course_instance_id"]
    orig_handler = jobs._HANDLERS.get("exercises_generate")

    def fake_ex_handler(session, job):
        jobs.update_progress(session, job.id, done=0, total=1, message="正在根据课件内容生成客观题…")
        return {"created": 3, "skipped": 1}

    jobs.register_handler("exercises_generate", fake_ex_handler)
    try:
        job = jobs.enqueue_job(
            db,
            course_instance_id=instance_id,
            kind="exercises_generate",
            scope_key="chapter:99:exercises",
            total=1,
            message="已加入智能出题队列",
        )
        assert jobs.run_next(db) is True
        snap = jobs.serialize_job(db.get(CourseStudioJob, job.id))
        assert snap["status"] == "done"
        assert snap["progress"]["done"] == 1
        assert snap["progress"]["message"] == "已完成：新增 3 道待审题目（跳过重复或无效 1 道）"
    finally:
        if orig_handler is not None:
            jobs.register_handler("exercises_generate", orig_handler)


def test_ab_exam_generation_fills_both_variants_under_tight_pool() -> None:
    pool = [
        {
            "id": f"q{i}",
            "chapter": "第一章",
            "type": "single",
            "question": f"关于 Python 的第 {i} 题？",
            "options": {"a": "A", "b": "B", "c": "C", "d": "D"},
            "answer": "a",
            "explanation": "解析",
            "knowledge_points": [f"知识点{i % 5}"],
            "page": i,
            "reviewed": True,
        }
        for i in range(1, 19)
    ]
    exam = exams.generate_exam(
        pool,
        title="紧缺题池AB卷",
        sections=[{"type": "single", "count": 10, "scoreEach": 10}],
        chapters=["第一章"],
        ab_mode=True,
        max_overlap_rate=0.2,
        include_unreviewed=False,
    )
    assert len(exam["variants"]["A"]["questions"]) == 10
    assert len(exam["variants"]["B"]["questions"]) == 10
    assert exam["stats"]["overlapCount"] <= 2


def test_download_headers_clean_ascii_fallback_for_chinese_filenames() -> None:
    from app.course_studio.script_export_service import download_headers

    headers = download_headers("第一章计算工具与计算思维-整理稿.docx")
    disp = headers["Content-Disposition"]
    assert 'filename="export.docx"' in disp
    assert "filename*=UTF-8''" in disp


def test_judge_service_timestamps_include_timezone(client, db, teacher) -> None:
    from app.integration_models import JudgeService
    from app.models import now

    db.get(User, teacher["id"]).role = "admin"
    row = db.get(JudgeService, 1)
    if row is None:
        row = JudgeService(id=1, paused=False, health={"status": "ok", "detail": "健康"}, events=[])
        db.add(row)
    row.checked_at = now()
    row.worker_seen_at = now()
    db.commit()
    res = client.get("/api/teacher/judge/service", headers=teacher["headers"])
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["checked_at"] and ("+" in body["checked_at"] or body["checked_at"].endswith("Z"))
    assert body["worker_seen_at"] and ("+" in body["worker_seen_at"] or body["worker_seen_at"].endswith("Z"))


def test_dedicated_explanation_prompt_cleans_markdown_rejects_rambling_and_isolates_mismatch() -> None:
    from app.course_studio.engine import prompts as engine_prompts

    assert "锁定事实" in engine_prompts.PROMPT_EXERCISE_EXPLANATION_SYSTEM
    assert "explanations" in engine_prompts.PROMPT_EXERCISE_EXPLANATION_USER

    # 1. clean_explanation strips Chinese/English Markdown bold, backticks, and headings without harming Python ** power operator
    cleaned = exercises.clean_explanation(
        "### **核心依据**：先算 `b ** 2` 得 **4**，返回值为 **True**。\n```python\nx = 1\n```\n**易错提醒**：注意运算符优先级。"
    )
    assert "**" not in cleaned.replace("b ** 2", "")
    assert "`" not in cleaned
    assert "b ** 2" in cleaned
    assert "True" in cleaned
    assert cleaned.startswith("核心依据：")
    assert "\n易错提醒：" in cleaned

    # 1b. Two-section true_false explanation checks main 判断依据 body rather than trailing 易错提醒
    valid_two_part = (
        "判断依据：2025 // 100 得 20，20 % 10 得 0，因此原说法正确。\n"
        "易错提醒：不要把整除与普通除法混淆，否则因此计算错误。"
    )
    assert exercises.check_explanation_clean(valid_two_part, canon_type="true_false", answer="a") is None
    assert (
        exercises.check_explanation_clean(valid_two_part, canon_type="true_false", answer="b")
        == "判断题答案与解析结论自相矛盾"
    )

    # 2. check_explanation_clean catches rhetorical self-argument rambling like real-world strip() failure
    rambling = (
        "原字符串两端依次删除。但实际输出是'ytho'? 因为左端删到'y'停止。"
        "但'y'在集合中吗? 为什么? 因为集合不含'y'。最终输出'ytho'。"
    )
    assert exercises.check_explanation_clean(rambling, canon_type="true_false", answer="a") is not None

    # 3. Dedicated generate_question_explanations isolates mismatch flags and cleans valid outputs
    captured: list[list[dict]] = []

    class FakeExplainLLM:
        def chat_json(self, messages, **kwargs):
            captured.append(messages)
            return (
                {
                    "explanations": [
                        {
                            "no": 1,
                            "flag": "ok",
                            "flag_reason": "",
                            "proposed_answer": "A",
                            "explanation": (
                                "**判断依据**：strip(' =np') 按字符集移除首尾字符，先算两端依次剥离，最终输出 'ytho'，因此该说法正确。\n"
                                "**易错提醒**：strip() 只处理字符串两端，不影响中间字符。"
                            ),
                        },
                        {
                            "no": 2,
                            "flag": "mismatch",
                            "flag_reason": "代码实际输出 6，但标准答案标为 10",
                            "explanation": "",
                        },
                        {
                            "no": 3,
                            "flag": "ok",
                            "flag_reason": "",
                            "explanation": (
                                "解题思路：用 int(input()) 读取整数后计算 n ** 2 并输出。\n"
                                "关键细节：幂运算可用 n ** 2 或 n * n。\n"
                                "易错提醒：input() 返回字符串，必须先转为 int。"
                            ),
                        },
                    ]
                },
                {},
            )

    res = exercises.generate_question_explanations(
        [
            {
                "type": "judge",
                "title": "strip() 两端字符集去除",
                "question": "执行 s = '= python= '; print(s.strip(' =np')) 输出 'ytho'。",
                "options": {"a": "正确", "b": "错误"},
                "answer": "a",
                "knowledge_points": ["字符串常用方法"],
            },
            {
                "type": "single",
                "title": "运算符优先级",
                "question": "a=5; b=2; print(a // b + a % b * b ** 2)",
                "options": {"a": "10", "b": "6", "c": "7", "d": "8"},
                "answer": "a",
            },
            {
                "kind": "python",
                "coding_type": "design",
                "title": "整数平方计算",
                "prompt": "【题目描述】输入整数 n，输出其平方。",
                "reference_solution": "n = int(input())\nprint(n ** 2)\n",
            },
        ],
        FakeExplainLLM(),
    )
    assert len(captured) == 1
    assert "锁定事实" in captured[0][0]["content"]
    assert "已核验标准答案" not in captured[0][1]["content"]
    assert "print(n ** 2)" not in captured[0][1]["content"]
    assert 1 in res["explanations"] and "**" not in res["explanations"][1]
    assert 3 not in res["explanations"] and "教师检查" in res["flags"][3]
    assert 2 not in res["explanations"] and "实际输出 6" in res["flags"][2]
    assert res["rejected"] == []


def test_de_ai_crutch_strip_and_quota_never_assigns_later_page_question_to_earlier_kp() -> None:
    from app.de_ai import NARRATION_DE_AI_PROMPT, strip_ai_crutches
    from app.narration import prompts as narration_prompts, service as narration_service

    assert "值得注意的是" in NARRATION_DE_AI_PROMPT
    assert "需要特别提醒的是" in narration_prompts.WINDOW_TEMPLATE
    raw_narration = "中国算盘采用上二下五结构。值得注意的是，每一档代表十进制的一位。需要特别提醒的是，拨珠时有专门口诀。"
    cleaned_narr = strip_ai_crutches(raw_narration)
    assert "值得注意的是" not in cleaned_narr
    assert "需要特别提醒的是" not in cleaned_narr
    assert "每一档代表十进制的一位" in cleaned_narr
    assert "拨珠时有专门口诀" in cleaned_narr

    parsed_pages = narration_service.parse(
        {"raw": {"pages": [{"page_no": 1, "text": raw_narration, "anchors": ["中国算盘"]}]}, "text": "", "bridge_in": "", "anchors": [], "usage": {}, "model": "m"},
        [1],
    )
    assert "值得注意的是" not in parsed_pages[0]["text"]
    assert "需要特别提醒的是" not in parsed_pages[0]["text"]

    # Quota batch with KP1 (pages 4..6) and KP2 (pages 7..8): a question from page 8 must NEVER be forced onto KP1.
    pages = [
        {"page_no": 4, "text": "结绳与算筹计数"},
        {"page_no": 6, "text": "手动计算工具：中国算盘"},
        {"page_no": 8, "text": "机械式计算工具：巴贝奇差分机"},
    ]

    class StubQuotaLLM:
        def chat_json(self, messages, **kwargs):
            return (
                {
                    "questions": [
                        {
                            "title": "中国算盘结构",
                            "type": "single",
                            "question": "传统中国算盘每一档的算珠分布通常是什么？",
                            "page_number": 6,
                            "difficulty": "易",
                            "options": {"a": "上二下五", "b": "上三下四", "c": "上一下六", "d": "上四下五"},
                            "answer": "a",
                            "explanation": "核心依据：传统算盘每档上二珠下五珠。\n干扰项排错：其余珠数不符合传统形制。\n易错提醒：需要特别提醒的是，上珠一珠当五。",
                            "knowledge_points": ["计算工具演变历程"],
                        },
                        {
                            "title": "巴贝奇差分机",
                            "type": "single",
                            "question": "1822 年设计差分机用于多项式差分运算的学者是谁？",
                            "page_number": 8,
                            "difficulty": "中",
                            "options": {"a": "巴贝奇", "b": "莱布尼茨", "c": "帕斯卡", "d": "图灵"},
                            "answer": "a",
                            "explanation": "核心依据：查尔斯·巴贝奇于 1822 年设计差分机。\n干扰项排错：帕斯卡设计加法器，莱布尼茨改进乘法器。\n易错提醒：值得注意的是，差分机是机械装置。",
                            "knowledge_points": ["机械计算装置"],
                        },
                        {
                            "title": "差分机齿轮进位",
                            "type": "single",
                            "question": "差分机主要依靠什么机械结构自动完成加减与进位？",
                            "page_number": 8,
                            "difficulty": "中",
                            "options": {"a": "精密齿轮组", "b": "真空电子管", "c": "晶体管", "d": "算珠"},
                            "answer": "a",
                            "explanation": "核心依据：差分机依靠精密齿轮啮合完成差分计算。\n干扰项排错：电子管与晶体管属于电子计算机时代。\n易错提醒：区分机械与电子元件时代。",
                            "knowledge_points": ["机械计算装置"],
                        },
                    ],
                    "summary": "计算工具",
                },
                {},
            )

    out = exercises.generate_by_point_quotas(
        pages,
        StubQuotaLLM(),
        quotas=[
            {"title": "计算工具演变历程", "section": "1.1", "pages": [4, 6], "single": 2},
            {"title": "机械计算装置", "section": "1.2", "pages": [8], "single": 1},
        ],
    )
    by_title = {q["title"]: q for q in out["questions"]}
    assert by_title["中国算盘结构"]["knowledge_points"] == ["计算工具演变历程"]
    assert "需要特别提醒的是" not in by_title["中国算盘结构"]["explanation"]
    # The extra page-8 question must NOT be misassigned onto KP1 (pages [4, 6])!
    assert "差分机齿轮进位" not in by_title or "计算工具演变历程" not in by_title["差分机齿轮进位"]["knowledge_points"]


@pytest.mark.parametrize("extra_points", [["函数"], []], ids=["overflow", "unmatched"])
def test_point_quota_fallback_requires_page_membership(extra_points):
    def blank(stem, answer, page, points):
        return {"question": stem, "answer": answer, "page_number": page, "knowledge_points": points,
                "explanation": stem.replace("____", answer)}

    questions = [
        blank("定义命名函数需要使用 ____ 关键字。", "def", 2, ["函数"]),
        blank("函数使用 ____ 语句向调用方返回结果。", "return", 2, extra_points),
        blank("遍历可迭代对象的循环关键字是 ____。", "for", 8, []),
        blank("在循环体中调用函数时，省略 return 的函数默认返回 ____。", "None", 3, ["循环"]),
    ]

    class QuotaLLM:
        def chat_json(self, messages, **kwargs):
            return {"questions": questions}, {}

    result = exercises.generate_by_point_quotas(
        [{"page_no": page, "text": "Python 函数与循环"} for page in [2, 3, 7, 8, 9]], QuotaLLM(),
        quotas=[{"title": "函数", "pages": [2, 3], "fill_blank": 1}, {"title": "循环", "pages": [7, 8, 9], "fill_blank": 2}],
    )
    assert [(q["question"], q["page"], q["knowledge_points"]) for q in result["questions"]] == [
        (questions[0]["question"], 2, ["函数"]),
        (questions[3]["question"], 3, ["循环"]),
        (questions[2]["question"], 8, ["循环"]),
    ]


def test_point_quota_two_pass_explicit_first_and_strips_out_of_ceiling_secondary_kp():
    def blank(stem, answer, page, points):
        return {"question": stem, "answer": answer, "page_number": page, "knowledge_points": points,
                "explanation": stem.replace("____", answer)}

    # Case 1: untagged page-8 returned before explicit A page-2 must NOT steal A's slot
    q_untagged_p8 = blank("迭代循环使用的关键字是 ____。", "for", 8, [])
    q_explicit_a_p2 = blank("定义函数使用的关键字是 ____。", "def", 2, ["函数"])
    # Case 2: page-8 explicitly tagged only with earlier KP C (pages [2]) falls back to B (pages [8]) and strips C
    q_mislabelled_p8 = blank("提前结束循环使用的关键字是 ____。", "break", 8, ["变量"])

    class OrderedLLM:
        def chat_json(self, messages, **kwargs):
            return {"questions": [q_untagged_p8, q_explicit_a_p2, q_mislabelled_p8]}, {}

    result = exercises.generate_by_point_quotas(
        [{"page_no": page, "text": "Python 语法基础"} for page in [2, 8]],
        OrderedLLM(),
        quotas=[
            {"title": "函数", "pages": [2, 8], "fill_blank": 1},
            {"title": "循环", "pages": [8], "fill_blank": 2},
            {"title": "变量", "pages": [2], "fill_blank": 1},
        ],
    )
    by_stem = {q["question"]: (q["page"], q["knowledge_points"]) for q in result["questions"]}
    assert by_stem[q_explicit_a_p2["question"]] == (2, ["函数"])
    assert by_stem[q_untagged_p8["question"]] == (8, ["循环"])
    assert by_stem[q_mislabelled_p8["question"]] == (8, ["循环"])


def test_pseudo_choice_fill_and_cross_kind_question_fingerprint_dedup() -> None:
    # 1. Exact user-reported pseudo-choice fill-blank is rejected by both detector and normalize_question
    pseudo_stem = "在 Python 中，下列四个名称：2var、my var、_name、if，其中符合变量命名规则的是____。"
    assert exercises.is_pseudo_choice_fill(pseudo_stem, ["_name"])
    q_bad, reason = exercises.normalize_question(
        {
            "type": "blank",
            "title": "变量命名规则合法性判断",
            "question": pseudo_stem,
            "options": {},
            "answer": "_name",
            "explanation": "2var 以数字开头，my var 含空格，if 是关键字，只有 _name 合法。",
            "page_number": 2,
        },
        "fill_blank",
        {2},
    )
    assert q_bad is None
    assert "伪装成单选题" in reason

    # Genuine fill-in-the-blank containing a list literal or Python function call '____()' / 'input()' must NOT be rejected
    genuine_stem = "给定列表 nums = [1, 2, 3, 4]，表达式 len(nums) 的返回值是 ____。"
    assert not exercises.is_pseudo_choice_fill(genuine_stem, ["4"])
    assert exercises.is_single_blank_fill("在 Python 中，用于获取列表长度的内置函数是 ____()。", "len")
    assert exercises.is_single_blank_fill("执行 input() 函数返回的数据类型是 ____。", "str")
    assert exercises.is_single_blank_fill("在 Python 中，定义函数的关键字是（ ）。", "def")

    # Python operator/punctuation MCQ options ('==', '=', ':=', '!=') must NOT be falsely rejected as duplicate options
    q_ops, ops_reason = exercises.normalize_question(
        {
            "type": "single",
            "title": "比较相等运算符",
            "question": "在 Python 中，用于判断两个值是否相等的运算符是？",
            "options": {"a": "==", "b": "=", "c": ":=", "d": "!="},
            "answer": "a",
            "explanation": "== 用于值相等比较，单等号 = 用于赋值，:= 为海象运算符，!= 表示不等。",
            "page_number": 2,
        },
        "single",
        {2},
    )
    assert q_ops is not None and ops_reason == ""
    q_good, good_reason = exercises.normalize_question(
        {
            "type": "blank",
            "title": "列表长度计算",
            "question": genuine_stem,
            "options": {},
            "answer": "4",
            "explanation": "len() 返回列表中元素总个数，nums 含 4 个元素。",
            "page_number": 2,
        },
        "fill_blank",
        {2},
    )
    assert q_good is not None and good_reason == ""

    # 2. Exact user-reported Q3 (single) vs Q7 (fill_blank) cross-kind twins are detected
    fp_q3 = exercises.question_fingerprint(
        "下列变量名中，符合 Python 变量命名规则的是哪一个？",
        "single",
        title="变量命名规则与非法标识符",
        options={"a": "2var", "b": "my var", "c": "class", "d": "_name"},
        answer="d",
    )
    fp_q7 = exercises.question_fingerprint(
        pseudo_stem,
        "fill_blank",
        title="变量命名规则合法性判断",
        options={},
        answer=["_name"],
    )
    assert exercises.is_near_duplicate_question(fp_q3, fp_q7)

    # Swapped-distractor MCQ twin (class -> if) and fresh-identifier rule-selection twin are caught
    fp_q3_swap = exercises.question_fingerprint(
        "下列标识符中，可以作为合法 Python 变量名的是？",
        "single",
        title="合法变量名辨析",
        options={"a": "2var", "b": "my var", "c": "if", "d": "_name"},
        answer="d",
    )
    fp_q3_fresh = exercises.question_fingerprint(
        "下列变量名中，符合 Python 变量命名规则的是哪一个？",
        "single",
        title="变量命名规则辨析",
        options={"a": "3abc", "b": "a-b", "c": "for", "d": "_count"},
        answer="d",
    )
    assert exercises.is_near_duplicate_question(fp_q3, fp_q3_swap)
    assert exercises.is_near_duplicate_question(fp_q3, fp_q3_fresh)

    # Cross-kind conceptual twin with same specific answer is caught
    fp_in_single = exercises.question_fingerprint(
        "在 Python 中，用于接收用户键盘输入的内置函数是哪一个？",
        "single",
        title="键盘输入内置函数",
        options={"a": "input", "b": "print", "c": "eval", "d": "type"},
        answer="a",
    )
    fp_in_fill = exercises.question_fingerprint(
        "在 Python 中，用于接收用户键盘输入的内置函数是 ____()。",
        "fill_blank",
        title="键盘输入函数填空",
        options={},
        answer=["input"],
    )
    assert exercises.is_near_duplicate_question(fp_in_single, fp_in_fill)

    # 3. Safety guards: opposite polarity and distinct code expressions must NOT falsely collide
    fp_q3_neg = exercises.question_fingerprint(
        "下列变量名中，不符合 Python 变量命名规则的是哪一个？",
        "single",
        title="非法变量名判断",
        options={"a": "2var", "b": "user_1", "c": "score", "d": "_name"},
        answer="a",
    )
    assert not exercises.is_near_duplicate_question(fp_q3, fp_q3_neg)

    fp_add_1 = exercises.question_fingerprint(
        "执行以下 Python 代码后，输出结果是？\nprint(1 + 2)",
        "single",
        options={"a": "1", "b": "2", "c": "3", "d": "4"},
        answer="c",
    )
    fp_add_2 = exercises.question_fingerprint(
        "执行以下 Python 代码后，输出结果是？\nprint(2 + 2)",
        "single",
        options={"a": "1", "b": "2", "c": "4", "d": "5"},
        answer="c",
    )
    assert not exercises.is_near_duplicate_question(fp_add_1, fp_add_2)


def test_exercise_replenishment_after_dedup_underdelivery_and_cross_kind_overlap() -> None:
    pages = [
        {"page_no": 2, "text": "Python 变量命名规则、关键字与基本数据类型。"},
        {"page_no": 3, "text": "Python 算术运算符、比较运算符、input 与 len 内置函数。"},
    ]
    existing_items = [
        {
            "stem": "下列变量名中，符合 Python 变量命名规则的是哪一个？",
            "kind": "single",
            "title": "变量命名规则与非法标识符",
            "options": ["2var", "my var", "class", "_name"],
            "answer": "_name",
            "points": ["变量命名"],
        }
    ]

    # Case A: Chapter counts mode — Attempt 1 under-delivers AND contains a duplicate of existing DB question;
    # Attempt 2 automatically tops up to hit the full requested count (4/4).
    single_calls: list[list[dict[str, str]]] = []

    class ReplenishSingleLLM:
        def chat_json(self, messages, **kwargs):
            single_calls.append(messages)
            if len(single_calls) == 1:
                return {
                    "questions": [
                        # Near-duplicate of existing Q3 (only class -> if swapped) -> must be filtered inside loop!
                        {
                            "type": "single",
                            "title": "合法变量名辨析",
                            "question": "下列标识符中，可以作为合法 Python 变量名的是？",
                            "options": {"a": "2var", "b": "my var", "c": "if", "d": "_name"},
                            "answer": "d",
                            "explanation": "_name 符合字母或下划线开头规则。",
                            "page_number": 2,
                        },
                        {
                            "type": "single",
                            "title": "整除运算符结果",
                            "question": "表达式 9 // 2 的计算结果是哪一个？",
                            "options": {"a": "4", "b": "4.5", "c": "5", "d": "1"},
                            "answer": "a",
                            "explanation": "// 为向下取整整除运算，9 // 2 等于 4。",
                            "page_number": 3,
                        },
                        {
                            "type": "single",
                            "title": "取模运算符结果",
                            "question": "表达式 9 % 4 的计算结果是哪一个？",
                            "options": {"a": "1", "b": "2", "c": "2.25", "d": "0"},
                            "answer": "a",
                            "explanation": "9 除以 4 商 2 余 1。",
                            "page_number": 3,
                        },
                    ]
                }, {}
            return {
                "questions": [
                    {
                        "type": "single",
                        "title": "幂运算符写法",
                        "question": "在 Python 中表示 2 的 3 次方应使用的表达式是？",
                        "options": {"a": "2 ** 3", "b": "2 ^ 3", "c": "2 * 3", "d": "2 // 3"},
                        "answer": "a",
                        "explanation": "Python 中 ** 表示幂运算，^ 是按位异或。",
                        "page_number": 3,
                    },
                    {
                        "type": "single",
                        "title": "浮点数类型名",
                        "question": "在 Python 中，小数 3.14 对应的内置数据类型名称是？",
                        "options": {"a": "float", "b": "int", "c": "str", "d": "bool"},
                        "answer": "a",
                        "explanation": "带小数点的数值字面量属于 float 类型。",
                        "page_number": 2,
                    },
                ]
            }, {}

    res_a = exercises.generate_exercises_from_pages(
        pages,
        ReplenishSingleLLM(),  # type: ignore[arg-type]
        counts={"single": 4},
        existing_items=existing_items,
    )
    assert len(single_calls) == 2
    assert "补充生成 2 道" in single_calls[1][-1]["content"]
    assert res_a["requested"] == 4
    assert len(res_a["questions"]) == 4
    assert all("2var" not in str(q.get("options")) for q in res_a["questions"])

    # Case B: Parallel cross-kind overlap automatically triggers a targeted sequential top-up for the collided kind.
    import threading

    cross_lock = threading.Lock()
    cross_calls: dict[str, int] = {"single": 0, "blank": 0}

    class CrossKindTopupLLM:
        def chat_json(self, messages, **kwargs):
            prompt_text = str(messages[1]["content"])
            if 'type 填 "single"' in prompt_text:
                with cross_lock:
                    cross_calls["single"] += 1
                    n = cross_calls["single"]
                if n == 1:
                    return {
                        "questions": [
                            {
                                "type": "single",
                                "title": "键盘输入内置函数",
                                "question": "在 Python 中，用于接收用户键盘输入的内置函数是哪一个？",
                                "options": {"a": "input", "b": "print", "c": "len", "d": "type"},
                                "answer": "a",
                                "explanation": "input() 用于从标准输入读取一行字符串。",
                                "page_number": 3,
                            },
                            {
                                "type": "single",
                                "title": "字符串类型名",
                                "question": "在 Python 中，使用引号包裹的文本属于哪种内置类型？",
                                "options": {"a": "str", "b": "int", "c": "list", "d": "dict"},
                                "answer": "a",
                                "explanation": "文本序列对应的内置类型为 str。",
                                "page_number": 2,
                            },
                        ]
                    }, {}
                return {
                    "questions": [
                        {
                            "type": "single",
                            "title": "布尔类型名",
                            "question": "在 Python 中，真值 True 和 False 所属的内置数据类型是？",
                            "options": {"a": "bool", "b": "int", "c": "str", "d": "NoneType"},
                            "answer": "a",
                            "explanation": "True 与 False 属于布尔类型 bool。",
                            "page_number": 2,
                        }
                    ]
                }, {}
            with cross_lock:
                cross_calls["blank"] += 1
                n = cross_calls["blank"]
            if n == 1:
                return {
                    "questions": [
                        # Collides cross-kind with single #1 ("input")!
                        {
                            "type": "blank",
                            "title": "键盘输入函数填空",
                            "question": "在 Python 中，用于接收用户键盘输入的内置函数是 ____()。",
                            "answer": "input",
                            "explanation": "input() 负责读取用户输入。",
                            "page_number": 3,
                        },
                        {
                            "type": "blank",
                            "title": "注释符号",
                            "question": "在 Python 中，单行注释以 ____ 符号开头。",
                            "answer": "#",
                            "explanation": "井号 # 用于引导单行注释。",
                            "page_number": 2,
                        },
                    ]
                }, {}
            return {
                "questions": [
                    {
                        "type": "blank",
                        "title": "查看对象类型函数",
                        "question": "在 Python 中，用于查看变量数据类型的内置函数是 ____()。",
                        "answer": "type",
                        "explanation": "type() 返回对象所属的类型。",
                        "page_number": 3,
                    }
                ]
            }, {}

    res_b = exercises.generate_exercises_from_pages(
        pages,
        CrossKindTopupLLM(),  # type: ignore[arg-type]
        counts={"single": 2, "fill_blank": 2},
    )
    assert res_b["requested"] == 4
    assert len(res_b["questions"]) == 4
    assert sum(1 for q in res_b["questions"] if q["type"] == "single") == 2
    assert sum(1 for q in res_b["questions"] if q["type"] == "fill_blank") == 2
    assert cross_calls["single"] + cross_calls["blank"] == 3

    # Case C: Point-quota mode — live dedup inside attempt loop replenishes ONLY the short KP.
    quota_calls: list[list[dict[str, str]]] = []

    class ReplenishQuotaLLM:
        def chat_json(self, messages, **kwargs):
            quota_calls.append(messages)
            if len(quota_calls) == 1:
                return {
                    "questions": [
                        # Duplicate of existing Q3 on KP1 -> dropped live inside attempt 0
                        {
                            "type": "single",
                            "title": "变量命名规则辨析",
                            "question": "下列标识符中，可以作为合法 Python 变量名的是？",
                            "options": {"a": "2var", "b": "my var", "c": "if", "d": "_name"},
                            "answer": "d",
                            "explanation": "_name 合法。",
                            "knowledge_points": ["变量命名"],
                            "page_number": 2,
                        },
                        {
                            "type": "single",
                            "title": "大小写敏感性",
                            "question": "关于 Python 变量名大小写规则，下列说法正确的是？",
                            "options": {"a": "区分大小写", "b": "不区分大小写", "c": "仅首字母区分", "d": "全部自动转小写"},
                            "answer": "a",
                            "explanation": "Python 标识符严格区分大小写，age 与 Age 是不同变量。",
                            "knowledge_points": ["变量命名"],
                            "page_number": 2,
                        },
                        {
                            "type": "single",
                            "title": "比较相等运算符",
                            "question": "在 Python 中，用于判断两个值是否相等的运算符是？",
                            "options": {"a": "==", "b": "=", "c": ":=", "d": "!="},
                            "answer": "a",
                            "explanation": "== 用于值相等比较，单等号 = 用于赋值。",
                            "knowledge_points": ["运算符"],
                            "page_number": 3,
                        },
                    ]
                }, {}
            return {
                "questions": [
                    {
                        "type": "single",
                        "title": "保留字避让",
                        "question": "在 Python 中，下列哪类词不能直接用作自定义变量名？",
                        "options": {"a": "语言保留字", "b": "下划线开头词", "c": "中文字符词", "d": "含数字后缀词"},
                        "answer": "a",
                        "explanation": "如 if、for、class 等保留字具有语法含义，不可用作变量名。",
                        "knowledge_points": ["变量命名"],
                        "page_number": 2,
                    }
                ]
            }, {}

    res_c = exercises.generate_by_point_quotas(
        pages,
        ReplenishQuotaLLM(),  # type: ignore[arg-type]
        quotas=[
            {"title": "变量命名", "pages": [2], "single": 2},
            {"title": "运算符", "pages": [3], "single": 1},
        ],
        existing_items=existing_items,
    )
    assert len(quota_calls) == 2
    assert "知识点「变量命名」" in quota_calls[1][-1]["content"]
    assert "知识点「运算符」" not in quota_calls[1][-1]["content"]
    assert res_c["requested"] == 3
    assert len(res_c["questions"]) == 3
    assert sum(1 for q in res_c["questions"] if q["knowledge_points"][0] == "变量命名") == 2
    assert sum(1 for q in res_c["questions"] if q["knowledge_points"][0] == "运算符") == 1


def test_safe_ast_evaluator_blocks_rce_and_verifies_valid_python() -> None:
    # 1. Classic dunder/subclass sandbox escape must be rejected by AST whitelist AND never executed
    rce_payload = "print(().__class__.__base__.__subclasses__())"
    assert exercises._is_safe_pure_python(rce_payload) == (False, False)
    assert exercises._run_pure_python(rce_payload) == (False, "")

    # 2. Import, dunder attribute access, and lambda/dynamic calls must be blocked
    assert exercises._is_safe_pure_python("import os\nprint(os.getcwd())") == (False, False)
    assert exercises._is_safe_pure_python("f = (lambda x: x)\nprint(f(1))") == (False, False)

    # 3. Resource-exhaustion payloads (infinite loop, giant pow, huge string repeat) abort cleanly in-memory
    assert exercises._run_pure_python("while True:\n    pass\nprint(1)") == (False, "")
    assert exercises._run_pure_python("print(2 ** 10000)") == (False, "")
    assert exercises._run_pure_python("print('a' * 50000)") == (False, "")

    # 4. Valid teaching Python snippets (loops, comprehensions, methods, functions) evaluate accurately
    ok, out = exercises._run_pure_python(
        "def double(n):\n"
        "    return n * 2\n"
        "nums = [double(i) for i in range(1, 4) if i % 2 == 1]\n"
        "print('-'.join([str(x) for x in nums]))"
    )
    assert ok is True
    assert out == "2-6"

    # 5. End-to-end objective verification still catches wrong printed output
    issue = exercises.verify_python_objective_question(
        "执行以下 Python 代码后，输出结果是？\ns = 'python'\nprint(s[1:4].upper())",
        "single",
        {"a": "YTH", "b": "PYT", "c": "THO", "d": "YTHO"},
        "b",
    )
    assert issue is not None and "'YTH'" in issue


def test_question_similarity_2gram_and_cross_kind_answer_guard() -> None:
    # Reordered concept paraphrase caught by order-insensitive 2-gram Jaccard
    assert exercises.is_near_duplicate_stem(
        "关于面向对象程序设计中的封装机制与数据隐藏，下列说法正确的是？",
        "关于数据隐藏与面向对象程序设计中的封装机制，以下叙述正确的是？",
        same_kind=True,
    )
    # Same-kind stem+answer joint 2-gram twin (stem alone 0.45..0.62, combined >= 0.76)
    s1 = "Python 面向对象编程中封装机制核心作用是？"
    s2 = "Python 面向对象编程中封装机制主要目的为？"
    ans = "将对象的内部属性与实现细节隐藏起来，仅对外暴露公共访问接口以保障数据安全与模块化"
    assert not exercises.is_near_duplicate_stem(s1, s2, same_kind=True)
    assert exercises.is_near_duplicate_stem(
        s1,
        s2,
        same_kind=True,
        candidate_answer=ans,
        existing_answer=ans,
    )
    # Cross-kind guard: distinct specific answers on the same topic must NOT be collapsed
    assert not exercises.is_near_duplicate_stem(
        "Python 中列表切片操作用于提取子序列的语法特征是什么？",
        "Python 中列表切片操作用于提取子序列的语法特征是____。",
        same_kind=False,
        candidate_answer="左闭右开区间",
        existing_answer="步长参数可为负数",
    )


def test_xuexitong_live_verified_exports_and_word_smart_import() -> None:
    qs = [
        {
            "id": "q-short",
            "type": "short_answer",
            "question": "请回答：解释变量作用域。\n\n常见漏答：忽略闭包。",
            "options": {},
            "answer": "评分要点：局部变量与全局变量区分清楚，要点：LEGB 查找顺序。",
            "explanation": "总结要点：理解查找链。",
            "difficulty": "难",
            "knowledge_points": ["作用域", "LEGB"],
            "page": 5,
        },
        {
            "id": "q-single",
            "type": "single",
            "question": "Python 中定义函数的关键字是？",
            "options": {"a": "def", "b": "func", "c": "fn", "d": "define"},
            "answer": "a",
            "explanation": "def 用于定义函数。",
            "difficulty": "易",
            "knowledge_points": ["函数定义"],
            "page": 2,
        },
    ]

    # 1. xlsx uses sheet name "课程题库" and preserve_order=True keeps input order
    xlsx_bytes = exercises.export_xuexitong_xlsx(qs, catalog_name="第二章", preserve_order=True)
    with zipfile.ZipFile(io.BytesIO(xlsx_bytes)) as zf:
        wb_xml = zf.read("xl/workbook.xml").decode("utf-8")
        sheet_xml = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
    assert 'name="课程题库"' in wb_xml
    assert sheet_xml.index("解释变量作用域") < sheet_xml.index("定义函数的关键字")

    # 2. Smart-import TXT folds blank lines, avoids field-split keywords, and includes difficulty + KPs
    txt = exercises.export_xuexitong_txt(qs, preserve_order=True)
    assert "请回答：" not in txt and "请说明：" in txt
    assert "常见漏答：" not in txt and "常见遗漏：" in txt
    assert "评分要点：" not in txt and "评分标准：" in txt
    assert "要点：" not in txt
    assert "难易程度：难" in txt
    assert "知识点：作用域；LEGB" in txt

    # 3. Word smart-import .docx is a valid OOXML package containing the same lines
    docx_bytes = exercises.export_xuexitong_docx(qs, preserve_order=True)
    with zipfile.ZipFile(io.BytesIO(docx_bytes)) as zf:
        assert "word/document.xml" in zf.namelist()
        doc_xml = zf.read("word/document.xml").decode("utf-8")
    assert "1.【简答题】" in doc_xml
    assert "难易程度：易" in doc_xml
    assert "知识点：函数定义" in doc_xml

    # 4. Exam ZIP archive includes 学习通智能导入.docx and preserves order in exam xlsx
    exam = {
        "title": "期中测试",
        "abMode": False,
        "totalScore": 10,
        "variants": {"A": {"label": "A卷", "totalScore": 10, "questions": qs}},
    }
    zip_bytes = exams.export_exam_zip(exam)
    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        names = set(zf.namelist())
        assert "期中测试-学习通智能导入.docx" in names
        assert "期中测试-学习通导入.xlsx" in names
        with zipfile.ZipFile(io.BytesIO(zf.read("期中测试-学习通导入.xlsx"))) as xzf:
            s_xml = xzf.read("xl/worksheets/sheet1.xml").decode("utf-8")
            assert s_xml.index("解释变量作用域") < s_xml.index("定义函数的关键字")


def test_ai_edit_objective_question_normalizes_and_verifies_python() -> None:
    cur = {
        "type": "single",
        "question": "Python 中列表添加单个元素的方法是？",
        "options": {"a": "append", "b": "add", "c": "push", "d": "insert_end"},
        "answer": "a",
        "explanation": "append() 在列表末尾追加元素。",
        "difficulty": "易",
        "knowledge_points": ["列表方法"],
        "page": 3,
    }

    class GoodEditLLM:
        def chat_json(self, messages, **kwargs):
            return (
                {
                    "question": "执行以下 Python 代码后，输出结果是？\na = [1, 2]\na.append([3, 4])\nprint(len(a))",
                    "options": {"a": "2", "b": "3", "c": "4", "d": "报错"},
                    "answer": "b",
                    "difficulty": "中",
                    "explanation": "append() 将 [3, 4] 作为整体追加为列表第 3 个元素，因此 len(a) 为 3。",
                },
                {},
            )

    revised = exercises.ai_edit_objective_question(
        cur,
        "改成考查 append 追加列表后长度变化的进阶题",
        GoodEditLLM(),  # type: ignore[arg-type]
        page_text="list.append(x) 将 x 作为单个元素追加到列表末尾。",
        valid_pages={3},
    )
    assert revised["answer"] == "b"
    assert revised["difficulty"] == "中"
    assert "len(a)" in revised["question"]

    class WrongPythonEditLLM:
        def chat_json(self, messages, **kwargs):
            return (
                {
                    "question": "执行以下 Python 代码后，输出结果是？\na = [1, 2]\na.append([3, 4])\nprint(len(a))",
                    "options": {"a": "2", "b": "3", "c": "4", "d": "5"},
                    "answer": "c",
                    "difficulty": "中",
                    "explanation": "列表包含四个元素所以输出 4。",
                },
                {},
            )

    with pytest.raises(ValueError, match="实际运行结果"):
        exercises.ai_edit_objective_question(
            cur,
            "提高难度",
            WrongPythonEditLLM(),  # type: ignore[arg-type]
        )


def test_verify_python_option_expressions_and_choice_explanation_contradiction() -> None:
    # Exact user-reported screenshot case: round(2.5) == 2 in Python 3, so AB misses D!
    opts = {
        "a": "abs(-2)",
        "b": "divmod(7, 3)[0]",
        "c": "pow(2, 3, 5)",
        "d": "round(2.5)",
    }
    stem = "在Python中，下列表达式的值等于2的有（ ）。"
    issue = exercises.verify_python_objective_question(stem, "multiple", opts, ["a", "b"])
    assert issue is not None and "ABD" in issue and "AB" in issue

    # Correct full set ABD passes cleanly
    assert exercises.verify_python_objective_question(stem, "multiple", opts, ["a", "b", "d"]) is None

    # Single-choice question with hidden second matching option (e.g. round(2.5) == 2) is also rejected
    single_issue = exercises.verify_python_objective_question(
        "在Python中，下列表达式的值等于2的是（ ）。",
        "single",
        opts,
        "a",
    )
    assert single_issue is not None and "ABD" in single_issue

    # Negated target + inline setup variable + type safety (str(2) != int 2)
    neg_opts = {"a": "x // 2", "b": "abs(-2)", "c": "str(2)", "d": "round(2.5)"}
    assert (
        exercises.verify_python_objective_question(
            "已知 x = 5，下列表达式的值不等于 2 的是（ ）。",
            "single",
            neg_opts,
            "c",
        )
        is None
    )
    assert (
        exercises.verify_python_objective_question(
            "已知 x = 5，下列表达式的值不等于 2 的是（ ）。",
            "single",
            neg_opts,
            "a",
        )
        is not None
    )

    # Choice explanation contradicting marked answer letters is rejected
    assert (
        exercises.check_explanation_clean(
            "abs(-2) 与 round(2.5) 都等于 2，因此选 A 和 B。",
            canon_type="multiple",
            answer=["a", "b", "d"],
        )
        == "选择题答案与解析结论中的选项字母自相矛盾"
    )
    # Matching letters or non-letter English words like 'append' do NOT false-positive
    assert (
        exercises.check_explanation_clean(
            "核心依据：append() 用于末尾追加元素，因此选 append 方法。",
            canon_type="single",
            answer="b",
        )
        is None
    )
    assert (
        exercises.check_explanation_clean(
            "核心依据：abs(-2)、divmod(7, 3)[0]、round(2.5) 均为 2，因此选 ABD。",
            canon_type="multiple",
            answer=["a", "b", "d"],
        )
        is None
    )

def test_multiple_choice_never_truncates_options_or_silently_drops_answers() -> None:
    for keys, answers, reason in [
        ("abcdefgh", ["a", "b", "e"], "选项不是四个"),
        ("abcd", ["a", "b", "e"], "答案引用了不存在的选项"),
        ("abcd", ["a", "b", "z"], "答案引用了不存在的选项"),
    ]:
        question, issue = exercises.normalize_question({
            "question": "以下哪些字母是元音字母？", "options": {k: k for k in keys},
            "answer": answers, "explanation": "元音字母包括 a 和 e。", "page_number": 1,
        }, "multiple", {1})
        assert question is None and issue == reason
