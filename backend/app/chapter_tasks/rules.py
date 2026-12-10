"""Validate portable reading requirements and evaluate the actual material evidence."""
from collections.abc import Mapping
from fractions import Fraction
from typing import Any


def validate_rule(rule: Any, material: Any, task_role: str = "required") -> None:
    if not isinstance(rule, dict) or set(rule) - {"scope", "start_page", "end_page", "count", "minimum_seconds"}:
        raise ValueError("资料任务点条件无效")
    for key in ("minimum_seconds", "start_page", "end_page", "count"):
        if key in rule and (type(rule[key]) is not int or not 1 <= rule[key] <= 86400):
            raise ValueError("页数与时长须为正整数")
    if material.kind not in {"pdf", "presentation"}:
        if task_role != "reference" or rule:
            raise ValueError("视频和文本只能作为参考资料")
        return
    if task_role not in {"required", "optional"}:
        raise ValueError("课件必须选择必做或选做")
    pages = {p["page_no"] for p in material.content.get("pages", [])}
    if task_role == "required" and not pages:
        raise ValueError("必读资料需要可阅读的页面")
    scope = rule.get("scope")
    extras = set(rule) - {"scope", "minimum_seconds"}
    if scope == "range":
        if extras != {"start_page", "end_page"} or rule["end_page"] < rule["start_page"] or not {rule["start_page"], rule["end_page"]} <= pages:
            raise ValueError("阅读页范围无效")
    elif scope == "count":
        if extras != {"count"} or rule["count"] > len(pages):
            raise ValueError("要求的页数超出实际页数")
    elif scope not in (None, "all") or extras:
        raise ValueError("阅读条件与范围不匹配")


def reading_task(link: Any, material: Any, evidence: Mapping[str, Any]) -> dict[str, Any]:
    rule = link.rule or {}
    seconds = int(rule.get("minimum_seconds", 0))
    visited_pages: list[int] = []
    visited_page_ids: list[Any] = []
    pages = material.content.get("pages", [])
    scope = rule.get("scope", None if seconds else "all")
    valid = {p["id"] for p in pages if scope != "range" or rule["start_page"] <= p["page_no"] <= rule["end_page"]}
    page_total = int(rule.get("count") or 0) if scope == "count" else (len(valid) if scope else 0)
    visited = set(evidence.get("pages", []))
    for p in sorted((p for p in pages if p["id"] in visited), key=lambda p: p["page_no"]):
        visited_pages.append(p["page_no"])
        visited_page_ids.append(p["id"])
    page_count = min(page_total, len(valid.intersection(visited)))
    elapsed = evidence.get("seconds", 0)
    current, total, unit = page_count, page_total, "页"
    if seconds and page_count >= page_total:
        current, total, unit = min(int(elapsed), seconds), seconds, "秒"
    complete = bool(seconds or page_total) and page_count >= page_total and elapsed >= seconds
    return {"id": f"reading:{link.chapter_id}:{material.id}", "material_id": material.id, "kind": "reading",
            "title": material.title, "rule": rule, "task_role": link.task_role, "required": link.task_role == "required", "completed": complete and material.status == "ready",
            "locked": False, "lock_reason": None, "current": current, "total": total, "unit": unit,
            "read_count": page_count, "read_total": page_total, "seconds": int(elapsed), "required_seconds": seconds,
            "page_id": evidence.get("page_id"), "visited_pages": visited_pages, "visited_page_ids": visited_page_ids}


def reading_next_star_hint(task: Mapping[str, Any], stars: int, material_status: str) -> str | None:
    if stars >= 3 or material_status != "ready":
        return None
    if task["read_count"] < task["read_total"] or task["seconds"] < task["required_seconds"]:
        return "继续阅读，完成课件的阅读要求"
    if task["inline_exercise_answered"] < task["inline_exercise_total"]:
        return "完成剩余的随堂小测"
    mistakes = task["inline_exercise_total"] - task["inline_exercise_correct"]
    if mistakes:
        return f"改正 {mistakes} 道随堂小测错题可得 3 星"
    return None


def reading_ratio(task: Mapping[str, Any]) -> Fraction:
    ratios = [Fraction(task["read_count"], task["read_total"])] if task["read_total"] else []
    if task["required_seconds"]:
        ratios.append(Fraction(str(task["seconds"])) / task["required_seconds"])
    return min([Fraction(1), *ratios]) if ratios else Fraction(0)
