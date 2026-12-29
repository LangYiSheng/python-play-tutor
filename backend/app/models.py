from datetime import datetime, UTC
from uuid import uuid4
from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, JSON, String, Text, UniqueConstraint, text
from sqlalchemy.orm import Mapped, declared_attr, mapped_column, relationship
from .db import Base, RetirableContent
from .question_versioning import install as install_question_versioning


def now():
    return datetime.now(UTC)


def uid():
    return str(uuid4())


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    # Legacy accounts remain unassigned until an operator supplies a real number.
    student_id: Mapped[str | None] = mapped_column(String(32), unique=True, index=True)
    name: Mapped[str] = mapped_column(String(80))
    role: Mapped[str] = mapped_column(String(16), default="student")
    password_hash: Mapped[str] = mapped_column(Text)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    disabled: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))


def default_keybindings():
    return {"schema": 1, "bindings": {}, "pace_mode": "hold"}


class StudentPreference(Base):
    __tablename__ = "student_preferences"
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    keybindings: Mapped[dict] = mapped_column(JSON, default=default_keybindings)
    tutorial_versions: Mapped[dict] = mapped_column(JSON, default=dict)
    tutorials_muted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("false"))
    last_seen_release_seq: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class AuthSession(Base):
    __tablename__ = "auth_sessions"
    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    # A deleted teacher session revokes the associated preview credentials.
    preview_teacher_token_hash: Mapped[str | None] = mapped_column(String(64))


class Classroom(Base):
    __tablename__ = "classrooms"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    course_id: Mapped[int] = mapped_column(ForeignKey("course_instances.id"), index=True)
    course: Mapped["CourseInstance"] = relationship()

    @property
    def teacher_id(self):
        return self.course.teacher_id

    join_code: Mapped[str] = mapped_column(String(24), unique=True)
    status: Mapped[str] = mapped_column(String(16), default="active", server_default="active")


class TownPreviewStudent(Base):
    __tablename__ = "town_preview_students"
    __table_args__ = (UniqueConstraint("teacher_id", "classroom_id", name="uq_town_preview_teacher_classroom"),)
    student_user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id"))
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)


class CourseInstance(Base):
    __tablename__ = "course_instances"
    id: Mapped[int] = mapped_column(primary_key=True)
    teacher_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    package_id: Mapped[str] = mapped_column(String(100))
    name: Mapped[str] = mapped_column(String(200))
    package_version: Mapped[str] = mapped_column(String(100))
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class CourseContent:
    """NULL instance rows are retained import sources, never a class-owned definition."""
    course_instance_id: Mapped[int | None] = mapped_column(ForeignKey("course_instances.id"), nullable=True, index=True)
    stable_id: Mapped[str | None] = mapped_column(String(100), nullable=True)

    @declared_attr.directive
    def __table_args__(cls):
        return (UniqueConstraint("course_instance_id", "stable_id", name=f"uq_{cls.__tablename__}_instance_stable"),)


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (Index("ix_memberships_classroom_user", "classroom_id", "user_id"),)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True)


class ExperienceCheckpoint(Base):
    __tablename__ = "experience_checkpoints"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(80))
    definition_hash: Mapped[str] = mapped_column(String(64))
    snapshot: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class Chapter(RetirableContent, CourseContent, Base):
    __tablename__ = "chapters"
    __table_args__ = (
        UniqueConstraint("course_instance_id", "stable_id", name="uq_chapters_instance_stable"),
        Index("uq_chapters_instance_order", "course_instance_id", "order_index", unique=True,
              sqlite_where=text("deleted_at IS NULL"), postgresql_where=text("deleted_at IS NULL")),
        Index("uq_chapters_template_order", "order_index", unique=True,
              sqlite_where=text("course_instance_id IS NULL"), postgresql_where=text("course_instance_id IS NULL")),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    content: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    title: Mapped[str] = mapped_column(String(200))
    order_index: Mapped[int] = mapped_column(Integer)
    map_mode: Mapped[str] = mapped_column(String(24), default="procedural", server_default="procedural")
    map_config: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    map_compiled: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    map_revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    prerequisite_chapter_id: Mapped[int | None] = mapped_column(ForeignKey("chapters.id", ondelete="SET NULL"), nullable=True)
    course_id: Mapped[int] = mapped_column(Integer, default=43)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)


class KnowledgePoint(RetirableContent, CourseContent, Base):
    __tablename__ = "knowledge_points"
    id: Mapped[int] = mapped_column(primary_key=True)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    content: Mapped[dict] = mapped_column(JSON, default=dict)


class Material(RetirableContent, CourseContent, Base):
    __tablename__ = "materials"
    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(24), default="text")
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)

    content: Mapped[dict] = mapped_column(JSON, default=dict)
    storage_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(24), default="ready")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class MaterialChapter(Base):
    __tablename__ = "material_chapters"
    __table_args__ = (CheckConstraint("task_role IN ('required', 'optional', 'reference')", name="ck_material_task_role"),)
    task_role: Mapped[str] = mapped_column(String(16), default="required", server_default="required")
    rule: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    order_index: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    material_id: Mapped[int] = mapped_column(ForeignKey("materials.id", ondelete="CASCADE"), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True, index=True)


class MaterialParticipation(Base):
    __tablename__ = "material_participation"
    __table_args__ = (Index("ix_material_participation_classroom_user", "classroom_id", "user_id"),)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True)
    material_id: Mapped[int] = mapped_column(ForeignKey("materials.id", ondelete="CASCADE"), primary_key=True)
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)


class Activity(RetirableContent, CourseContent, Base):
    __tablename__ = "activities"
    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(24))
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    assistant_allowed: Mapped[bool] = mapped_column(Boolean, default=True)
    npc_key: Mapped[str | None] = mapped_column(String(80), nullable=True)
    content: Mapped[dict] = mapped_column(JSON, default=dict)


class ChapterRelease(Base):
    __tablename__ = "chapter_releases"
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id"), primary_key=True)
    status: Mapped[str] = mapped_column(String(24), default="published")
    opens_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Npc(CourseContent, Base):
    __tablename__ = "npcs"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    name: Mapped[str] = mapped_column(String(80))
    map_key: Mapped[str | None] = mapped_column(String(40), nullable=True)
    tile_x: Mapped[int | None] = mapped_column(Integer, nullable=True)
    tile_y: Mapped[int | None] = mapped_column(Integer, nullable=True)
    direction: Mapped[str] = mapped_column(String(8), default="down")
    portrait: Mapped[str] = mapped_column(Text)
    sprite: Mapped[str] = mapped_column(Text)
    persona: Mapped[str] = mapped_column(Text, default="")
    appearance_condition: Mapped[dict] = mapped_column(JSON, default=lambda: {"always": True})

    @property
    def placement(self):
        if self.map_key is None:
            return None
        return {"map_key": self.map_key, "tile_x": self.tile_x, "tile_y": self.tile_y, "direction": self.direction}

    @placement.setter
    def placement(self, value):
        self.map_key = value["map_key"] if value else None
        self.tile_x = value["tile_x"] if value else None
        self.tile_y = value["tile_y"] if value else None
        self.direction = value["direction"] if value else "down"


class QuestDefinition(RetirableContent, CourseContent, Base):
    __tablename__ = "quest_definitions"
    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    chapter_id: Mapped[int | None] = mapped_column(ForeignKey("chapters.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    definition: Mapped[dict] = mapped_column(JSON)


class PlayerQuest(Base):
    __tablename__ = "player_quests"
    __table_args__ = (UniqueConstraint("user_id", "classroom_id", "quest_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)
    quest_id: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(24), default="active")
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class NodeState(Base):
    __tablename__ = "node_states"
    player_quest_id: Mapped[int] = mapped_column(ForeignKey("player_quests.id", ondelete="CASCADE"), primary_key=True)
    node_id: Mapped[str] = mapped_column(String(100), primary_key=True)
    status: Mapped[str] = mapped_column(String(24), default="complete")
    choice: Mapped[str | None] = mapped_column(String(80), nullable=True)
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)


WORLD_FLAG_KEY_MAX_LENGTH = 320


class WorldFlag(Base):
    __tablename__ = "world_flags"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    key: Mapped[str] = mapped_column(String(WORLD_FLAG_KEY_MAX_LENGTH), primary_key=True)


class PlayerPosition(Base):
    __tablename__ = "player_positions"
    map_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    map_key: Mapped[str] = mapped_column(String(40), default="town_hub")
    tile_x: Mapped[int] = mapped_column(Integer, default=22)
    tile_y: Mapped[int] = mapped_column(Integer, default=36)
    direction: Mapped[str] = mapped_column(String(8), default="down")
    chapter_id: Mapped[int | None] = mapped_column(ForeignKey("chapters.id", ondelete="SET NULL"), nullable=True)


class BuildingUnlock(Base):
    __tablename__ = "building_unlocks"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), primary_key=True)
    course_instance_id: Mapped[int] = mapped_column(ForeignKey("course_instances.id"), primary_key=True)
    building_id: Mapped[str] = mapped_column(String(100), primary_key=True)


class LearningEvent(Base):
    __tablename__ = "learning_events"
    __table_args__ = (UniqueConstraint("user_id", "classroom_id", "event_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    event_id: Mapped[str] = mapped_column(String(100))
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)
    player_quest_id: Mapped[int] = mapped_column(ForeignKey("player_quests.id"))
    node_id: Mapped[str] = mapped_column(String(100))
    evidence: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class LearningRecord(Base):
    __tablename__ = "learning_records"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)
    activity_id: Mapped[str] = mapped_column(ForeignKey("activities.id"), index=True)
    kind: Mapped[str] = mapped_column(String(24), default="participation")
    data: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class StoryDefinition(RetirableContent, CourseContent, Base):
    __tablename__ = "story_definitions"
    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    chapter_id: Mapped[int | None] = mapped_column(ForeignKey("chapters.id"), nullable=True)
    quest_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    content: Mapped[dict] = mapped_column(JSON)


class StorySession(Base):
    __tablename__ = "story_sessions"
    __table_args__ = (
        Index("uq_story_session_open", "user_id", "classroom_id", unique=True,
              postgresql_where=text("status IN ('active', 'waiting')"), sqlite_where=text("status IN ('active', 'waiting')")),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)
    story_id: Mapped[str] = mapped_column(String(100))
    npc_key: Mapped[str | None] = mapped_column(ForeignKey("npcs.key"), nullable=True)
    interaction_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    anchor: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    node_id: Mapped[str] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(16), default="active")
    revision: Mapped[int] = mapped_column(Integer, default=0)
    pending_activity_id: Mapped[str | None] = mapped_column(String(100), nullable=True)
    return_mapping: Mapped[dict] = mapped_column(JSON, default=dict)
    receipts: Mapped[list] = mapped_column(JSON, default=list)


class Question(RetirableContent, CourseContent, Base):
    __tablename__ = "questions"
    content_revision: Mapped[int] = mapped_column(default=1, server_default="1")
    # Includes metadata edits. content_revision still exclusively controls reissuing exam questions.
    definition_revision: Mapped[int] = mapped_column(default=1, server_default="1")
    origin: Mapped[str] = mapped_column(String(24), default="imported", server_default=text("'imported'"))
    __table_args__ = (
        UniqueConstraint("course_instance_id", "stable_id", name="uq_questions_instance_stable"),
        CheckConstraint("source_type IN ('ai_generated', 'imported')", name="ck_questions_source_type"),
        CheckConstraint("status IN ('draft', 'ready', 'disabled')", name="ck_questions_status"),
    )
    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    owner_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    source_type: Mapped[str] = mapped_column(String(24), default="imported", server_default=text("'imported'"))
    status: Mapped[str] = mapped_column(String(16), default="draft", server_default=text("'draft'"))
    title: Mapped[str] = mapped_column(String(200))
    kind: Mapped[str] = mapped_column(String(24))
    prompt: Mapped[str] = mapped_column(Text)
    options: Mapped[list] = mapped_column(JSON, default=list)
    samples: Mapped[list] = mapped_column(JSON, default=list)
    hints: Mapped[list] = mapped_column(JSON, default=list, server_default=text("'[]'"))
    starter_code: Mapped[str] = mapped_column(Text, default="", server_default=text("''"))
    structure: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    source: Mapped[dict] = mapped_column(JSON, default=dict)


class QuestionChapter(Base):
    __tablename__ = "question_chapters"
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True, index=True)


class QuestionKnowledgePoint(Base):
    __tablename__ = "question_knowledge_points"
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True)
    knowledge_point_id: Mapped[int] = mapped_column(ForeignKey("knowledge_points.id", ondelete="CASCADE"), primary_key=True, index=True)


class ActivityQuestion(Base):
    __tablename__ = "activity_questions"
    __table_args__ = (CheckConstraint("order_index >= 0", name="ck_activity_questions_order_index"),)
    activity_id: Mapped[str] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"), primary_key=True, index=True)
    order_index: Mapped[int] = mapped_column(Integer)


class QuestionSecret(Base):
    __tablename__ = "question_secrets"
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"), primary_key=True)
    answer: Mapped[dict | list | str | bool | int | float | None] = mapped_column(JSON, nullable=True)
    hidden_cases: Mapped[list] = mapped_column(JSON, default=list)


class QuestionVersion(Base):
    __tablename__ = "question_versions"
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True)
    revision: Mapped[int] = mapped_column(primary_key=True)
    public_payload: Mapped[dict] = mapped_column(JSON)
    private_payload: Mapped[dict] = mapped_column(JSON, deferred=True)
    chapter_ids: Mapped[list[int]] = mapped_column(JSON)
    knowledge_point_ids: Mapped[list[int]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


install_question_versioning(Question, QuestionSecret, QuestionChapter, QuestionKnowledgePoint, QuestionVersion)


class Submission(Base):
    __tablename__ = "submissions"
    __table_args__ = (
        UniqueConstraint("user_id", "classroom_id", "idempotency_key"),
        Index(
            "ix_submissions_prepared_queue",
            "created_at",
            "id",
            postgresql_where=text("status = 'prepared'"),
            sqlite_where=text("status = 'prepared'"),
        ),
        Index("ix_submissions_classroom_mode_created", "classroom_id", "mode", "created_at"),
        Index("ix_submissions_room_question_user", "classroom_id", "question_id", "user_id", "created_at"),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)
    round_id: Mapped[str | None] = mapped_column(String(36), index=True)
    round_item_id: Mapped[int | None]
    practice_mode: Mapped[str | None] = mapped_column(String(16))
    practice_receipt: Mapped[dict | None] = mapped_column(JSON)
    activity_id: Mapped[str | None] = mapped_column(ForeignKey("activities.id"), index=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"), index=True)
    question_revision: Mapped[int | None]
    idempotency_key: Mapped[str] = mapped_column(String(100))
    mode: Mapped[str] = mapped_column(String(16), default="submit")
    status: Mapped[str] = mapped_column(String(24), default="queued")
    answer: Mapped[dict | list | str | bool | None] = mapped_column(JSON, nullable=True)
    code: Mapped[str | None] = mapped_column(Text, nullable=True)
    judge_token: Mapped[str | None] = mapped_column(Text, nullable=True)
    feedback: Mapped[dict] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class AssessmentAttempt(Base):
    __tablename__ = "assessment_attempts"
    __table_args__ = (UniqueConstraint("user_id", "classroom_id", "activity_id"),
                      CheckConstraint("state IN ('draft', 'submitted', 'reopened')", name="ck_assessment_attempt_state"))
    question_revisions: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id"), index=True)
    activity_id: Mapped[str] = mapped_column(ForeignKey("activities.id"), index=True)
    state: Mapped[str] = mapped_column(String(16), default="draft")
    revision: Mapped[int] = mapped_column(Integer, default=0)
    question_ids: Mapped[list] = mapped_column(JSON, default=list)
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    submission_ids: Mapped[dict] = mapped_column(JSON, default=dict)
    idempotency_key: Mapped[str | None] = mapped_column(String(100), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class CourseExample(CourseContent, Base):
    __tablename__ = "course_examples"
    id: Mapped[int] = mapped_column(primary_key=True)
    content: Mapped[dict] = mapped_column(JSON)

class ChapterProgressState(Base):
    __tablename__ = "chapter_progress_states"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True)
    boss_unlocked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    chapter_cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class TaskStarBest(Base):
    __tablename__ = "task_star_bests"
    __table_args__ = (CheckConstraint("best_stars BETWEEN 1 AND 3", name="ck_task_star_best"),)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), primary_key=True)
    chapter_id: Mapped[int] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"), primary_key=True)
    task_key: Mapped[str] = mapped_column(String(128), primary_key=True)
    task_kind: Mapped[str] = mapped_column(String(24))
    best_stars: Mapped[int]
    best_accuracy: Mapped[int | None]
    best_evidence_id: Mapped[str | None] = mapped_column(String(64))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now, onupdate=now)


class PracticeRound(Base):
    __tablename__ = "practice_rounds"
    __table_args__ = (
        CheckConstraint("mode IN ('standard','weak_recovery','arena')", name="ck_practice_round_mode"),
        CheckConstraint("status IN ('in_progress','completed','abandoned')", name="ck_practice_round_status"),
        Index("uq_practice_rounds_active_activity", "user_id", "classroom_id", "activity_id", unique=True,
              sqlite_where=text("activity_id IS NOT NULL AND status = 'in_progress'"),
              postgresql_where=text("activity_id IS NOT NULL AND status = 'in_progress'")),
        Index("uq_practice_rounds_active_arena", "user_id", "classroom_id", unique=True,
              sqlite_where=text("mode = 'arena' AND status = 'in_progress'"),
              postgresql_where=text("mode = 'arena' AND status = 'in_progress'")),
    )
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=uid)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    classroom_id: Mapped[int] = mapped_column(ForeignKey("classrooms.id", ondelete="CASCADE"), index=True)
    activity_id: Mapped[str | None] = mapped_column(ForeignKey("activities.id", ondelete="CASCADE"), index=True)
    chapter_id: Mapped[int | None] = mapped_column(ForeignKey("chapters.id", ondelete="CASCADE"))
    mode: Mapped[str] = mapped_column(String(24))
    round_no: Mapped[int] = mapped_column(default=1, server_default="1")
    status: Mapped[str] = mapped_column(String(24), default="in_progress")
    grants_stars: Mapped[bool] = mapped_column(default=True, server_default=text("true"))
    base_round_id: Mapped[str | None] = mapped_column(ForeignKey("practice_rounds.id", ondelete="SET NULL"))
    filters: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}")
    correct_count: Mapped[int] = mapped_column(default=0, server_default="0")
    total_count: Mapped[int] = mapped_column(default=0, server_default="0")
    stars_earned: Mapped[int] = mapped_column(default=0, server_default="0")
    revision: Mapped[int] = mapped_column(default=0, server_default="0")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PracticeRoundItem(Base):
    __tablename__ = "practice_round_items"
    __table_args__ = (
        UniqueConstraint("round_id", "position", name="uq_practice_round_position"),
        CheckConstraint("depth IN (0,1)", name="ck_practice_item_depth"),
        CheckConstraint("status IN ('unanswered','accepted','wrong')", name="ck_practice_item_status"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    round_id: Mapped[str] = mapped_column(ForeignKey("practice_rounds.id", ondelete="CASCADE"), index=True)
    position: Mapped[int]
    slot_index: Mapped[int]
    depth: Mapped[int] = mapped_column(default=0, server_default="0")
    parent_item_id: Mapped[int | None] = mapped_column(ForeignKey("practice_round_items.id", ondelete="SET NULL"))
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id"), index=True)
    question_revision: Mapped[int | None]
    knowledge_point_id: Mapped[int | None] = mapped_column(ForeignKey("knowledge_points.id", ondelete="SET NULL"))
    source_material_id: Mapped[int | None]
    source_page_no: Mapped[int | None]
    status: Mapped[str] = mapped_column(String(16), default="unanswered", server_default="unanswered")
    submission_id: Mapped[str | None] = mapped_column(ForeignKey("submissions.id", ondelete="SET NULL"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)


class QuestionExposure(Base):
    __tablename__ = "question_exposures"
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    course_instance_id: Mapped[int] = mapped_column(ForeignKey("course_instances.id", ondelete="CASCADE"), primary_key=True)
    question_id: Mapped[str] = mapped_column(ForeignKey("questions.id", ondelete="CASCADE"), primary_key=True)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
