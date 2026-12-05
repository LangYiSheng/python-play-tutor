"""Reconcile active answer sheets with a teacher's published question edits."""
from sqlalchemy import select

from app.models import AssessmentAttempt


def amendment_summary(affected=(), added=(), modified=(), removed=()):
    counts = {kind: len({uid for category, uid in affected if category == kind})
              for kind in ("reopened_students", "recalculated_students", "draft_students")}
    return {**counts, "affected_students": counts["reopened_students"], "added_count": len(added),
            "modified_count": len(modified), "removed_count": len(removed)}


def amend_sheets(db, activity_id, question_ids, *, modified=()):
    affected = set()
    modified = set(modified)
    for sheet in db.scalars(select(AssessmentAttempt).where(
        AssessmentAttempt.activity_id == activity_id
    ).order_by(AssessmentAttempt.id).with_for_update()):
        if list(sheet.question_ids) == question_ids and not modified:
            continue
        previous = sheet.state
        old_ids = set(sheet.question_ids)
        new_ids = set(question_ids)
        sheet.question_ids = list(question_ids)
        sheet.revision += 1
        if old_ids == new_ids and not modified.intersection(new_ids):
            continue
        keep = new_ids - modified
        sheet.answers = {q: a for q, a in sheet.answers.items() if q in keep}
        sheet.submission_ids = {q: sid for q, sid in sheet.submission_ids.items() if q in keep}
        # Keep the previous revision for modified items to distinguish them from additions.
        sheet.question_revisions = {q: rev for q, rev in sheet.question_revisions.items() if q in question_ids}
        sheet.idempotency_key = None
        if previous == "draft":
            affected.add(("draft_students", sheet.user_id))
        else:
            sheet.state = "submitted" if new_ids == sheet.submission_ids.keys() else "reopened"
            if previous == "submitted" and sheet.state == "reopened":
                affected.add(("reopened_students", sheet.user_id))
            elif sheet.state == "submitted" and new_ids < old_ids and not modified.intersection(new_ids):
                affected.add(("recalculated_students", sheet.user_id))
    return affected
