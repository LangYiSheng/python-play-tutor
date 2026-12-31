"""整理稿（page_contents）与课程级 tag 字典：单行写入、原文失效、别名链式解析。"""
import pytest
from sqlalchemy import select

from app.narration import repository
from app.narration.models import MaterialTagDict, PageContent

from test_narration import material_fixture


def test_upsert_keeps_one_row_per_page(db, classroom):
    material = material_fixture(db, classroom, ["第一页原文", "第二页原文"])
    db.commit()

    row = repository.upsert_content(db, material, 1, title="变量", topic="赋值就是贴标签",
                                   tags=["变量", "变量", " "], text="整理后的第一页")
    db.commit()
    assert row.tags == ["变量"], "标签去重去空"
    assert (row.source, row.status) == ("ai", "draft")

    repository.upsert_content(db, material, 1, title="变量与赋值", topic="",
                                      tags=["变量"], text="再整理一次")
    db.commit()
    rows = db.scalars(select(PageContent).where(PageContent.material_id == material.id)).all()
    assert len(rows) == 1 and rows[0].id == row.id and rows[0].title == "变量与赋值"


def test_teacher_edit_keeps_review_status(db, classroom):
    material = material_fixture(db, classroom, ["第一页原文"])
    db.commit()
    repository.upsert_content(db, material, 1, title="变量", topic="", tags=[],
                              text="模型整理", status="accepted", source="ai")
    db.commit()
    teacher = repository.upsert_content(db, material, 1, title="变量", topic="", tags=[],
                                       text="老师改过的整理稿", status="accepted", source="teacher")
    db.commit()
    assert teacher.status == "accepted", "教师手改不降级为草稿"


def test_changed_raw_text_voids_the_digest(db, classroom):
    from app.narration import calibrate

    material = material_fixture(db, classroom, ["第一页原文"])
    db.commit()
    repository.upsert_content(db, material, 1, title="变量", topic="", tags=[], text="整理稿")
    db.commit()

    assert repository.sync_content_staleness(db, material) is False, "原文没变不应作废"
    original_hash = repository.narration_hash(db, material, 1)
    assert len(calibrate.participating(db, material)) == 1

    material.content = {**material.content, "pages": [
        {"id": 1, "page_no": 1, "title": "第1页", "text": "换了正文"}]}
    db.flush()
    assert calibrate.participating(db, material) == []
    new_hash = repository.narration_hash(db, material, 1)
    assert new_hash != original_hash
    assert new_hash == repository.narration_page_hash(material, 1, "换了正文", None)
    assert repository.sync_content_staleness(db, material) is True
    db.commit()
    assert repository.content_row(db, material.id, 1).status == "stale"


def test_tag_dictionary_resolves_chains(db, classroom):
    instance_id = db.info["fixture_course_instance_id"]
    assert repository.record_tag_map(db, instance_id, {"c": "a", "a": "a"}) == 2
    db.commit()
    assert repository.tag_map(db, instance_id) == {"a": "a", "c": "a"}

    repository.record_tag_map(db, instance_id, {"a": "b"})
    db.commit()
    assert repository.tag_map(db, instance_id) == {"a": "b", "c": "b"}, "链式归并要跟到最终标准名"

    repository.record_tag_map(db, instance_id, {"c": "a"})
    db.commit()
    assert db.scalars(select(MaterialTagDict).where(MaterialTagDict.alias == "c")).all()[0].canonical == "a"
    assert len(db.scalars(select(MaterialTagDict)).all()) == 2, "同一别名只保留一行（a、c）"


def test_upsert_rejects_bad_input(db, classroom):
    material = material_fixture(db, classroom, ["第一页原文"])
    db.commit()
    with pytest.raises(LookupError):
        repository.upsert_content(db, material, 9, title="", topic="", tags=[], text="越界")
    with pytest.raises(ValueError):
        repository.upsert_content(db, material, 1, title="", topic="", tags=[], text="   ")
    with pytest.raises(ValueError):
        repository.upsert_content(db, material, 1, title="", topic="", tags=[], text="正文", image_state="unknown")


def test_review_list_shows_digest_and_teacher_edits_title_and_tags(client, db, classroom, teacher):
    material = material_fixture(db, classroom, ["第一页原文"])
    repository.upsert_content(db, material, 1, title="旧标题", topic="这一页讲变量",
                              tags=["变量"], text="整理后的第一页")
    repository.upsert(db, material, 1, text="这一页讲变量。")
    db.commit()
    url = f"/api/teacher/courses/{classroom['course_id']}/materials/{material.id}/narrations"

    listed = client.get(url, headers=teacher["headers"])
    assert listed.status_code == 200, listed.text
    page = listed.json()["pages"][0]
    assert page["digest"]["title"] == "旧标题" and page["digest"]["text"] == "整理后的第一页"
    assert page["source_text"] == "整理后的第一页"
    assert page["raw_text"] == "第一页原文"
    assert page["narration"]["status"] == "draft"

    edited = client.put(f"{url}/1/content", json={"title": "新标题", "tags": ["变量", "变量", " "]},
                        headers=teacher["headers"])
    assert edited.status_code == 200, edited.text
    assert edited.json()["tags"] == ["变量"] and edited.json()["source"] == "teacher"

    # 整理稿的标题/标签变了，旧讲稿不能再算数。
    again = client.get(url, headers=teacher["headers"])
    assert again.json()["pages"][0]["digest"]["title"] == "新标题"
    assert again.json()["pages"][0]["narration"]["status"] == "stale"


def test_original_priority_is_per_page_and_does_not_mix_in_speaker_notes(db, classroom):
    from app.course_studio.adapter import material_pages
    from app.narration import digest, service

    material = material_fixture(db, classroom, ["标题", "只有解析", "原始第三页", "第四页"], kind="presentation")
    pages = material.content["pages"]
    pages[0]["speaker_notes"] = "仅教师可见的备注"
    material.content = {**material.content, "sha256": "v1", "pages": pages}
    for no in (1, 3, 4):
        row = repository.upsert_content(db, material, no, title="格式化", text=f"整理第{no}页", topic="", tags=[])
        if no == 3:
            row.status = "stale"
        if no == 4:
            row.text = "  "
    db.commit()
    expected = ["整理第1页", "只有解析", "原始第三页", "第四页"]
    assert [p["text"] for p in material_pages(db, material)] == expected
    assert [service.page_source(db, material, n) for n in range(1, 5)] == expected
    assert "仅教师可见的备注" not in digest.prepare_window(db, material, [1, 2])[0]
    assert "仅教师可见的备注" in service.payload(db, material, [1], 60)[1]
    material.content = {**material.content, "sha256": "v2"}
    assert material_pages(db, material)[0]["text"] == "标题"
    assert service.page_source(db, material, 1) == "标题"
    view = repository.snapshot(material, None, repository.page_map(material)[1], repository.content_row(db, material.id, 1))
    assert view["digest"]["status"] == "stale" and "整理第1页" not in view["source_text"]
