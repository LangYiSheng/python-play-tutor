"""Chapter reading requirements after retiring the activity video clock."""
from types import SimpleNamespace

import pytest

from app.chapter_tasks.rules import validate_rule


@pytest.mark.parametrize("kind", ["text", "video"])
def test_reference_media_has_no_attendance_rule(kind):
    media = SimpleNamespace(kind=kind, content={})
    validate_rule({}, media, "reference")
    for role, rule in [("required", {}), ("optional", {}), ("reference", {"minimum_seconds": 1})]:
        with pytest.raises(ValueError):
            validate_rule(rule, media, role)


@pytest.mark.parametrize("kind", ["pdf", "presentation"])
def test_reading_rules_validate_real_page_bounds(kind):
    media = SimpleNamespace(kind=kind, content={"pages": [{"page_no": 1}, {"page_no": 2}]})
    validate_rule({"scope": "range", "start_page": 1, "end_page": 2, "minimum_seconds": 10}, media)
    validate_rule({"scope": "count", "count": 2}, media, "optional")
    for rule in [{"scope": "range", "start_page": 0, "end_page": 2}, {"scope": "count", "count": 3},
                 {"scope": "all", "count": 2}, {"video": {"minimum_seconds": 5}}]:
        with pytest.raises(ValueError):
            validate_rule(rule, media)
