"""Denoised pair-based mistake accumulators, rates, and deterministic sort keys."""
from collections import Counter
from dataclasses import dataclass, field

from .analytics_contracts import (
    MIN_SAMPLE,
    AttemptCounts,
    MistakeSort,
    PairRates,
    Source,
    SourceCounts,
    SourceRate,
    WeakPoint,
    WrongQuestion,
)
from .mistake_pairs import SOURCES, PairState


def rate(numerator: int, denominator: int) -> float:
    return round(100 * numerator / denominator, 1) if denominator else 0.0


def rate_opt(numerator: int, denominator: int) -> float | None:
    return round(100 * numerator / denominator, 1) if denominator else None


@dataclass
class RateCounters:
    pairs: int = 0
    first_pass_pairs: int = 0
    mastered_pairs: int = 0
    first_wrong_pairs: int = 0
    correctable_first_wrong_pairs: int = 0
    corrected_pairs: int = 0
    unresolved_pairs: int = 0

    def add_state(self, state: PairState) -> None:
        self.pairs += 1
        if state.first_ok:
            self.first_pass_pairs += 1
        else:
            self.first_wrong_pairs += 1
            if state.retryable:
                self.correctable_first_wrong_pairs += 1
                if state.last_ok:
                    self.corrected_pairs += 1
        if state.last_ok:
            self.mastered_pairs += 1
        else:
            self.unresolved_pairs += 1

    def to_rates(self) -> PairRates:
        return {
            "pairs": self.pairs,
            "first_pass_pairs": self.first_pass_pairs,
            "mastered_pairs": self.mastered_pairs,
            "first_wrong_pairs": self.first_wrong_pairs,
            "correctable_first_wrong_pairs": self.correctable_first_wrong_pairs,
            "corrected_pairs": self.corrected_pairs,
            "unresolved_pairs": self.unresolved_pairs,
            "first_pass_rate": rate_opt(self.first_pass_pairs, self.pairs),
            "final_mastery_rate": rate_opt(self.mastered_pairs, self.pairs),
            "correction_rate": rate_opt(self.corrected_pairs, self.correctable_first_wrong_pairs),
        }


@dataclass
class PairMeasures:
    overall: RateCounters = field(default_factory=RateCounters)
    source_rates: dict[Source, RateCounters] = field(
        default_factory=lambda: {s: RateCounters() for s in SOURCES}
    )
    attempts: Counter[Source] = field(default_factory=Counter)
    wrong: Counter[Source] = field(default_factory=Counter)
    students: set[int] = field(default_factory=set)
    questions: set[str] = field(default_factory=set)
    wrong_learners: set[int] = field(default_factory=set)
    accepted_learners: set[int] = field(default_factory=set)
    first_wrong_students: set[int] = field(default_factory=set)
    unresolved_students: set[int] = field(default_factory=set)
    corrected_students: set[int] = field(default_factory=set)
    appended: int = 0

    def add_raw(self, source: Source, user_id: int, attempts: int, wrong: int) -> None:
        if attempts <= 0:
            return
        self.attempts[source] += attempts
        self.wrong[source] += wrong
        if wrong > 0:
            self.wrong_learners.add(user_id)
        if attempts > wrong:
            self.accepted_learners.add(user_id)

    def add_pair(self, user_id: int, qid: str, state: PairState) -> None:
        self.overall.add_state(state)
        self.students.add(user_id)
        self.questions.add(qid)
        if not state.first_ok:
            self.first_wrong_students.add(user_id)
            if state.retryable and state.last_ok:
                self.corrected_students.add(user_id)
        if not state.last_ok:
            self.unresolved_students.add(user_id)

    def add_source_pair(self, source: Source, state: PairState) -> None:
        self.source_rates[source].add_state(state)

    @property
    def low_sample(self) -> bool:
        return self.overall.pairs < MIN_SAMPLE

    def counts(self) -> AttemptCounts:
        total = self.attempts.total()
        wrong = self.wrong.total()
        return {
            "total_attempts": total,
            "wrong_attempts": wrong,
            "error_rate": rate(wrong, total),
            "learners": len(self.students),
            "wrong_learners": len(self.wrong_learners),
        }

    def by_source_counts(self) -> dict[Source, SourceCounts]:
        return {s: {"attempts": self.attempts[s], "wrong": self.wrong[s]} for s in SOURCES}

    def by_source_summary(self) -> dict[Source, SourceRate]:
        return {
            s: {
                "attempts": self.attempts[s],
                "wrong_attempts": self.wrong[s],
                "error_rate": rate(self.wrong[s], self.attempts[s]),
            }
            for s in SOURCES
        }

    def by_source_rates(self) -> dict[Source, PairRates]:
        return {s: self.source_rates[s].to_rates() for s in SOURCES}


def question_sort_key(item: WrongQuestion, sort: MistakeSort) -> tuple[object, ...]:
    rates = item["rates"]
    if sort == "first_pass":
        fp = rates["first_pass_rate"]
        return (item["low_sample"], fp is None, fp if fp is not None else 999.0, -item["learners"], item["question_id"])
    if sort == "correction":
        cr = rates["correction_rate"]
        return (
            cr is None,
            item["low_sample"],
            cr if cr is not None else 999.0,
            -rates["correctable_first_wrong_pairs"],
            item["question_id"],
        )
    if sort == "wrong_submissions":
        return (-item["wrong_attempts"], -item["error_rate"], item["question_id"])
    return (
        -item["unresolved_learners"],
        -item["first_wrong_learners"],
        -item["wrong_attempts"],
        item["question_id"],
    )


def point_sort_key(item: WeakPoint) -> tuple[int, int, int, int]:
    return (
        -item["unresolved_learners"],
        -item["first_wrong_learners"],
        item["chapter_order"],
        item["knowledge_point_id"],
    )
