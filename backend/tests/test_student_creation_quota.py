import unittest

from pydantic import ValidationError

from app.practice_rules import PracticeRules, allocate_initial


class StudentQuotaTests(unittest.TestCase):
    def test_round_limit_rounds_down_and_preserves_minimum_kinds(self):
        pool = {1: {"s1": "fill", "s2": "boolean", "t1": "fill", "t2": "boolean"},
                2: {"s3": "fill", "s4": "fill", "s5": "fill", "t3": "fill", "t4": "fill", "t5": "fill"}}
        students = {f"s{i}" for i in range(1, 6)}
        rules = {"goals": [{"knowledge_point_id": 1, "total": 1, "by_kind": {"fill": 1, "boolean": 1}},
                           {"knowledge_point_id": 2, "total": 3}]}
        self.assertEqual(PracticeRules.model_validate(rules).student_max_percent, 40)
        for percent, expected in [(None, 2), (0, 0), (19, 0), (39, 1), (80, 4), (100, 5)]:
            config = rules if percent is None else {**rules, "student_max_percent": percent}
            result = allocate_initial(config, pool, shuffle=False, student_ids=students)
            drawn = set(result[1] + result[2])
            self.assertEqual(len(drawn), 5)
            self.assertEqual(len(drawn & students), expected)
            self.assertEqual({pool[1][q] for q in result[1]}, {"fill", "boolean"})
        for invalid in (True, -1, 101, 12.5, "40"):
            with self.assertRaises(ValidationError):
                PracticeRules.model_validate({**rules, "student_max_percent": invalid})

    def test_smart_pool_preserves_student_limit_and_practical_minimum(self):
        from app.practice_rounds import draw_pool_round

        students = {"s1", "s2", "s3", "s4"}
        pool = {1: {**dict.fromkeys(students, "boolean"), "input": "code_input",
                    **dict.fromkeys(("a", "b", "c", "d"), "boolean")}}
        rules = {"goals": [{"knowledge_point_id": 1, "total": 5, "by_kind": {"code_input": 1},
                            "pool_by_kind": {"boolean": 8, "code_input": 1}}], "target_seconds": 300}
        for percent, expected in [(0, 0), (40, 2), (100, 4)]:
            selected = draw_pool_round({**rules, "student_max_percent": percent}, pool,
                                       dict.fromkeys(pool[1], 60), {"a", "b", "c", "d"}, set(),
                                       student_ids=students)[1]
            self.assertEqual(len(set(selected)), 5)
            self.assertIn("input", selected)
            self.assertEqual(len(students.intersection(selected)), expected)

    def test_shared_question_reallocation_and_shortage(self):
        rules = {"goals": [{"knowledge_point_id": n, "total": 1} for n in (1, 2)]}
        pool = {1: {"s": "fill", "common": "fill"}, 2: {"common": "fill", "other": "fill"}}
        self.assertEqual(allocate_initial(rules, pool, shuffle=False, student_ids={"s"}),
                         {1: ["common"], 2: ["other"]})
        del pool[2]["other"]
        with self.assertRaisesRegex(ValueError, "常规题不足"):
            allocate_initial(rules, pool, shuffle=False, student_ids={"s"})
        rules["student_max_percent"] = 50
        self.assertEqual(allocate_initial(rules, pool, shuffle=False, student_ids={"s"}),
                         {1: ["s"], 2: ["common"]})
