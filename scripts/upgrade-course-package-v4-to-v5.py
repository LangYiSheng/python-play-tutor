"""Convert a private Format 4 course package offline.

Usage: python upgrade-course-package-v4-to-v5.py SOURCE DESTINATION
Both paths may be directories or ZIP archives. The destination must be new.
"""
import argparse
import json
import os
import shutil
import stat
import tempfile
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath

import yaml


def yaml_write(path, value):
    path.write_text(yaml.safe_dump(value, allow_unicode=True, sort_keys=False), encoding="utf-8")


def unpack(source, root):
    if source.is_dir():
        for path in [source, *source.rglob("*")]:
            if path.is_symlink() or getattr(path.lstat(), "st_file_attributes", 0) & 0x400:
                raise ValueError("源目录不能包含链接")
        shutil.copytree(source, root)
        return
    with zipfile.ZipFile(source) as archive:
        seen = set()
        files = archive.infolist()
        if len(files) > 100000 or sum(item.file_size for item in files) > 8 * 1024**3:
            raise ValueError("ZIP 文件数量或解包大小超限")
        for item in files:
            path = PurePosixPath(item.filename)
            dest = root.joinpath(*path.parts)
            if (not path.parts or path.is_absolute() or ".." in path.parts or chr(92) in item.filename or ":" in item.filename
                    or dest.resolve() == root or not dest.resolve().is_relative_to(root)
                    or any(part.endswith((" ", ".")) or Path(part).is_reserved() for part in path.parts)
                    or stat.S_ISLNK(item.external_attr >> 16) or item.filename.casefold() in seen):
                raise ValueError("ZIP 内含无效、重复或不安全路径")
            seen.add(item.filename.casefold())
            if item.is_dir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(item) as src, dest.open("xb") as out:
                    shutil.copyfileobj(src, out)


def upgrade(root):
    manifest_path = root / "manifest.yaml"
    manifest = yaml.safe_load(manifest_path.read_text(encoding="utf-8-sig"))
    if type(manifest.get("schema_version")) is not int or manifest["schema_version"] != 4:
        raise ValueError("输入必须是 Format 4 课程包")
    counts = Counter()
    manifest["schema_version"] = 5
    caps = manifest["requires"]["capabilities"]
    if "chapter_stars" not in caps:
        caps.append("chapter_stars")
    yaml_write(manifest_path, manifest)
    path = root / "curriculum/course.yaml"
    course = yaml.safe_load(path.read_text(encoding="utf-8-sig"))
    course["schema_version"] = 5
    yaml_write(path, course)
    path = root / "content/materials.jsonl"
    materials = [json.loads(line) for line in path.read_text(encoding="utf-8-sig").splitlines() if line.strip()]
    for material in materials:
        for point in material["task_points"]:
            required = point.pop("required")
            if type(required) is not bool:
                raise ValueError("资料 required 必须是布尔值")
            point["task_role"] = "required" if required else "optional"
            if material["kind"] in {"video", "text"}:
                point.update(task_role="reference", rule={})
                counts["reference_tasks"] += 1
            counts["converted_task_points"] += 1
    path.write_text("".join(json.dumps(row, ensure_ascii=False) + chr(10) for row in materials), encoding="utf-8")
    removed = []
    activities = []
    for path in sorted((root / "content/activities").glob("*.yaml")):
        activity = yaml.safe_load(path.read_text(encoding="utf-8-sig"))
        content = activity["content"]
        rules = content.get("practice_rules")
        if activity["kind"] == "practice" and content.get("practice_kind") == "programming" and rules is not None:
            removed.append(activity["id"])
            path.unlink()
            continue
        if rules is not None:
            if "retry_interval" in rules:
                del rules["retry_interval"]
                counts["removed_retry_intervals"] += 1
            for goal in rules["goals"]:
                goal.get("by_kind", {}).pop("python", None)
        if activity["kind"] == "assessment":
            content["required"] = True
            counts["boss_assessments"] += 1
        activities.append((path, activity))
    practice_qids = {
        qid for _, act in activities if act["kind"] == "practice" for qid in (act.get("question_ids") or [])
    }
    overlap_qids = sorted({
        qid for _, act in activities if act["kind"] == "assessment" for qid in (act.get("question_ids") or [])
    } & practice_qids)
    if overlap_qids:
        q_files = sorted((root / "content/questions").glob("*.jsonl"))
        q_by_id = {}
        for qf in q_files:
            for line in qf.read_text(encoding="utf-8-sig").splitlines():
                if line.strip():
                    row = json.loads(line)
                    q_by_id[row["id"]] = row
        s_path = root / "content/secrets/answers.jsonl"
        s_rows = (
            [json.loads(line) for line in s_path.read_text(encoding="utf-8-sig").splitlines() if line.strip()]
            if s_path.exists()
            else []
        )
        s_by_id = {row["id"]: row for row in s_rows}
        remap = {}
        cloned_q = []
        cloned_s = []
        for qid in overlap_qids:
            if qid not in q_by_id:
                continue
            new_id = f"{qid}-boss"
            idx = 2
            while new_id in q_by_id or new_id in remap.values():
                new_id = f"{qid}-boss-{idx}"
                idx += 1
            remap[qid] = new_id
            q_copy = json.loads(json.dumps(q_by_id[qid], ensure_ascii=False))
            q_copy["id"] = new_id
            q_copy.setdefault("source", {})["usage"] = "assessment"
            cloned_q.append(q_copy)
            if qid in s_by_id:
                s_copy = json.loads(json.dumps(s_by_id[qid], ensure_ascii=False))
                s_copy["id"] = new_id
                cloned_s.append(s_copy)
        if cloned_q and q_files:
            with q_files[-1].open("a", encoding="utf-8") as out:
                for row in cloned_q:
                    out.write(json.dumps(row, ensure_ascii=False) + "\n")
            if cloned_s and s_path.exists():
                with s_path.open("a", encoding="utf-8") as out:
                    for row in cloned_s:
                        out.write(json.dumps(row, ensure_ascii=False) + "\n")
            for _, act in activities:
                if act["kind"] == "assessment" and act.get("question_ids"):
                    act["question_ids"] = [remap.get(qid, qid) for qid in act["question_ids"]]
            counts["cloned_assessment_questions"] += len(cloned_q)
    for path, activity in activities:
        yaml_write(path, activity)
    (root / "content/inserted-pages.jsonl").touch(exist_ok=False)
    return {"schema_version": 5, **counts, "removed_programming_activities": removed}


def convert(source, destination):
    source, destination = source.resolve(strict=True), destination.resolve()
    if destination.exists() or destination.is_relative_to(source):
        raise ValueError("请指定源目录以外的新目标路径")
    destination.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        root = Path(temp) / "package"
        unpack(source, root)
        summary = upgrade(root)
        if destination.suffix.lower() == ".zip":
            archive = Path(temp) / "output.zip"
            with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as out:
                for path in sorted(root.rglob("*")):
                    if path.is_file():
                        out.write(path, path.relative_to(root))
            os.link(archive, destination)
        else:
            root.rename(destination)
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(convert(args.source, args.destination), ensure_ascii=False, indent=2))
    except (OSError, ValueError, KeyError, yaml.YAMLError, zipfile.BadZipFile) as exc:
        parser.exit(1, f"升级失败：{exc}\n")
