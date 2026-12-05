"""Explicit learner actions used by tests that exercise chapter practice."""

from app.models import ChapterProgressState, now


def open_standard(client, headers, classroom_id, activity_id="ch1-practice"):
    response = client.post(f"/api/activities/{activity_id}/rounds", headers=headers,
                           json={"classroom_id": classroom_id, "mode": "standard"})
    assert response.status_code == 200, response.text
    return response.json()


def position(payload, question_id):
    row = payload["round"]
    item = next(item for item in row["items"] if item["question_id"] == question_id)
    return {"round_id": row["id"], "round_item_id": item["id"]}


def cleared_chapter(db, uid, cid, chapter_id):
    db.merge(ChapterProgressState(user_id=uid, classroom_id=cid, chapter_id=chapter_id,
                                 chapter_cleared_at=now(), boss_unlocked_at=now()))
    db.commit()


def recorded_round(db, *, user_id, classroom_id, activity_id, items):
    from app.models import Activity, PracticeRound, PracticeRoundItem
    row = PracticeRound(user_id=user_id, classroom_id=classroom_id, activity_id=activity_id,
                        chapter_id=db.get(Activity, activity_id).chapter_id, mode="standard", total_count=len(items))
    db.add(row)
    db.flush()
    for index, item in enumerate(items):
        db.add(PracticeRoundItem(round_id=row.id, position=index, slot_index=index,
                                 depth=int(bool(item.get("appended"))), question_id=item["question_id"],
                                 knowledge_point_id=item.get("knowledge_point_id"), status=item.get("status", "unanswered")))
    return row
