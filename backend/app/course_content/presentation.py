"""Present public questions and current learner progress without private answer data."""


from sqlalchemy import select

from app.models import (
    Submission,
)

from app.public_questions import public_question as public_question


def progress_payload(db, user, classroom_id, activity):
    if activity.kind == "assessment":
        from app.assessments import assessment_progress_payload

        return assessment_progress_payload(db, user, classroom_id, activity)
    from app.practice_rounds import best_stars, latest, items
    stars = best_stars(db, user.id, classroom_id, activity)
    row = latest(db, user.id, classroom_id, activity.id)
    if row:
        accepted = [i.question_id for i in items(db, row.id) if i.status == "accepted"]
    else:
        accepted = list(db.scalars(select(Submission.question_id).filter_by(user_id=user.id, classroom_id=classroom_id,
                        activity_id=activity.id, mode="submit", status="accepted").distinct()))
    return {"page_no": None, "visited_pages": [], "completed": stars >= 1, "best_stars": stars, "accepted_question_ids": accepted}
