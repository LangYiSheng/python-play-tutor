"""Validate package content references and teaching definitions before import."""

from pathlib import Path

from app.question_types import PRACTICE_ONLY_KINDS
from app.chapter_maps import MAP_FIELDS, validate_chapter_map_submission
from app.course_packages.snapshot import FIELDS
from app.course_instances import MODEL_NAMES, remap_references
from app.course_packages.contracts import EXTRAS, PACKAGE_MODELS
from app.course_packages.manifest import PackageError
from app.materials.uploads import validate_upload
from app.models import Activity, Chapter, CourseExample, KnowledgePoint, Material


def _object(value, keys, required=None):
    if not isinstance(value, dict) or set(value) - set(keys) or not set(required or []).issubset(value):
        raise PackageError("课程对象字段缺失或包含未知字段")


def _short(value, maximum=100):
    return isinstance(value, str) and bool(value.strip()) and len(value) <= maximum


def _bounded(value, depth=0, budget=None):
    budget = [0] if budget is None else budget
    budget[0] += 1
    if depth > 24 or budget[0] > 200000:
        raise PackageError("课程配置嵌套或对象数量超限")
    if isinstance(value, dict):
        if any(not isinstance(key, str) for key in value):
            raise PackageError("配置字段必须为字符串")
        for item in value.values():
            _bounded(item, depth + 1, budget)
    elif isinstance(value, list):
        for item in value:
            _bounded(item, depth + 1, budget)
    elif value is not None and type(value) not in (str, int, float, bool):
        raise PackageError("配置只支持JSON值")
    elif isinstance(value, float):
        import math

        if not math.isfinite(value):
            raise PackageError("配置不能包含非有限数字")


def _read_legacy_fields(kind, row):
    """Format 5 previously emitted a null field and zero minima for unused kinds."""
    if kind == "question":
        if row.get("kind") == "interactive" or row.get("interactive") is not None:
            raise PackageError(f"题目 {row.get('id')} 含已下线的交互练习，请先在来源课程中替换")
        row.pop("interactive", None)
        row.setdefault("structure", None)
    if kind != "activity" or not isinstance(row.get("content"), dict):
        return
    rules = row["content"].get("practice_rules")
    if not isinstance(rules, dict) or not isinstance(rules.get("goals"), list):
        return
    for goal in rules["goals"]:
        minima = goal.get("by_kind") if isinstance(goal, dict) else None
        if not isinstance(minima, dict) or "interactive" not in minima:
            continue
        if type(minima["interactive"]) is not int or minima["interactive"] != 0:
            raise PackageError(f"活动 {row.get('id')} 的知识点 {goal.get('knowledge_point_id')} 含已下线的交互练习配额")
        del minima["interactive"]


def validate_practice(row, converted, maps, *, inserted_qids=()):
    from app.practice_rules import PracticeRules, allocate_initial, practice_question_available

    if row["kind"] != "practice" or row["question_ids"] or row["content"].get("practice_kind") == "programming":
        raise PackageError("知识点规则只能配置在无固定选题的练习中")
    content = row["content"]
    rules = PracticeRules.model_validate(content["practice_rules"]).model_dump()
    points = {g["knowledge_point_id"] for g in rules["goals"]}
    if set(content.get("knowledge_point_ids", [])) != points:
        raise PackageError("练习知识点与目标不一致")
    titles = {maps["knowledge_point"][key]: point["title"] for key, point in converted["knowledge_point"].items()
              if point["chapter_id"] == row["chapter_id"]}
    if not points.issubset(titles):
        raise PackageError("练习目标必须来自活动所属章节")
    if type(content.get("published", True)) is not bool:
        raise PackageError("练习发布状态无效")
    if content.get("published", True):
        assessment_qids = {
            qid
            for activity in converted["activity"].values()
            if activity["kind"] == "assessment"
            and isinstance(activity.get("question_ids"), list)
            for qid in activity["question_ids"]
        }
        excluded_qids = assessment_qids | set(inserted_qids)
        pool = {point: {} for point in points}
        for question in converted["question"].values():
            if question["id"] in excluded_qids:
                continue
            available = practice_question_available(
                question["kind"],
                question["status"],
                bool(question["samples"]),
                (question.get("source") or {}).get("usage"),
            )
            matches_kind = question["kind"] != "python"
            if available and matches_kind and row["chapter_id"] in question["chapter_ids"]:
                for point in points.intersection(question["knowledge_point_ids"]):
                    pool[point][question["id"]] = question["kind"]
        allocate_initial(rules, pool, shuffle=False, point_titles=titles)


def validate_bundle(bundle, root):
    """Validate portable references and full graphs before any database/storage writes."""
    from types import SimpleNamespace

    from app.case_contracts import is_v2
    from app.course_content.question_contracts import QuestionInput
    from app.chapter_tasks.rules import validate_rule

    try:
        _bounded(bundle)
        data = bundle["data"]
        indexed, maps = {}, {}
        for model in PACKAGE_MODELS:
            fields = set(FIELDS[model])
            kind, items = MODEL_NAMES[model], data[MODEL_NAMES[model]]
            if not isinstance(items, list) or len(items) > 10000:
                raise PackageError("课程领域条目超限")
            indexed[kind] = {}
            for row in items:
                keys = {"id", *fields, *EXTRAS.get(model, set())}
                if isinstance(row, dict):
                    _read_legacy_fields(kind, row)
                _object(row, keys | ({"boss_star_threshold"} if model is Chapter else set()), keys - set(MAP_FIELDS) if model is Chapter else keys)
                if model is Chapter and set(row).intersection(MAP_FIELDS):
                    if row.get("map_mode") == "procedural":
                        validate_chapter_map_submission(row.get("map_config"), row.get("map_compiled"))
                    elif row.get("map_mode") != "fixed_hub" or any(row.get(k) is not None for k in ("map_config", "map_compiled")):
                        raise PackageError("章节地图模式或配置无效")
                if not _short(row["id"]) or row["id"] in indexed[kind]:
                    raise PackageError("课程稳定ID无效或重复")
                if "title" in row and not _short(row["title"], 200):
                    raise PackageError("课程标题无效")
                if any(not isinstance(row[field], dict) for field in ("content", "definition", "source") if field in row):
                    raise PackageError("课程内容必须为对象")
                indexed[kind][row["id"]] = row
            maps[kind] = {key: (i + 1 if model in {Chapter, Material, KnowledgePoint, CourseExample} else key) for i, key in enumerate(indexed[kind])}
        # Typed conversion resolves every declared foreign reference, including conditions.
        converted = {kind: {key: remap_references(row, maps) for key, row in items.items()} for kind, items in indexed.items()}
        for model in (KnowledgePoint, Material, Activity):
            for row in indexed[MODEL_NAMES[model]].values():
                if "chapter_id" in row and row["chapter_id"] is None:
                    raise PackageError("此类课程条目必须绑定章节")
        orders = [row["order_index"] for row in data["chapter"]]
        if any(type(order) is not int or not 0 <= order <= 100000 for order in orders) or len(set(orders)) != len(orders):
            raise PackageError("章节顺序无效或重复")
        if data["chapter"] and any(set(row).intersection(MAP_FIELDS) for row in data["chapter"]):
            ordered_chapters = sorted(data["chapter"], key=lambda r: (r["order_index"], r["id"]))
            if ordered_chapters[0].get("map_mode") != "fixed_hub" or any(
                r.get("map_mode") != "procedural" for r in ordered_chapters[1:]
            ):
                raise PackageError("首章必须使用固定主镇地图，其余章节必须使用过程生成地图")
        secret_map = {}
        for row in bundle["secrets"]:
            _object(row, {"id", "answer", "hidden_cases"}, {"id", "answer", "hidden_cases"})
            if row["id"] not in indexed["question"] or row["id"] in secret_map:
                raise PackageError("私有答案引用缺失或重复")
            secret_map[row["id"]] = row
        if set(secret_map) != set(indexed["question"]):
            raise PackageError("每道题必须具有私有答案记录（草稿可为空）")
        assets = {asset["id"]: asset for asset in bundle["assets"]}
        for row in data["material"]:
            if row["kind"] not in {"text", "pdf", "video", "presentation"} or row["status"] not in {"ready", "failed", "missing"}:
                raise PackageError("资料类型或状态无效")
            if row["error"] is not None and not isinstance(row["error"], str):
                raise PackageError("资料错误信息无效")
            if row["asset_id"] is not None and row["asset_id"] not in assets:
                raise PackageError("资料引用缺失资源")
            if "preview_key" in row["content"] or "storage_key" in row["content"]:
                raise PackageError("课程包不能包含服务器存储键")
            if row["preview_asset_id"] is not None:
                preview_asset = assets.get(row["preview_asset_id"])
                if not preview_asset or preview_asset["media_type"] != "application/pdf":
                    raise PackageError("转换预览必须引用实际PDF资源")
                validate_upload(root / preview_asset["path"], ".pdf")
            if row["kind"] != "text" and row["asset_id"] is None:
                raise PackageError("完整课程包不能包含缺失媒体")
            pages = row["content"].get("pages", [])
            if not isinstance(pages, list) or len(pages) > 10000:
                raise PackageError("资料页数据无效")
            ids, numbers = set(), set()
            for page in pages:
                if not isinstance(page, dict) or type(page.get("id")) is not int or type(page.get("page_no")) is not int:
                    raise PackageError("资料页需要原始整数ID与页码")
                if page["id"] in ids or page["page_no"] in numbers or page["id"] < 1 or page["page_no"] < 1:
                    raise PackageError("资料页重复或页码无效")
                ids.add(page["id"])
                numbers.add(page["page_no"])
            if len(row["chapter_ids"]) != len(set(row["chapter_ids"])):
                raise PackageError("资料章节关联重复")
            points = row["task_points"]
            if not isinstance(points, list) or len(points) != len(row["chapter_ids"]):
                raise PackageError("每个资料章节关联需要一条任务点配置")
            for point in points:
                keys = {"chapter_id", "task_role", "rule", "order_index"}
                _object(point, keys, keys)
                if point["task_role"] not in {"required","optional","reference"} or type(point["order_index"]) is not int or point["order_index"] < 0:
                    raise PackageError("资料必读设置或顺序无效")
                validate_rule(point["rule"], SimpleNamespace(**row), point["task_role"])
            if {p["chapter_id"] for p in points} != set(row["chapter_ids"]):
                raise PackageError("资料任务点归属与章节不一致")
            if row["asset_id"]:
                asset = assets[row["asset_id"]]
                from app.materials.uploads import KINDS

                suffix = Path(asset["path"]).suffix.lower()
                if KINDS.get(suffix) != row["kind"]:
                    raise PackageError("资料类型与资源文件不匹配")
                if row["kind"] == "presentation" and row["status"] == "ready" and not row["preview_asset_id"]:
                    text_only = suffix == ".pptx" and any(isinstance(page.get("text"), str) and page["text"].strip() for page in pages)
                    if not text_only:
                        raise PackageError("已就绪演示文稿缺少转换预览PDF或可读页文本")
                validate_upload(root / asset["path"], suffix)
        for key, row in converted["question"].items():
            structure = row.get("structure")
            if is_v2(structure):
                if bundle["manifest"]["schema_version"] != 6:
                    raise PackageError("多用例题必须使用格式 6 的课程包")
                answer = secret_map[key]["answer"]
                if isinstance(answer, dict) and "verification" in answer:
                    raise PackageError("课程包不得携带原课程的验题凭证")
            if (row["kind"] == "code_compare" and isinstance(structure, dict)
                    and "programs" in structure and "input" not in structure):
                raise PackageError(f"代码辨析题「{key}」使用旧版表达式，请在来源课程完成升级后重新导出课程包")
            QuestionInput.model_validate({**row, **{field: secret_map[key][field] for field in ("answer", "hidden_cases")}}, strict=True)
            portable = indexed["question"][key]
            for point_id in portable["knowledge_point_ids"]:
                if indexed["knowledge_point"][point_id]["chapter_id"] not in portable["chapter_ids"]:
                    raise PackageError("题目知识点必须属于关联章节")
            source = portable["source"]
            if "page_no" in source and (
                "material_id" not in source
                or source["page_no"] not in {page["page_no"] for page in indexed["material"][source["material_id"]]["content"].get("pages", [])}
            ):
                raise PackageError("题目来源页不存在")
        inserted_page_qids = {
            qid
            for page in data["inserted_pages"]
            if isinstance(page, dict) and page.get("block_type", "exercise") == "exercise"
            for qid in (page.get("config") or {}).get("question_ids", ())
            if isinstance(qid, str)
        }
        chapter_assessment_qids: dict[str, set[str]] = {}
        chapter_practice_qids: dict[str, set[str]] = {}
        for row in data["activity"]:
            content = row["content"]
            if row["kind"] not in {"practice", "assessment"} or type(content.get("required", True)) is not bool:
                raise PackageError("任务点类型或必做设置无效")
            if row["kind"] == "practice" and content.get("practice_kind") not in {"objective", "programming"}:
                raise PackageError("请选择客观题或编程题练习")
            if row["kind"] == "assessment" and content.get("required", True) is False:
                raise PackageError("测验必须完成")
            if type(content.get("published", True)) is not bool or type(content.get("order_index", 0)) is not int or not 0 <= content.get("order_index", 0) <= 100000:
                raise PackageError("活动发布状态或顺序无效")
            if content.get("published", True) and not row["question_ids"] and "practice_rules" not in content:
                raise PackageError("发布的练习和测验至少需要一道题")
            if "practice_rules" in row["content"]:
                validate_practice(converted["activity"][row["id"]], converted, maps, inserted_qids=inserted_page_qids)
            if "question_ids" in row["content"]:
                raise PackageError("活动题集只能声明于结构化question_ids关联")
            if len(set(row["question_ids"])) != len(row["question_ids"]):
                raise PackageError("活动题目重复")
            for question_id in row["question_ids"]:
                question = indexed["question"][question_id]
                if row["kind"] == "practice" and (content["practice_kind"] == "programming") != (question["kind"] == "python"):
                    raise PackageError("题型与练习类别不一致")
                if row["kind"] == "practice" and question["kind"] == "python" and not question["samples"]:
                    raise PackageError("固定编程题须配置至少一个公开样例")
                if row["kind"] == "practice" and (question.get("source") or {}).get("usage") == "assessment":
                    raise PackageError("测验专用题目不能用于练习活动")
                if question["kind"] in PRACTICE_ONLY_KINDS and row["kind"] != "practice":
                    raise PackageError("练习专用题不能用于测验")
                if row["chapter_id"] not in question["chapter_ids"] or question["status"] != "ready":
                    raise PackageError("活动题目必须已就绪并属于当前章节")
            if row["kind"] == "assessment":
                chapter_assessment_qids.setdefault(row["chapter_id"], set()).update(row["question_ids"])
            elif row["kind"] == "practice":
                chapter_practice_qids.setdefault(row["chapter_id"], set()).update(row["question_ids"])
        for assessment_qids in chapter_assessment_qids.values():
            if assessment_qids & set().union(*chapter_practice_qids.values()):
                raise PackageError("同一课程内测验与练习不能共用相同题目")
        from collections import Counter
        required = Counter(p["chapter_id"] for material in data["material"] for p in material["task_points"]
                           if p["task_role"] == "required")
        required.update(a["chapter_id"] for a in data["activity"] if a["kind"] == "practice" and
                        a["content"].get("required", True) and a["content"].get("published", True))
        for chapter in data["chapter"]:
            threshold = chapter.get("boss_star_threshold")
            if threshold is not None and (type(threshold) is not int or not 0 <= threshold <= 3 * required[chapter["id"]]):
                raise PackageError("章节星级门槛超出必做任务满星范围")
        from app.material_blocks.contracts import CreatePage, OBJECTIVE_KINDS
        used = set()
        boss_ids = set().union(*chapter_assessment_qids.values())
        for page in data["inserted_pages"]:
            key = page["id"]
            if not _short(key) or key in used:
                raise PackageError("随堂插页标识无效或重复")
            used.add(key)
            material = indexed["material"][page["material_id"]]
            numbers = {p["page_no"] for p in material["content"].get("pages", [])}
            fields = remap_references({k: v for k, v in page.items() if k not in {"id", "material_id"}}, maps)
            item = CreatePage.model_validate(fields)
            if material["kind"] not in {"presentation", "pdf"} or item.after_page_no not in numbers or (
                    item.review_page_no is not None and item.review_page_no not in numbers):
                raise PackageError("随堂插页必须引用有效课件页码")
            ids = page["config"]["question_ids"]
            if len(set(ids)) != len(ids) or set(ids) & boss_ids or any(
                indexed["question"][q]["kind"] not in OBJECTIVE_KINDS or indexed["question"][q]["status"] != "ready"
                or indexed["question"][q]["source"].get("usage") == "assessment" for q in ids
            ):
                raise PackageError("随堂插页须选取就绪的非测验客观题")
        course = bundle["course"]
        _object(course, {"schema_version", "title"}, {"schema_version", "title"})
        if type(course["schema_version"]) is not int or course["schema_version"] != bundle["manifest"]["schema_version"] or not _short(course["title"], 200):
            raise PackageError("课程目录格式无效")
        from app.course_packages.exams import validate_exams
        from app.course_packages.narration_contract import validate_narrations

        validate_narrations(bundle, root)
        validate_exams(bundle)
    except (ValueError, TypeError, KeyError, AttributeError, RecursionError) as exc:
        if isinstance(exc, PackageError):
            raise
        raise PackageError(f"课程语义校验失败：{exc}") from exc
