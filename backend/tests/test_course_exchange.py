"""Portable private exchanges preserve definitions and isolate classroom learning state."""
import app.course_packages.apply as course_packages_apply
import app.course_packages.paths as course_packages_paths
from uuid import uuid4
import zipfile

import pytest
from sqlalchemy import select

from app.course_packages.reader import load_bundle
from fixture_archive import unpack_archive
from fixture_package import chapter_task_fixture
from app.course_instances import content_mapping

from fixture_instances import clone_current_course
from app.course_packages.manifest import PackageError
from app.models import (LearningRecord, Classroom, CourseInstance, Material, Question, QuestionSecret)


def test_directory_package_rejects_world_definitions(client, teacher, exchange, tmp_path):
    import io
    root = tmp_path / "retired-world"
    with zipfile.ZipFile(io.BytesIO(export(client, teacher, exchange[0]))) as archive:
        archive.extractall(root)
    load_bundle(root)
    retired = root / "world" / "flows" / "legacy.yaml"
    retired.parent.mkdir(parents=True)
    retired.write_text("id: old", encoding="utf8")
    with pytest.raises(PackageError, match="未识别配置"):
        load_bundle(root)


@pytest.fixture
def exchange(db, classroom, teacher, monkeypatch, tmp_path):
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "storage"))
    monkeypatch.setenv("REBORN_COURSE_EXCHANGE_ROOT", str(tmp_path / "exchange"))
    original = db.get(Classroom, classroom["id"])
    instance = original.course
    chapter_task_fixture(db, instance)
    db.add(Question(id=f"draft-{uuid4().hex}", stable_id="unassigned-draft", course_instance_id=instance.id,
                    owner_id=teacher["id"], title="未分配草稿", kind="boolean", prompt="待审核", source_type="ai_generated",
                    status="draft", options=[], samples=[], source={}))
    db.flush()
    draft = db.scalar(select(Question).where(Question.course_instance_id == instance.id, Question.stable_id == "unassigned-draft"))
    db.add(QuestionSecret(question_id=draft.id, answer=True, hidden_cases=[]))
    target = Classroom(name="新班级", course=CourseInstance(name="空课程", teacher_id=teacher["id"], package_id="new", package_version="1"), join_code=uuid4().hex[:24])
    db.add(target)
    db.commit()
    return instance, target


def endpoint(cid, suffix):
    return f"/api/teacher/courses/{cid}/{suffix}"


def export(client, teacher, instance):
    response = client.get(endpoint(instance.id, "export"), headers=teacher["headers"])
    assert response.status_code == 200, response.text
    from app.course_packages.paths import exchange_root
    import io
    root = exchange_root() / response.json()["directory"]
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for path in root.rglob("*"):
            if path.is_file():
                archive.write(path, path.relative_to(root).as_posix())
    return buffer.getvalue()


def preview(client, teacher, cid, payload):
    from app.course_packages.paths import exchange_root
    from app.course_packages.catalog import mounted_catalog
    from app.course_packages.contracts import LIMITS
    root = exchange_root()
    archive = root / f"{uuid4().hex}.zip"
    archive.write_bytes(payload)
    folder = root / f"fixture-{uuid4().hex}"
    folder.mkdir()
    unpack_archive(archive, folder)
    archive.unlink()
    items, _ = mounted_catalog(root, LIMITS)
    key = next(item["key"] for item in items if item["path"] == folder)
    response = client.post(endpoint(cid, "imports/available/preview"), headers=teacher["headers"], json={"package_key": key})
    assert response.status_code == 200, response.text
    return response.json()


def apply(client, teacher, cid, item, request_id=None):
    return client.post(endpoint(cid, f"imports/{item['id']}/apply"), headers=teacher["headers"],
                       json={"request_id": request_id or str(uuid4()), "expected_revision": item["expected_revision"]})


def test_complete_roundtrip_draft_private_answers_and_repeated_apply(client, db, teacher, exchange, tmp_path):
    from app.models import Activity, KnowledgePoint, MaterialChapter
    from app.content_relations import set_material_chapters

    source, target = exchange
    source_maps = content_mapping(db, source)
    source_activity = db.get(Activity, source_maps["activity"]["ch1-practice"])
    chapter_point = db.scalar(select(KnowledgePoint).where(
        KnowledgePoint.course_instance_id == source.id, KnowledgePoint.chapter_id == source_activity.chapter_id))
    assert chapter_point is not None
    point_stable_id = chapter_point.stable_id or str(chapter_point.id)
    source_activity.content = {**source_activity.content, "knowledge_point_ids": [chapter_point.id]}
    extra = Material(stable_id="optional-notes", course_instance_id=source.id, owner_id=teacher["id"], title="可选补充", kind="pdf",
                     status="ready", content={"pages": [{"id": 42, "page_no": 1, "title": "补充", "text": "保留可选要求"}]})
    from app.materials.storage import get_storage
    extra.storage_key = "private/optional.pdf"
    pdf = tmp_path / "optional.pdf"
    pdf.write_bytes(b"%PDF-1.4\nexample\n%%EOF")
    get_storage().put(extra.storage_key, pdf)
    db.add(extra)
    db.flush()
    set_material_chapters(db, extra.id, [source_activity.chapter_id])
    link = db.get(MaterialChapter, (extra.id, source_activity.chapter_id))
    link.task_role, link.rule, link.order_index = "required", {"scope": "count", "count": 1, "minimum_seconds": 4}, 1
    from app.material_blocks.models import MaterialInsertedPage
    from app.content_relations import activity_questions
    inline = activity_questions(db, source_activity)[0]
    db.add(MaterialInsertedPage(course_instance_id=source.id, material_id=extra.id, after_page_no=1, title="随堂小测",
        knowledge_point_id=chapter_point.id, review_page_no=1, config={"question_ids": [inline.id]}))
    db.commit()
    payload = export(client, teacher, source)
    item = preview(client, teacher, target.course_id, payload)
    assert item["expected_revision"] == target.course.revision and item["can_apply"]
    request_id = str(uuid4())
    response = apply(client, teacher, target.course_id, item, request_id)
    assert response.status_code == 200, response.text
    imported = db.get(CourseInstance, response.json()["instance_id"])
    assert imported.id == target.course_id
    maps = content_mapping(db, imported)
    imported_activity = db.get(Activity, maps["activity"]["ch1-practice"])
    assert imported_activity.content["knowledge_point_ids"] == [maps["knowledge_point"][point_stable_id]]
    assert imported_activity.content["practice_kind"] in {"objective", "programming"}
    link = db.get(MaterialChapter, (maps["material"]["optional-notes"], imported_activity.chapter_id))
    assert link.task_role == "required" and link.order_index == 1 and link.rule == {"scope":"count","count":1,"minimum_seconds":4}
    assert "unassigned-draft" in maps["question"]
    question = db.get(Question, maps["question"]["unassigned-draft"])
    assert question.status == "draft" and question.source_type == "ai_generated"
    assert db.get(QuestionSecret, question.id).answer is True
    assert apply(client, teacher, target.course_id, item, request_id).json()["duplicate"] is True
    assert apply(client, teacher, target.course_id, item).status_code == 409
    again = export(client, teacher, imported)
    bundles = []
    for i, raw in enumerate((payload, again)):
        archive, directory = tmp_path / f"{i}.zip", tmp_path / str(i)
        archive.write_bytes(raw)
        directory.mkdir()
        unpack_archive(archive, directory)
        bundles.append(load_bundle(directory))
    for kind in bundles[0]["data"]:
        assert sorted(bundles[0]["data"][kind], key=lambda row: row["id"]) == sorted(bundles[1]["data"][kind], key=lambda row: row["id"]), kind
    assert bundles[0]["secrets"] == bundles[1]["secrets"]
    assert not db.scalars(select(LearningRecord).where(LearningRecord.classroom_id == target.id)).all()


def test_revision_conflict_and_wrong_class_preview_rejected(client, db, teacher, exchange):
    source, target = exchange
    item = preview(client, teacher, source.id, export(client, teacher, source))
    assert apply(client, teacher, target.course_id, item).status_code == 404
    source.revision += 1
    db.commit()
    assert apply(client, teacher, source.id, item).status_code == 409


def test_same_package_keeps_material_evidence_and_stable_ids(client, db, teacher, student, exchange):
    from app.models import MaterialChapter, MaterialParticipation
    source, _ = exchange
    maps = content_mapping(db, source)
    material = db.get(Material, maps["material"]["186"])
    chapter_id = db.scalar(select(MaterialChapter.chapter_id).where(MaterialChapter.material_id == material.id))
    room_id = db.scalar(select(Classroom.id).where(Classroom.course_id == source.id))
    page = material.content["pages"][0]["id"]
    progress = MaterialParticipation(user_id=student["id"], classroom_id=room_id, chapter_id=chapter_id,
                                     material_id=material.id, evidence={"pages":[page], "seconds":5})
    db.add(progress)
    db.commit()
    item = preview(client, teacher, source.id, export(client, teacher, source))
    assert apply(client, teacher, source.id, item).status_code == 200
    db.refresh(progress)
    assert progress.evidence == {"pages":[page], "seconds":5}
    assert content_mapping(db, source) == maps


def test_missing_media_blocks_complete_export(client, db, teacher, exchange):
    source, _ = exchange
    material = db.scalar(select(Material).where(Material.course_instance_id == source.id))
    material.kind, material.storage_key = "pdf", "missing/file.pdf"
    db.commit()
    response = client.get(endpoint(source.id, "export"), headers=teacher["headers"])
    assert response.status_code == 422


def test_student_cannot_export_private_answers(client, student, exchange):
    source, target = exchange
    assert client.get(endpoint(source.id, "export"), headers=student["headers"]).status_code == 403
    assert client.post(endpoint(target.course_id, "imports/available/preview"), headers=student["headers"],
                       json={"package_key": "mounted-" + "0" * 64}).status_code == 403


def rewrite_archive(payload, transform):
    from io import BytesIO
    source, result = BytesIO(payload), BytesIO()
    with zipfile.ZipFile(source) as archive:
        entries = {name: archive.read(name) for name in archive.namelist()}
    transform(entries)
    with zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, raw in entries.items():
            archive.writestr(name, raw)
    return result.getvalue()


def test_old_format_rejected_and_class_schedule_is_local(client, teacher, exchange, classroom, tmp_path):
    import yaml
    course, _ = exchange
    payload = export(client, teacher, course)
    def downgrade(entries):
        manifest = yaml.safe_load(entries["manifest.yaml"])
        manifest["schema_version"] = 3
        entries["manifest.yaml"] = yaml.safe_dump(manifest).encode()
    archive = tmp_path / "old.zip"
    archive.write_bytes(rewrite_archive(payload, downgrade))
    directory = tmp_path / "old"
    directory.mkdir()
    unpack_archive(archive, directory)
    with pytest.raises(PackageError):
        load_bundle(directory)
    before = client.get(f"/api/teacher/classrooms/{classroom['id']}/releases", headers=teacher["headers"]).json()
    item = preview(client, teacher, course.id, payload)
    assert apply(client, teacher, course.id, item).status_code == 200
    assert client.get(f"/api/teacher/classrooms/{classroom['id']}/releases", headers=teacher["headers"]).json() == before


def test_real_media_and_unassigned_sources_roundtrip(client, db, teacher, exchange, tmp_path):
    import hashlib
    import json
    from app.course_exchange_models import CoursePackageState
    from app.materials.storage import get_storage
    source, target = exchange
    material = db.scalar(select(Material).where(Material.course_instance_id == source.id))
    raw = "这是真实课件原文件".encode()
    original = tmp_path / "original.txt"
    original.write_bytes(raw)
    get_storage().put("test/original.txt", original)
    material.storage_key = "test/original.txt"
    db.commit()
    payload = export(client, teacher, source)
    extra = b"unused source, retained for editing"
    def attach(entries):
        asset = {"id": "unused-source", "path": "assets/documents/unused.txt", "media_type": "text/plain",
                 "size_bytes": len(extra), "sha256": hashlib.sha256(extra).hexdigest(),
                 "source": "author original", "license": "CC BY 4.0"}
        entries["assets/index.jsonl"] += (json.dumps(asset) + "\n").encode()
        entries[asset["path"]] = extra
    payload = rewrite_archive(payload, attach)
    item = preview(client, teacher, target.course_id, payload)
    result = apply(client, teacher, target.course_id, item)
    assert result.status_code == 200, result.text
    imported = db.get(CourseInstance, result.json()["instance_id"])
    assets = db.get(CoursePackageState, imported.id).configuration["_assets"]
    assert any(asset["id"] == "unused-source" and asset["license"] == "CC BY 4.0" for asset in assets)
    from io import BytesIO
    with zipfile.ZipFile(BytesIO(export(client, teacher, imported))) as archive:
        index = [json.loads(line) for line in archive.read("assets/index.jsonl").decode().splitlines()]
        assert {archive.read(asset["path"]) for asset in index} == {raw, extra}
        assert all("storage_key" not in asset for asset in index)


@pytest.mark.parametrize("change", ["dangling", "duplicate", "unknown", "task_rule", "answer"])
def test_invalid_domain_package_never_creates_instance(client, db, teacher, exchange, change, tmp_path):
    import json
    source, target = exchange
    def corrupt(entries):
        if change == "unknown":
            entries["curriculum/secret-config.yaml"] = b"credentials: forbidden"
        elif change == "duplicate":
            entries["manifest.yaml"] += b"\nname: duplicate\n"
        elif change == "answer":
            entries["content/secrets/answers.jsonl"] = b""
        elif change == "dangling":
            rows = [json.loads(line) for line in entries["content/materials.jsonl"].decode().splitlines()]
            rows[0]["chapter_ids"] = ["missing-chapter"]
            entries["content/materials.jsonl"] = ("\n".join(json.dumps(row) for row in rows)).encode()
        else:
            path = "content/materials.jsonl"
            rows = [json.loads(line) for line in entries[path].decode().splitlines()]
            task = next(task for row in rows for task in row["task_points"])
            task["rule"] = {"scope":"range","start_page":12,"end_page":1}
            entries[path] = ("\n".join(json.dumps(row) for row in rows)).encode()
    payload = rewrite_archive(export(client, teacher, source), corrupt)
    archive = tmp_path / "invalid.zip"
    archive.write_bytes(payload)
    root = tmp_path / "invalid"
    root.mkdir()
    unpack_archive(archive, root)
    with pytest.raises(PackageError):
        load_bundle(root)
    assert db.get(CourseInstance, target.course_id).revision == 1


def test_history_blocks_course_replacement_and_removal(client, db, teacher, student, exchange):
    import json
    import yaml
    source, _ = exchange
    maps = content_mapping(db, source)
    db.add(LearningRecord(user_id=student["id"], classroom_id=db.scalar(select(Classroom.id).where(Classroom.course_id == source.id)),
                            activity_id=maps["activity"]["ch1-practice"], data={"visited_pages":[10715]}))
    db.commit()
    original = export(client, teacher, source)
    def replace(entries):
        manifest = yaml.safe_load(entries["manifest.yaml"])
        manifest["package_id"] = "other-package"
        entries["manifest.yaml"] = yaml.safe_dump(manifest).encode()
    def remove(entries):
        for name in ("content/questions/questions-001.jsonl", "content/secrets/answers.jsonl"):
            rows = [json.loads(line) for line in entries[name].decode().splitlines()]
            entries[name] = ("\n".join(json.dumps(row) for row in rows if row["id"] != "unassigned-draft") + "\n").encode()
    for transform in (replace, remove):
        item = preview(client, teacher, source.id, rewrite_archive(original, transform))
        assert not item["can_apply"] and item["blockers"]
        assert apply(client, teacher, source.id, item).status_code == 409
    assert content_mapping(db, source)["question"]["unassigned-draft"] == maps["question"]["unassigned-draft"]


def test_compatible_package_update_ends_only_impacted_rounds_and_rechecks_preview(client, db, teacher, student, exchange):
    import json
    from app.content_relations import activity_questions
    from app.models import AssessmentAttempt, PracticeRound, PracticeRoundItem, TaskStarBest
    from fixture_rounds import recorded_round

    course, _ = exchange
    maps = content_mapping(db, course)
    room = db.scalar(select(Classroom.id).where(Classroom.course_id == course.id))
    practice = maps["activity"]["ch1-practice"]
    question = activity_questions(db, practice)[0]
    aid = maps["activity"]["ch1-assessment"]
    draft = AssessmentAttempt(user_id=student["id"], classroom_id=room, activity_id=aid, question_ids=[], state="draft")
    fields = dict(user_id=student["id"], classroom_id=room, activity_id=practice, items=[{"question_id": question.id}])
    old = recorded_round(db, **fields)
    old.status, old.stars_earned = "completed", 2
    db.flush()
    current = recorded_round(db, **fields)
    best = TaskStarBest(user_id=student["id"], classroom_id=room, chapter_id=current.chapter_id, task_key=practice,
                        task_kind="objective", best_stars=2)
    arena = PracticeRound(user_id=student["id"], classroom_id=room, mode="arena", total_count=1)
    db.add_all([arena, best, draft])
    db.flush()
    db.add(PracticeRoundItem(round_id=arena.id, question_id=question.id, position=0, slot_index=0))
    db.commit()
    original = export(client, teacher, course)
    assert preview(client, teacher, course.id, original)["ending_sessions"] == 0

    def edit(entries):
        for path in entries:
            if path.startswith("content/questions/"):
                rows = [json.loads(line) for line in entries[path].decode().splitlines()]
                for row in rows:
                    if row["id"] == question.stable_id:
                        row["prompt"] = "新版题面 " + row["prompt"]
                entries[path] = ("\n".join(json.dumps(row) for row in rows) + "\n").encode()

    changed = rewrite_archive(original, edit)
    item = preview(client, teacher, course.id, changed)
    assert item["can_apply"] and item["ending_sessions"] == 2
    assert any("训练场 1 个" in warning for warning in item["warnings"])
    assert old.status == "completed" and current.status == arena.status == "in_progress"
    current.revision += 1
    db.commit()
    assert apply(client, teacher, course.id, item).status_code == 409
    assert current.status == "in_progress" and not question.prompt.startswith("新版题面")
    fresh = preview(client, teacher, course.id, changed)
    saved = apply(client, teacher, course.id, fresh)
    assert saved.status_code == 200, saved.text
    db.expire_all()
    assert current.status == arena.status == "abandoned"
    assert old.status == "completed" and old.stars_earned == best.best_stars == 2
    assert question.prompt.startswith("新版题面")
    assert draft.question_ids == [] and draft.revision == 0


def test_package_same_id_protects_incompatible_type_and_practice_to_exam(db, student, exchange):
    from copy import deepcopy
    from app.content_relations import activity_questions
    from app.course_packages.impact import preview_impact
    from app.course_packages.snapshot import package_snapshot
    from fixture_rounds import recorded_round

    course, _ = exchange
    aid = content_mapping(db, course)["activity"]["ch1-practice"]
    question = activity_questions(db, aid)[0]
    room = db.scalar(select(Classroom.id).where(Classroom.course_id == course.id))
    recorded_round(db, user_id=student["id"], classroom_id=room, activity_id=aid, items=[{"question_id": question.id}])
    db.commit()
    data, secrets = package_snapshot(db, course)[:2]
    initial = {"data": data, "secrets": secrets, "assets": [],
               "manifest": {key: getattr(course, key) for key in ("package_id", "name", "package_version")}}
    changed = deepcopy(initial)
    next(q for q in changed["data"]["question"] if q["id"] == question.stable_id)["kind"] = "fill" if question.kind != "fill" else "boolean"
    assert any("改变题型" in message for message in preview_impact(db, course, changed)["blockers"])
    changed = deepcopy(initial)
    practice = next(a for a in changed["data"]["activity"] if a["id"] == "ch1-practice")
    practice["content"]["practice_kind"] = "programming" if practice["content"]["practice_kind"] == "objective" else "objective"
    assert any("练习类别" in message for message in preview_impact(db, course, changed)["blockers"])
    changed = deepcopy(initial)
    next(a for a in changed["data"]["activity"] if a["id"] == "ch1-assessment")["question_ids"].append(question.stable_id)
    assert any("不能选入测验" in message for message in preview_impact(db, course, changed)["blockers"])


def test_storage_failure_rolls_back_every_definition(client, db, teacher, exchange, tmp_path, monkeypatch):
    from app.course_exchange_models import CourseImportPreview
    from app.materials.storage import get_storage
    source, target = exchange
    material = db.scalar(select(Material).where(Material.course_instance_id == source.id))
    original = tmp_path / "original.txt"
    original.write_text("original", encoding="utf-8")
    adapter = get_storage()
    adapter.put("test/original.txt", original)
    material.storage_key = "test/original.txt"
    db.commit()
    item = preview(client, teacher, target.course_id, export(client, teacher, source))
    def fail_put(*args):
        raise OSError("simulated storage failure")
    monkeypatch.setattr(adapter, "put", fail_put)
    monkeypatch.setattr(course_packages_apply, "get_storage", lambda: adapter)
    response = apply(client, teacher, target.course_id, item)
    assert response.status_code == 422
    assert db.get(CourseInstance, target.course_id).revision == 1
    assert db.get(CourseImportPreview, item["id"]).result is None


def test_teacher_cannot_use_another_teachers_class_or_preview(client, db, teacher, exchange):
    from app.auth import issue
    from app.models import User
    source, target = exchange
    item = preview(client, teacher, target.course_id, export(client, teacher, source))
    other = User(student_id="91827461827365", name="其他教师", role="teacher", password_hash=db.get(User, teacher["id"]).password_hash)
    db.add(other)
    db.commit()
    headers = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    assert client.get(endpoint(source.id, "export"), headers=headers).status_code == 403
    assert client.post(endpoint(target.course_id, f"imports/{item['id']}/apply"), headers=headers,
                       json={"request_id": str(uuid4()), "expected_revision": 0}).status_code == 403


def test_request_id_deduplicates_across_new_previews(client, db, teacher, exchange):
    source, target = exchange
    payload = export(client, teacher, source)
    first = preview(client, teacher, target.course_id, payload)
    request_id = str(uuid4())
    result = apply(client, teacher, target.course_id, first, request_id)
    assert result.status_code == 200
    second = preview(client, teacher, target.course_id, payload)
    duplicate = apply(client, teacher, target.course_id, second, request_id)
    assert duplicate.status_code == 200 and duplicate.json()["duplicate"]
    assert duplicate.json()["revision"] == result.json()["revision"]


def test_assessment_question_order_can_change_with_existing_draft(client, db, teacher, student, exchange):
    import yaml
    from app.models import AssessmentAttempt
    source, _ = exchange
    maps = content_mapping(db, source)
    db.add(AssessmentAttempt(user_id=student["id"], classroom_id=db.scalar(select(Classroom.id).where(Classroom.course_id == source.id)),
                             activity_id=maps["activity"]["ch1-assessment"], state="draft", question_ids=[], answers={}, submission_ids={}))
    db.commit()
    def edit(entries):
        for name in entries:
            if name.startswith("content/activities/"):
                row = yaml.safe_load(entries[name])
                if row["id"] == "ch1-assessment":
                    row["question_ids"] = list(reversed(row["question_ids"]))
                    entries[name] = yaml.safe_dump(row).encode()
    item = preview(client, teacher, source.id, rewrite_archive(export(client, teacher, source), edit))
    assert item["can_apply"]
    saved = apply(client, teacher, source.id, item)
    assert saved.status_code == 200, saved.text
    db.expire_all()
    attempt = db.scalar(select(AssessmentAttempt).where(AssessmentAttempt.activity_id == maps["activity"]["ch1-assessment"]))
    assert attempt.state == "draft" and len(attempt.question_ids) > 0


def test_preview_resource_is_portable_and_storage_keys_are_private(client, db, teacher, exchange, tmp_path):
    import json
    from io import BytesIO
    from app.materials.storage import get_storage
    source, target = exchange
    material = db.scalar(select(Material).where(Material.course_instance_id == source.id))
    original, rendered = tmp_path / "original.ppt", tmp_path / "preview.pdf"
    original.write_bytes(bytes.fromhex("d0cf11e0a1b11ae1") + b"test original")
    rendered.write_bytes(b"%PDF-1.7\nprivate conversion test")
    get_storage().put("private/original.ppt", original)
    get_storage().put("private/preview.pdf", rendered)
    from app.models import MaterialChapter
    for link in db.scalars(select(MaterialChapter).where(MaterialChapter.material_id == material.id)):
        link.task_role = "optional"
    material.kind, material.storage_key = "presentation", "private/original.ppt"
    material.content = {**material.content, "preview_key": "private/preview.pdf"}
    db.commit()
    payload = export(client, teacher, source)
    with zipfile.ZipFile(BytesIO(payload)) as archive:
        rows = [json.loads(line) for line in archive.read("content/materials.jsonl").decode().splitlines()]
        item = next(row for row in rows if row["id"] == material.stable_id)
        assert item["preview_asset_id"] and "preview_key" not in item["content"]
        assert b"private/preview.pdf" not in archive.read("content/materials.jsonl")
    item = preview(client, teacher, target.course_id, payload)
    result = apply(client, teacher, target.course_id, item)
    assert result.status_code == 200, result.text
    imported = db.get(CourseInstance, result.json()["instance_id"])
    material_id = content_mapping(db, imported)["material"][material.stable_id]
    assert db.get(Material, material_id).content["preview_key"].startswith("course-assets/")


def test_exchange_files_persist_privately_after_response(client, teacher, exchange, monkeypatch, tmp_path):
    from app.course_packages.paths import exchange_root
    source, target = exchange
    payload = export(client, teacher, source)
    preview(client, teacher, target.course_id, payload)
    assert len(list(exchange_root().glob("export-*"))) == 1
    assert len(list((exchange_root() / "imports").iterdir())) == 1
    assert not list(exchange_root().glob("course-*"))


# This fixture creates and drops only a random schema in the explicitly configured
# isolated Reborn test database; production/default connections are never used.
from test_course_instances import pg_course_engine as pg_course_engine  # noqa: E402


def test_postgres_repeated_apply_is_serialized_and_idempotent(pg_course_engine, tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from datetime import timedelta
    from threading import Barrier
    from sqlalchemy.orm import Session
    from app.course_packages.contracts import ApplyInput, LIMITS
    from app.course_packages.service import apply_course
    from app.course_packages.paths import exchange_path
    from app.course_packages.writer import write_package
    from app.course_packages.catalog import copy_directory
    from app.course_exchange_models import CourseImportPreview
    from app.models import User, now
    from test_course_instances import classes
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "media"))
    monkeypatch.setenv("REBORN_COURSE_EXCHANGE_ROOT", str(tmp_path / "exchange"))
    with Session(pg_course_engine, expire_on_commit=False) as db:
        teacher_row, _, source, target = classes(db)
        instance = clone_current_course(db, source)
        chapter_task_fixture(db, instance)
        db.commit()
        directory = tmp_path / "package"
        directory.mkdir()
        write_package(db, instance, directory)
        staged = exchange_path("imports/parallel")
        digest = copy_directory(directory, staged, tmp_path, LIMITS)
        from app.course_packages.narrations import revision
        item = CourseImportPreview(teacher_id=teacher_row.id, course_id=target.course_id, expected_revision=1,
                                   archive_sha256=digest, storage_key="imports/parallel", summary={"narration_revision": revision(db, None)},
                                   expires_at=now() + timedelta(hours=1))
        db.add(item)
        db.commit()
        teacher_id, class_id, preview_id = teacher_row.id, target.course_id, item.id
    barrier, request_id = Barrier(2), uuid4()
    def perform():
        with Session(pg_course_engine) as db:
            user = db.get(User, teacher_id)
            barrier.wait(timeout=20)
            return apply_course(class_id, preview_id, ApplyInput(request_id=request_id, expected_revision=1), db, user)
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(lambda _: perform(), range(2)))
    assert sorted(row["duplicate"] for row in results) == [False, True]
    assert results[0]["instance_id"] == results[1]["instance_id"]
    with Session(pg_course_engine) as db:
        imported = db.scalar(select(CourseInstance).where(CourseInstance.id == class_id))
        assert imported.revision == 2
        assert len(db.scalars(select(CourseInstance).where(CourseInstance.id == class_id)).all()) == 1


def test_postgres_same_instance_reorders_and_removes_unreferenced_content(pg_course_engine, tmp_path, monkeypatch):
    from sqlalchemy.orm import Session
    from app.course_packages.apply import import_bundle
    from app.course_packages.writer import write_package
    from app.models import Chapter
    from test_course_instances import classes
    monkeypatch.setenv("REBORN_STORAGE_ROOT", str(tmp_path / "media"))
    with Session(pg_course_engine) as db:
        _, _, source, _ = classes(db)
        instance = clone_current_course(db, source)
        chapter_task_fixture(db, instance)
        db.add(Question(id="pg-disposable", stable_id="disposable", course_instance_id=instance.id, title="草稿", kind="boolean",
                        prompt="draft", status="draft", source_type="imported", options=[], samples=[], source={}))
        db.flush()
        db.add(QuestionSecret(question_id="pg-disposable", answer=None, hidden_cases=[]))
        db.commit()
        root = tmp_path / "package"
        root.mkdir()
        write_package(db, instance, root)
        bundle = load_bundle(root)
        bundle["data"]["question"] = [row for row in bundle["data"]["question"] if row["id"] != "disposable"]
        bundle["secrets"] = [row for row in bundle["secrets"] if row["id"] != "disposable"]
        first, second = bundle["data"]["chapter"][:2]
        first["order_index"], second["order_index"] = second["order_index"], first["order_index"]
        import_bundle(db, instance, bundle, root)
        db.commit()
        assert db.get(Question, "pg-disposable") is None
        mapping = content_mapping(db, instance)
        assert db.get(Chapter, mapping["chapter"][first["id"]]).order_index == first["order_index"]


def test_platform_roles_and_policy_are_excluded(client, db, teacher, exchange):
    from io import BytesIO
    source, target = exchange
    payload = export(client, teacher, source)
    with zipfile.ZipFile(BytesIO(payload)) as archive:
        assert not any(path.startswith(("assistant/", "world/")) for path in archive.namelist())
    item = preview(client, teacher, target.course_id, payload)
    assert apply(client, teacher, target.course_id, item).status_code == 200


@pytest.mark.parametrize("kind", ["directory"])
def test_available_mounted_package_uses_normal_preview_and_apply(client, db, teacher, exchange, kind):
    from app.course_packages.paths import exchange_root

    source, target = exchange
    payload = export(client, teacher, source)
    mounted = exchange_root() / "operator-course.zip"
    mounted.write_bytes(payload)
    if kind == "directory":
        folder = exchange_root() / "operator-course"
        folder.mkdir()
        unpack_archive(mounted, folder)
        mounted.unlink()
    listed = client.get(endpoint(target.course_id, "packages"), headers=teacher["headers"])
    assert listed.status_code == 200, listed.text
    items = listed.json()["items"]
    assert len(items) == 2 and all(item["source"] == "mounted" for item in items)
    items = [item for item in items if item["directory"] == "operator-course"]
    assert not {"path", "storage_key", "answers", "secrets"} & set(items[0])
    response = client.post(endpoint(target.course_id, "imports/available/preview"), headers=teacher["headers"],
                           json={"package_key": items[0]["key"]})
    assert response.status_code == 200, response.text
    item = response.json()
    assert item["expected_revision"] == target.course.revision and item["can_apply"]
    assert db.get(CourseInstance, target.course_id).revision == 1
    assert apply(client, teacher, target.course_id, item).status_code == 200
    assert db.scalar(select(CourseInstance).where(CourseInstance.id == target.course_id)).package_id == source.package_id


def test_historical_archive_preview_is_not_executed_but_receipts_are_preserved(client, db, teacher, exchange):
    from app.course_packages.paths import exchange_path
    from app.course_exchange_models import CourseImportPreview

    source, target = exchange
    payload = export(client, teacher, source)
    item = preview(client, teacher, target.course_id, payload)
    saved = db.get(CourseImportPreview, item["id"])
    saved.storage_key = f"imports/{uuid4().hex}.zip"
    archive = exchange_path(saved.storage_key)
    archive.write_bytes(payload)
    db.commit()
    request_id = str(uuid4())
    body = {"request_id": request_id, "expected_revision": item["expected_revision"]}
    url = endpoint(target.course_id, f"imports/{item['id']}/apply")
    response = client.post(url, headers=teacher["headers"], json=body)
    assert response.status_code == 422 and "重新预览" in response.text
    assert archive.read_bytes() == payload
    assert db.get(CourseImportPreview, saved.id).applied_request_id is None
    assert db.get(CourseInstance, target.course_id).revision == 1
    assert client.post(endpoint(target.course_id, "imports/available/preview"), headers=teacher["headers"],
                       json={"package_key": "uploaded-" + item["id"]}).status_code == 422

    # Historical completed receipts are factual records, not a second import path.
    saved.applied_request_id = request_id
    saved.result = {"instance_id": source.id, "revision": 1, "duplicate": False}
    db.commit()
    response = client.post(url, headers=teacher["headers"], json=body)
    assert response.status_code == 200 and response.json() == {**saved.result, "duplicate": True}
    assert archive.exists()


def test_catalog_summary_and_readable_export_name(client, db, teacher, exchange):
    import re
    from app.course_packages.paths import exchange_root
    from app.course_packages.catalog import package_counts
    from app.course_packages.manifest import PackageLimits

    source, target = exchange
    source.name = 'Python/基础：第一课'
    db.commit()
    response = client.get(endpoint(source.id, "export"), headers=teacher["headers"])
    assert response.status_code == 200
    directory = response.json()["directory"]
    assert re.fullmatch(r"export-\d+-Python-基础：第一课-\d{8}-\d{6}-[a-f0-9]{8}", directory)
    items = client.get(endpoint(source.id, "packages"), headers=teacher["headers"]).json()["items"]
    item = next(row for row in items if row["directory"] == directory)
    assert item["name"] == source.name
    assert item["created_at"]
    assert item["chapter_count"] > 0 and item["question_count"] > 0
    assert {key: item[key] for key in ("chapter_count", "question_count")} == package_counts(exchange_root() / directory, PackageLimits())
    other_items = client.get(endpoint(target.course_id, "packages"), headers=teacher["headers"]).json()["items"]
    assert any(row["directory"] == directory and row["mine"] and row["can_delete"] and not row["protected"] for row in other_items)


def test_available_packages_authorize_the_selected_classroom(client, db, teacher, exchange):
    from app.auth import issue
    from app.models import User

    source, target = exchange
    preview(client, teacher, target.course_id, export(client, teacher, source))
    other = User(student_id="87811934201267", name="另一教师", role="teacher", password_hash=db.get(User, teacher["id"]).password_hash)
    db.add(other)
    db.flush()
    headers = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    db.commit()
    assert client.get(endpoint(target.course_id, "packages"), headers=headers).status_code == 403
    assert client.post(endpoint(target.course_id, "imports/available/preview"), headers=headers,
                       json={"package_key": "mounted-" + "0" * 64}).status_code == 403


def test_mounted_selection_is_stale_after_change_and_files_remain_private(client, teacher, exchange):
    from app.course_packages.paths import exchange_root

    source, target = exchange
    mounted = exchange_root() / "mounted.zip"
    mounted.write_bytes(export(client, teacher, source))
    folder = exchange_root() / "mounted"
    folder.mkdir()
    unpack_archive(mounted, folder)
    item = next(item for item in client.get(endpoint(target.course_id, "packages"), headers=teacher["headers"]).json()["items"] if item["directory"] == folder.name)
    (folder / "manifest.yaml").write_text("invalid", encoding="utf-8")
    response = client.post(endpoint(target.course_id, "imports/available/preview"), headers=teacher["headers"], json={"package_key": item["key"]})
    assert response.status_code == 404
    assert str(exchange_root()) not in response.text
    for key in ("../exports/private.zip", str(mounted), "mounted-" + "0" * 64):
        rejected = client.post(endpoint(target.course_id, "imports/available/preview"), headers=teacher["headers"], json={"package_key": key})
        assert rejected.status_code in {404, 422}


def test_mounted_catalog_does_not_list_archives(client, teacher, exchange):

    source, target = exchange
    payload = export(client, teacher, source)
    (course_packages_paths.exchange_root() / "large.zip").write_bytes(payload)
    listed = client.get(endpoint(target.course_id, "packages"), headers=teacher["headers"])
    assert listed.status_code == 200
    assert len(listed.json()["items"]) == 1
    assert not listed.json()["items"][0]["protected"]
    assert listed.json()["unavailable"] == 0




def test_available_preview_is_snapshot_and_apply_rechecks_revision(client, db, teacher, exchange):
    from app.course_packages.paths import exchange_root

    source, _ = exchange
    mounted = exchange_root() / "snapshot.zip"
    mounted.write_bytes(export(client, teacher, source))
    key = client.get(endpoint(source.id, "packages"), headers=teacher["headers"]).json()["items"][0]["key"]
    response = client.post(endpoint(source.id, "imports/available/preview"), headers=teacher["headers"], json={"package_key": key})
    assert response.status_code == 200, response.text
    mounted.write_bytes(b"subsequent replacement must not be used")
    source.revision += 1
    db.commit()
    assert apply(client, teacher, source.id, response.json()).status_code == 409


def test_uploaded_catalog_tampering_is_rejected(client, teacher, exchange):
    from app.course_packages.paths import exchange_path
    from app.course_exchange_models import CourseImportPreview

    source, target = exchange
    item = preview(client, teacher, target.course_id, export(client, teacher, source))
    # Lookup only the authenticated upload record; no API accepts a storage path.
    from sqlalchemy.orm import object_session
    db = object_session(source)
    record = db.get(CourseImportPreview, item["id"])
    (exchange_path(record.storage_key) / "manifest.yaml").write_bytes(b"tampered")
    response = apply(client, teacher, target.course_id, item)
    assert response.status_code == 422 and "校验失败" in response.text
    assert db.get(CourseInstance, target.course_id).revision == 1


def test_catalog_reader_rejects_outside_files_and_reparse_points(tmp_path, monkeypatch):
    from pathlib import Path
    from types import SimpleNamespace
    from app.course_packages.catalog import regular_reader

    root = tmp_path / "private"
    root.mkdir()
    outside = tmp_path / "other.zip"
    outside.write_bytes(b"private")
    with pytest.raises(PackageError, match="越界"):
        with regular_reader(outside, root):
            pass
    target = root / "link.zip"
    target.write_bytes(b"placeholder")
    original = Path.lstat
    def linked(path):
        value = original(path)
        return SimpleNamespace(st_mode=value.st_mode, st_file_attributes=0x400) if path == target else value
    monkeypatch.setattr(Path, "lstat", linked)
    with pytest.raises(PackageError, match="链接"):
        with regular_reader(target, root):
            pass


def test_catalog_reader_accepts_relative_paths(tmp_path, monkeypatch):
    from pathlib import Path
    from app.course_packages.catalog import regular_reader

    monkeypatch.chdir(tmp_path)
    root = Path("private")
    root.mkdir()
    target = root / "manifest.yaml"
    target.write_bytes(b"current package")
    with regular_reader(target, root) as reader:
        assert reader.read() == b"current package"


def test_directory_size_metadata_does_not_invalidate_catalog_key(client, teacher, exchange, monkeypatch):
    from pathlib import Path
    from types import SimpleNamespace
    from app.course_packages.paths import exchange_root

    source, target = exchange
    folder = exchange_root() / "mounted"
    folder.mkdir()
    archive = exchange_root() / "fixture.zip"
    archive.write_bytes(export(client, teacher, source))
    unpack_archive(archive, folder)
    original = Path.lstat
    size = 0

    def directory_stat(path):
        value = original(path)
        if path == folder:
            return SimpleNamespace(st_mode=value.st_mode, st_file_attributes=0,
                                   st_size=size, st_mtime_ns=value.st_mtime_ns)
        return value

    monkeypatch.setattr(Path, "lstat", directory_stat)
    item = next(item for item in client.get(endpoint(target.course_id, "packages"), headers=teacher["headers"]).json()["items"] if item["directory"] == folder.name)
    size = 4096
    response = client.post(endpoint(target.course_id, "imports/available/preview"), headers=teacher["headers"],
                           json={"package_key": item["key"]})
    assert response.status_code == 200, response.text

def test_export_delete_protects_supplied_packages_and_preserves_preview(client, db, teacher, exchange, admin_account):
    import shutil
    from app.course_packages.paths import exchange_root
    source, _ = exchange
    base = endpoint(source.id, "")
    response = client.get(base + "export", headers=teacher["headers"])
    assert response.status_code == 200
    root = exchange_root()
    directory = root / response.json()["directory"]
    supplied = root / "supplied-course"
    shutil.copytree(directory, supplied)
    # A supplied package is protected regardless of its directory name.
    lookalike = root / f"export-{source.id}-manual-copy"
    shutil.copytree(directory, lookalike)
    import yaml
    for folder in (supplied, lookalike):
        manifest = folder / "manifest.yaml"
        data = yaml.safe_load(manifest.read_text(encoding="utf-8"))
        data.pop("origin")
        manifest.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    items = client.get("/api/teacher/course/packages", headers=admin_account["headers"]).json()["items"]
    original = next(x for x in items if x["directory"] == directory.name)
    assert original["can_delete"]
    for item in items:
        if item["directory"] in {supplied.name, lookalike.name}:
            assert not item["can_delete"]
            assert client.delete(base + "packages/" + item["key"], headers=admin_account["headers"]).status_code == 403
    preview = client.post(base + "imports/available/preview", json={"package_key": original["key"]}, headers=teacher["headers"])
    assert preview.status_code == 200
    from app.course_exchange_models import CourseImportPreview
    receipt = db.get(CourseImportPreview, preview.json()["id"])
    staged = root / receipt.storage_key
    revision = source.revision
    result = client.delete("/api/teacher/course/packages/" + original["key"], headers=admin_account["headers"])
    assert result.status_code == 200, result.text
    assert not directory.exists() and supplied.exists() and lookalike.exists() and staged.exists()
    db.refresh(source)
    assert source.revision == revision
    assert client.delete(base + "packages/" + original["key"], headers=admin_account["headers"]).status_code == 404


def test_shared_export_delete_rejects_stale_selection(client, teacher, exchange, admin_account):
    from app.course_packages.paths import exchange_root
    source, target = exchange
    base = endpoint(source.id, "")
    response = client.get(base + "export", headers=teacher["headers"])
    path = exchange_root() / response.json()["directory"]
    item = next(x for x in client.get(base + "packages", headers=teacher["headers"]).json()["items"] if x["directory"] == path.name)
    manifest = path / "manifest.yaml"
    manifest.write_text(manifest.read_text(encoding="utf-8") + "\n# changed\n", encoding="utf-8")
    assert client.delete(base + "packages/" + item["key"], headers=admin_account["headers"]).status_code == 404
    changed = next(x for x in client.get(base + "packages", headers=admin_account["headers"]).json()["items"] if x["directory"] == path.name)
    assert changed["can_delete"]
    assert client.delete(endpoint(target.course_id, "packages/" + changed["key"]), headers=admin_account["headers"]).status_code == 200
    assert not path.exists()


def test_export_delete_rejects_linked_descendants(client, teacher, exchange, tmp_path, admin_account):
    from app.course_packages.paths import exchange_root
    source, _ = exchange
    base = endpoint(source.id, "")
    response = client.get(base + "export", headers=teacher["headers"])
    path = exchange_root() / response.json()["directory"]
    outside = tmp_path / "outside.txt"
    outside.write_text("keep", encoding="utf-8")
    try:
        (path / "linked.txt").symlink_to(outside)
    except OSError:
        pytest.skip("Symlinks unavailable")
    item = next(x for x in client.get(base + "packages", headers=teacher["headers"]).json()["items"] if x["directory"] == path.name)
    assert client.delete(base + "packages/" + item["key"], headers=admin_account["headers"]).status_code == 422
    assert path.exists() and outside.read_text() == "keep"


def test_export_can_be_copied_renamed_imported_by_another_teacher_and_deleted_by_admin(client, db, teacher, student, exchange, tmp_path, monkeypatch, admin_account):
    import shutil
    from app.auth import issue
    from app.models import User
    from app.course_packages.paths import exchange_root

    source, target = exchange
    original_root = exchange_root()
    response = client.get(endpoint(source.id, "export"), headers=teacher["headers"])
    assert response.status_code == 200
    original = original_root / response.json()["directory"]
    other_root = tmp_path / "another-server" / "data" / "course"
    other_root.mkdir(parents=True)
    copied = other_root / "renamed-portable-course"
    shutil.copytree(original, copied)
    monkeypatch.setenv("REBORN_COURSE_EXCHANGE_ROOT", str(other_root))
    other = User(student_id="991116287", name="另一位教师", role="teacher", password_hash=db.get(User, teacher["id"]).password_hash)
    db.add(other)
    db.flush()
    target.course.teacher_id = other.id
    headers = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    db.commit()
    base = endpoint(target.course_id, "")
    catalog = client.get(base + "packages", headers=headers)
    assert catalog.status_code == 200
    item, = catalog.json()["items"]
    assert item["directory"] == copied.name and not item["can_delete"] and not item["protected"]
    assert not (other_root / ".export-receipts").exists()
    for auth in ({}, student["headers"]):
        assert client.get(base + "packages", headers=auth).status_code in {401, 403}
        assert client.delete(base + "packages/" + item["key"], headers=auth).status_code in {401, 403}
    previewed = client.post(base + "imports/available/preview", headers=headers, json={"package_key": item["key"]})
    assert previewed.status_code == 200, previewed.text
    imported = apply(client, {"headers": headers}, target.course_id, previewed.json())
    assert imported.status_code == 200, imported.text
    instance = db.scalar(select(CourseInstance).where(CourseInstance.id == target.course_id))
    assert instance and instance.id != source.id and instance.package_id == source.package_id
    revision = instance.revision
    assert client.delete(base + "packages/" + item["key"], headers=headers).status_code == 403
    deleted = client.delete(base + "packages/" + item["key"], headers=admin_account["headers"])
    assert deleted.status_code == 200, deleted.text
    assert not copied.exists() and original.exists()
    db.refresh(instance)
    assert instance.revision == revision
    assert db.scalar(select(Question).where(Question.course_instance_id == instance.id)) is not None


def test_multiple_choice_roundtrip_keeps_array_answers_and_class_isolation(client, db, teacher, exchange):
    source, target = exchange
    source_id = content_mapping(db, source)["question"]["ch1-computation"]
    question = db.get(Question, source_id)
    question.kind, question.options = "multiple_choice", ["int", "float", "str"]
    db.get(QuestionSecret, source_id).answer = ["float", "int"]
    db.commit()
    payload = export(client, teacher, source)
    item = preview(client, teacher, target.course_id, payload)
    response = apply(client, teacher, target.course_id, item)
    assert response.status_code == 200, response.text
    imported = db.get(CourseInstance, response.json()["instance_id"])
    imported_id = content_mapping(db, imported)["question"]["ch1-computation"]
    assert imported_id != source_id
    assert db.get(Question, imported_id).kind == "multiple_choice"
    assert db.get(QuestionSecret, imported_id).answer == ["float", "int"]
    db.get(QuestionSecret, imported_id).answer = ["int", "str"]
    db.commit()
    assert db.get(QuestionSecret, source_id).answer == ["float", "int"]


def test_personal_package_create_retry_delete_and_access(client, db, teacher, exchange):
    from app.auth import issue
    from app.models import User

    source, target = exchange
    base = "/api/teacher/course/packages"
    auth = teacher["headers"]
    assert client.get(endpoint(source.id, "export"), headers=auth).status_code == 200
    package, = client.get(base, headers=auth).json()["items"]
    assert package["mine"] and package["can_delete"] and not package["shared"]
    other = User(student_id="67829381", name="其他教师", role="teacher", password_hash=db.get(User, teacher["id"]).password_hash)
    db.add(other)
    db.flush()
    target.course.teacher_id = other.id
    foreign = {"Authorization": "Bearer " + issue(db, other)["access_token"]}
    db.commit()
    body = {"name": "独立副本", "package_key": package["key"], "request_id": str(uuid4())}
    assert not client.get(base, headers=foreign).json()["items"]
    assert client.post(base + "/create-course", headers=foreign, json=body).status_code == 404
    assert client.delete(base + "/" + package["key"], headers=foreign).status_code == 404
    assert client.post(endpoint(target.course_id, "imports/available/preview"), headers=foreign,
                       json={"package_key": package["key"]}).status_code == 404
    response = client.post(base + "/create-course", headers=auth, json=body)
    assert response.status_code == 201, response.text
    result = response.json()
    assert result["id"] != source.id and result["name"] == body["name"]
    assert client.post(base + "/create-course", headers=auth, json=body).json() == result
    assert client.delete(base + "/" + package["key"], headers=auth).status_code == 200
    assert client.get(base, headers=auth).json()["items"] == []
    assert db.scalar(select(Question).where(Question.course_instance_id == result["id"])) is not None


@pytest.mark.parametrize(("zip_input", "zip_output"), [(False, True), (True, False)])
def test_offline_format_upgrade(client, teacher, exchange, tmp_path, zip_input, zip_output):
    import io
    import json
    from pathlib import Path
    import subprocess
    import sys
    import yaml

    source = tmp_path / "format4"
    with zipfile.ZipFile(io.BytesIO(export(client, teacher, exchange[0]))) as pack:
        pack.extractall(source)
    def update_yaml(path, edit):
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        edit(data)
        path.write_text(yaml.safe_dump(data, allow_unicode=True), encoding="utf-8")
    update_yaml(source / "manifest.yaml", lambda d: (d.update(schema_version=4), d["requires"]["capabilities"].remove("chapter_stars")))
    update_yaml(source / "curriculum/course.yaml", lambda d: d.update(schema_version=4))
    (source / "content/inserted-pages.jsonl").unlink()
    path = source / "content/materials.jsonl"
    materials = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    for m in materials:
        for task in m["task_points"]:
            task["required"] = task.pop("task_role") == "required"
            if m["kind"] in {"video", "text"}:
                task["rule"] = {"minimum_seconds": 23}
    path.write_text("".join(json.dumps(m) + chr(10) for m in materials), encoding="utf-8")
    extra = source / "content/activities/retired.yaml"
    extra.write_text(yaml.safe_dump({"id": "old-dynamic-code", "kind": "practice", "content": {
        "practice_kind": "programming", "practice_rules": {"goals": []}}}), encoding="utf-8")
    with pytest.raises(PackageError, match="格式 5"):
        load_bundle(source)
    input_path = source
    if zip_input:
        import shutil
        input_path = Path(shutil.make_archive(str(tmp_path / "legacy"), "zip", source))
    dest = tmp_path / ("result.zip" if zip_output else "result")
    script = Path(__file__).resolve().parents[2] / "scripts/upgrade-course-package-v4-to-v5.py"
    run = subprocess.run([sys.executable, str(script), str(input_path), str(dest)], capture_output=True, check=True)
    assert json.loads(run.stdout)["removed_programming_activities"] == ["old-dynamic-code"]
    if zip_output:
        with zipfile.ZipFile(dest) as pack:
            dest = tmp_path / "unpacked-result"
            pack.extractall(dest)
    assert load_bundle(dest)["manifest"]["schema_version"] == 5 and extra.exists()


def test_inserted_page_removal_rechecks_new_attempt_since_preview(client, db, teacher, student, exchange, tmp_path):
    from app.material_blocks.models import MaterialInsertedPage, MaterialExerciseAttempt
    from app.content_relations import activity_questions
    from app.models import Activity

    source, _ = exchange
    maps = content_mapping(db, source)
    practice = db.get(Activity, maps["activity"]["ch1-practice"])
    q = activity_questions(db, practice)[0]
    from pypdf import PdfWriter
    from app.materials.storage import get_storage
    from app.models import MaterialChapter
    document = tmp_path / "inline-page.pdf"
    writer = PdfWriter()
    writer.add_blank_page(width=100, height=100)
    writer.write(document)
    get_storage().put("inline-test/page.pdf", document)
    material = Material(course_instance_id=source.id, stable_id="inline-material", kind="pdf", title="随堂课件",
                        status="ready", storage_key="inline-test/page.pdf",
                        content={"filename": "page.pdf", "pages": [{"id": 1, "page_no": 1}]})
    db.add(material)
    db.flush()
    db.add(MaterialChapter(material_id=material.id, chapter_id=practice.chapter_id, task_role="required", rule={}))
    room = db.scalar(select(Classroom).where(Classroom.course_id == source.id))
    page = MaterialInsertedPage(course_instance_id=source.id, material_id=material.id, after_page_no=1,
                                stable_id="inline-history", title="随堂题", config={"question_ids": [q.id]})
    db.add(page)
    db.commit()
    def remove(entries):
        entries["content/inserted-pages.jsonl"] = b""
    bundle = rewrite_archive(export(client, teacher, source), remove)
    before = preview(client, teacher, source.id, bundle)
    assert before["can_apply"] and before["diff"]["inserted_pages"]["removed"] == ["inline-history"]
    attempt = MaterialExerciseAttempt(user_id=student["id"], classroom_id=room.id, chapter_id=practice.chapter_id,
                                      material_id=material.id, inserted_page_id=page.id, question_id=q.id,
                                      after_page_no=1, attempt_no=1, answer="A", is_correct=True, idempotency_key="inline-history")
    db.add(attempt)
    db.commit()
    assert apply(client, teacher, source.id, before).status_code == 409
    after = preview(client, teacher, source.id, bundle)
    impact = next(item for item in after["learning_impact"] if item["stable_id"] == "inline-history")
    assert not after["can_apply"] and impact["affected_records"] == 1 and room.name in impact["reason"]
    db.refresh(attempt)
    assert attempt.inserted_page_id == page.id and db.get(MaterialInsertedPage, page.id)


def test_fixed_round_without_assigned_point_allows_package_update(client, db, teacher, student, exchange):
    import json
    import yaml
    from app.content_relations import activity_questions
    from app.models import Activity
    from fixture_rounds import recorded_round

    source, _ = exchange
    maps = content_mapping(db, source)
    practice = db.get(Activity, maps["activity"]["ch1-practice"])
    q = activity_questions(db, practice)[0]
    room = db.scalar(select(Classroom).where(Classroom.course_id == source.id))
    round_row = recorded_round(db, user_id=student["id"], classroom_id=room.id, activity_id=practice.id, items=[{"question_id": q.id}])
    db.commit()
    def edit(entries):
        path = "content/questions/questions-001.jsonl"
        questions = [json.loads(line) for line in entries[path].splitlines()]
        next(row for row in questions if row["id"] == q.stable_id)["title"] = "更新固定题标题"
        entries[path] = ("\n".join(json.dumps(row) for row in questions) + "\n").encode()
    proposal = preview(client, teacher, source.id, rewrite_archive(export(client, teacher, source), edit))
    assert proposal["can_apply"], proposal["blockers"]
    assert apply(client, teacher, source.id, proposal).status_code == 200
    db.refresh(round_row)
    assert round_row.status == "in_progress"

    def reorder(entries):
        for path in entries:
            if path.startswith("content/activities/"):
                row = yaml.safe_load(entries[path])
                if row["id"] == practice.stable_id:
                    assert len(row["question_ids"]) > 1
                    row["question_ids"].reverse()
                    entries[path] = yaml.safe_dump(row).encode()

    reordered = preview(client, teacher, source.id, rewrite_archive(export(client, teacher, source), reorder))
    assert reordered["can_apply"] and apply(client, teacher, source.id, reordered).status_code == 200
    db.refresh(round_row)
    assert round_row.status == "abandoned"


def test_cleanup_unavailable_packages_requires_admin_and_preserves_valid_entries(
    client, db, teacher, student, exchange, admin_account, monkeypatch
):
    from pathlib import Path
    from types import SimpleNamespace
    from fastapi import HTTPException
    from app.course_exchange_models import CourseExport
    from app.course_packages.exports import cleanup_unavailable_packages
    from app.course_packages.paths import exchange_root
    from app.models import User

    source, _ = exchange
    exported = client.get(endpoint(source.id, "export"), headers=teacher["headers"])
    assert exported.status_code == 200
    root = exchange_root()
    valid_dir_name = exported.json()["directory"]
    valid_dir = root / valid_dir_name

    # Protected/unrelated entries that must never be deleted.
    imports_dir = root / "imports"
    imports_dir.mkdir(exist_ok=True)
    (imports_dir / "staged.txt").write_text("keep", encoding="utf-8")
    exports_dir = root / "exports"
    exports_dir.mkdir(exist_ok=True)
    (exports_dir / "keep.txt").write_text("keep", encoding="utf-8")
    hidden_dir = root / ".hidden-bad"
    hidden_dir.mkdir()
    (hidden_dir / "manifest.yaml").write_text(":::bad", encoding="utf-8")
    temp_dirs = []
    for prefix in ("course-preview-", "course-export-", "course-apply-", "course-catalog-"):
        temp_dir = root / f"{prefix}abcd1234"
        temp_dir.mkdir()
        (temp_dir / "manifest.yaml").write_text(":::bad", encoding="utf-8")
        temp_dirs.append(temp_dir)
    plain_dir = root / "unrelated-notes"
    plain_dir.mkdir()
    (plain_dir / "readme.txt").write_text("no manifest", encoding="utf-8")
    plain_file = root / "archive.zip"
    plain_file.write_bytes(b"zip")
    junction_like = root / "junction-bad"
    junction_like.mkdir()
    (junction_like / "manifest.yaml").write_text(":::bad", encoding="utf-8")

    # Invalid exchange directories that should be counted as unavailable and cleaned.
    broken_yaml = root / "broken-yaml"
    broken_yaml.mkdir()
    (broken_yaml / "manifest.yaml").write_text(":::not valid yaml:::", encoding="utf-8")

    legacy_v4 = root / "legacy-v4"
    legacy_v4.mkdir()
    (legacy_v4 / "manifest.yaml").write_text("schema_version: 4\npackage_id: old\n", encoding="utf-8")
    db.add(CourseExport(directory=legacy_v4.name, exporter_id=teacher["id"]))
    db.commit()

    # Simulate a Windows reparse point / junction on junction_like.
    original_lstat = Path.lstat

    def mock_lstat(path):
        info = original_lstat(path)
        if path == junction_like:
            return SimpleNamespace(
                st_mode=info.st_mode,
                st_file_attributes=0x400,
                st_size=info.st_size,
                st_mtime_ns=info.st_mtime_ns,
            )
        return info

    monkeypatch.setattr(Path, "lstat", mock_lstat)

    # Non-admin users are rejected at both HTTP and service layers.
    assert client.post("/api/teacher/course/packages/cleanup-unavailable").status_code == 401
    assert client.post("/api/teacher/course/packages/cleanup-unavailable", headers=student["headers"]).status_code == 403
    assert client.post("/api/teacher/course/packages/cleanup-unavailable", headers=teacher["headers"]).status_code == 403
    teacher_user = db.get(User, teacher["id"])
    with pytest.raises(HTTPException) as exc:
        cleanup_unavailable_packages(db, teacher_user)
    assert exc.value.status_code == 403

    before = client.get("/api/teacher/course/packages", headers=admin_account["headers"])
    assert before.status_code == 200
    before_payload = before.json()
    assert before_payload["unavailable"] == 2
    assert [item["dir_name"] for item in before_payload["unavailable_items"]] == ["broken-yaml", "legacy-v4"]
    for detail in before_payload["unavailable_items"]:
        assert set(detail) == {"dir_name", "reason"}
        assert detail["reason"]
        assert str(root) not in detail["reason"]
        assert str(root.resolve()) not in detail["reason"]
    assert any(item["directory"] == valid_dir_name for item in before_payload["items"])

    # Another teacher cannot see another teacher's broken private export directory name
    from app.auth import issue

    other_teacher = User(
        student_id="918273645512",
        name="隔离教师",
        role="teacher",
        password_hash=db.get(User, teacher["id"]).password_hash,
    )
    db.add(other_teacher)
    db.commit()
    other_headers = {"Authorization": "Bearer " + issue(db, other_teacher)["access_token"]}
    other_listed = client.get("/api/teacher/course/packages", headers=other_headers)
    assert other_listed.status_code == 200
    assert other_listed.json()["unavailable"] == 1
    assert [item["dir_name"] for item in other_listed.json()["unavailable_items"]] == ["broken-yaml"]

    cleaned = client.post("/api/teacher/course/packages/cleanup-unavailable", headers=admin_account["headers"])
    assert cleaned.status_code == 200, cleaned.text
    assert cleaned.json() == {"removed": 2, "directories": ["broken-yaml", "legacy-v4"], "failed": 0}

    # Invalid entries and stale CourseExport row are removed.
    assert not broken_yaml.exists()
    assert not legacy_v4.exists()
    assert db.get(CourseExport, legacy_v4.name) is None

    # Valid package, its ownership record, staging, hidden, temp, unrelated, and junction entries survive.
    assert valid_dir.exists()
    assert db.get(CourseExport, valid_dir_name) is not None
    assert (imports_dir / "staged.txt").exists()
    assert (exports_dir / "keep.txt").exists()
    assert hidden_dir.exists()
    assert all(d.exists() for d in temp_dirs)
    assert (plain_dir / "readme.txt").exists()
    assert plain_file.exists()
    assert junction_like.exists()

    after = client.get("/api/teacher/course/packages", headers=admin_account["headers"])
    assert after.status_code == 200
    assert after.json()["unavailable"] == 0
    assert after.json()["unavailable_items"] == []
    assert any(item["directory"] == valid_dir_name for item in after.json()["items"])

    # Repeated cleanup is a safe no-op.
    again = client.post("/api/teacher/course/packages/cleanup-unavailable", headers=admin_account["headers"])
    assert again.status_code == 200
    assert again.json() == {"removed": 0, "directories": [], "failed": 0}


def test_cleanup_unavailable_packages_reports_failed_entries_without_losing_ownership(
    client, db, teacher, exchange, admin_account, monkeypatch
):
    from app.course_exchange_models import CourseExport
    from app.course_packages import cleanup as cleanup_module
    from app.course_packages.paths import exchange_root

    root = exchange_root()
    removable = root / "bad-removable"
    removable.mkdir()
    (removable / "manifest.yaml").write_text("not: valid", encoding="utf-8")

    locked = root / "bad-locked"
    locked.mkdir()
    (locked / "manifest.yaml").write_text("not: valid", encoding="utf-8")
    db.add(CourseExport(directory=locked.name, exporter_id=teacher["id"]))
    db.commit()

    real_remove = cleanup_module.remove_scratch

    def partial_remove(base, target):
        if target.name == locked.name:
            raise OSError("Linked exchange paths cannot be cleaned")
        return real_remove(base, target)

    monkeypatch.setattr(cleanup_module, "remove_scratch", partial_remove)

    res = client.post("/api/teacher/course/packages/cleanup-unavailable", headers=admin_account["headers"])
    assert res.status_code == 200, res.text
    assert res.json() == {"removed": 1, "directories": ["bad-removable"], "failed": 1}
    assert not removable.exists()
    assert locked.exists()
    assert db.get(CourseExport, locked.name) is not None
    listed = client.get("/api/teacher/course/packages", headers=admin_account["headers"])
    assert listed.status_code == 200
    assert listed.json()["unavailable"] == 1

def test_v2_package_rechecks_reference_in_destination_and_strips_proof(client, db, teacher, exchange, monkeypatch):
    import io

    from app import case_verification
    from app.models import Activity
    from test_case_practice import definition

    calls = []

    def fake_run(source, runner, pair, inputs, label):
        calls.append(inputs)
        return [{"actual": x + 1} for x in inputs]

    monkeypatch.setattr(case_verification, "_run", fake_run)
    source, target = exchange
    activity = db.get(Activity, content_mapping(db, source)["activity"]["ch1-practice"])
    value = {**definition(), "chapter_ids": [activity.chapter_id]}
    created = client.post(endpoint(source.id, "questions"), headers=teacher["headers"], json=value)
    assert created.status_code == 201, created.text
    proof = created.json()["answer"]["verification"]
    payload = export(client, teacher, source)
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        for path in ("manifest.yaml", "curriculum/course.yaml"):
            assert b"schema_version: 6" in archive.read(path)
        assert b"verification" not in archive.read("content/secrets/answers.jsonl")
    item = preview(client, teacher, target.course_id, payload)
    assert len(calls) == 1
    response = apply(client, teacher, target.course_id, item)
    assert response.status_code == 200, response.text
    assert len(calls) == 2
    imported = db.get(CourseInstance, response.json()["instance_id"])
    imported_id = content_mapping(db, imported)["question"]["v2"]
    assert db.get(Question, imported_id).structure == value["structure"]
    assert db.get(QuestionSecret, imported_id).answer["verification"] != proof
    item = preview(client, teacher, target.course_id, payload)
    assert "v2" not in item["diff"]["answers"]["updated"]
    assert apply(client, teacher, target.course_id, item).status_code == 200
    assert db.get(Question, imported_id).content_revision == 1

def test_postgres_multi_case_chapter_review_excludes_missing_keys(pg_course_engine):
    from sqlalchemy.orm import Session

    from app.course_content.review_catalog import draft_rows
    from test_case_practice import definition
    from test_course_instances import classes

    with Session(pg_course_engine) as db:
        teacher, _, room, _ = classes(db)
        questions = []
        for index in range(4):
            fields = definition(index % 2 == 0)
            key = f"multi-draft-{index}"
            question = Question(id=key, stable_id=key, kind=fields["kind"], status="draft", owner_id=teacher.id,
                                title="示例", prompt="练习", structure=fields["structure"], course_instance_id=room.course_id,
                                source_type="ai_generated", source={}, options=[], samples=[])
            db.add(question)
            db.flush()
            db.add(QuestionSecret(question_id=key, answer=fields["answer"] if index > 1 else None, hidden_cases=[]))
            questions.append(key)
        db.flush()
        rows = draft_rows(db, room.course_id, teacher, "question")
        assert db.scalars(select(rows.c.eligible).where(rows.c.id.in_(questions)).order_by(rows.c.id)).all() == [False, False, True, True]
