"""Resolve an assignment for one operation. Only runtime callers receive keys.

System settings 1–3 remain the source of the existing connections. Row 4 stores
the additional providers, their encrypted credentials and the assignment map.
"""
from __future__ import annotations

import hmac
import json
import os
import re

from cryptography.fernet import InvalidToken
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import assistant_settings, service_connections
from .integration_models import AssistantModelSettings
from .model_capabilities import available_efforts

CATALOG_ID = 4
ASR_MODEL = "qwen-audio-3.1-asr-flash"
ASR_MODELS = (ASR_MODEL, ASR_MODEL + "-message", ASR_MODEL + "-streaming")
LEGACY = {"student": "学生助教", "legacy": "讲稿与出题", "speech": "语音服务"}
CONNECTION_IDS = {"student": 1, "legacy": service_connections.IDS["authoring"], "speech": service_connections.IDS["speech"]}

# A group default can be replaced independently of any of its children.
GROUPS = {
    "student": ("学生助教", {"assistant": "对话答疑", "summary": "对话摘要", "pet": "伴宠昵称审核"}),
    "authoring": ("教师命题", {
        "plan": "智能配题", "basic": "基础客观题", "code_order": "代码排序",
        "code_compare": "代码辨析", "code_input": "输入构造", "coding": "编程题",
        "revise": "AI 改题与换题", "blind_review": "独立复审", "solve": "编程题独立求解",
    }),
    "courseware": ("课件与讲稿", {
        "lecture": "讲稿生成", "digest": "逐页提炼", "knowledge": "知识点抽取", "review": "讲稿校准",
    }),
    "moderation": ("学生创作审核", {"work_blind": "独立作答", "work_review": "内容审核"}),
}
PARENT = {task: key for key, (_, tasks) in GROUPS.items() for task in tasks}
SPECIAL = {"vision": "课件图像识别", "tts": "讲稿配音", "asr": "教师语音输入"}
TASKS = set(GROUPS) | set(PARENT) | set(SPECIAL)
AUTHORING_TASKS = set(GROUPS["authoring"][1]) | {"knowledge"}


def beijing(base: str) -> bool:
    return bool(re.fullmatch(
        r"https://(?:dashscope\.aliyuncs\.com|[a-zA-Z0-9-]+\.cn-beijing\.maas\.aliyuncs\.com)/?", base
    ))


def catalog(db: Session | None) -> dict:
    row = db.get(AssistantModelSettings, CATALOG_ID) if db is not None else None
    return row.configuration if row else {}


def legacy_config(db: Session, pid: str, *, include_key: bool) -> dict:
    if pid == "student":
        return dict(assistant_settings.configuration(db, include_key=include_key))
    service: service_connections.Service = "speech" if pid == "speech" else "authoring"
    return dict(service_connections.configuration(service, db, include_key=include_key))


def supported_defaults(data: dict, pid: str, config: dict) -> dict:
    """Respect declared capabilities without overwriting existing account settings."""
    extra = data.get("extensions", {}).get(pid)
    if not extra or extra["base_url"] != config.get("base_url", "").rstrip("/"):
        return config
    models = {m["id"]: m for m in extra["models"] if m["kind"] == "chat"}
    result = dict(config)
    selected = models.get(config.get("model"))
    levels = available_efforts(extra["base_url"], selected) if selected else None
    if levels is not None:
        key = "reasoning_effort" if pid == "student" else "effort"
        if config.get(key) not in levels:
            result[key] = ""
        if "task_efforts" in config:
            result["task_efforts"] = {task: v for task, v in config["task_efforts"].items() if v in levels}
    if models.get(config.get("vision_model"), {}).get("vision") is False:
        result["visual_disabled"] = True
    return result


def legacy_providers(db: Session) -> dict[str, dict]:
    result = {}
    data = catalog(db)
    extensions = data.get("extensions", {})
    for pid, name in LEGACY.items():
        value = legacy_config(db, pid, include_key=False)
        service: service_connections.Service = "speech" if pid == "speech" else "authoring"
        row = db.get(AssistantModelSettings, CONNECTION_IDS[pid])
        configured = bool(row.encrypted_key if row else os.getenv("REBORN_AI_API_KEY") if pid == "student"
                          else service_connections.environment(service)["api_key"])
        base = value["base_url"].rstrip("/")
        protocol = value.get("protocol", "openai")
        extra = extensions.get(pid)
        if extra and extra["base_url"] == base and pid != "speech" and extra["protocol"] in (
            "openai", "deepseek", "anthropic"
        ):
            protocol = extra["protocol"]
        models = []
        if value["model"]:
            models.append({"id": value["model"], "kind": "tts" if pid == "speech" else "chat",
                           "vision": None, "efforts": None, "voice": value.get("voice", "")})
        if (vision := value.get("vision_model")) and vision != value["model"]:
            models.append({"id": vision, "kind": "chat", "vision": True, "efforts": None})
        if pid == "speech" and protocol == "dashscope" and beijing(base):
            active = data.get("bindings", {}).get("asr", {})
            models.extend({"id": model, "kind": "asr"} for model in ASR_MODELS if
                          model == ASR_MODEL or (active.get("provider") == pid and active.get("model") == model))
        if extra and (extra["base_url"], extra["protocol"]) == (base, protocol):
            name = extra.get("name") or name
            # Keep the base connection usable even when the list is edited.
            by_id = {m["id"]: m for m in models}
            by_id.update({m["id"]: m for m in extra["models"] if m["id"] not in by_id or
                          by_id[m["id"]]["kind"] == m["kind"]})
            models = list(by_id.values())
        result[pid] = {"id": pid, "name": name, "builtin": True, "key_configured": configured,
                       "connection_revision": row.revision if row else 0, "default_model": value["model"],
                       "protocol": protocol, "base_url": base, "models": models}
    return result


def shared_provider(db: Session, existing: dict[str, dict]) -> tuple[str, str] | None:
    """Expose one account only when it represents both existing routes without information loss."""
    left, right = existing["student"], existing["legacy"]
    if any(left[k] != right[k] for k in ("base_url", "protocol", "default_model", "key_configured")):
        return None
    if not left["base_url"]:
        return None
    if left["key_configured"]:
        try:
            keys = [legacy_config(db, pid, include_key=True)["api_key"] for pid in ("student", "legacy")]
        except HTTPException:
            # Keep the catalog editable for an administrator repairing a lost key.
            return None
        if not keys[0] or not hmac.compare_digest(keys[0].encode(), keys[1].encode()):
            return None
    # Prefer the account with the more complete, administrator-confirmed model list.
    for primary, peer in ((left, right), (right, left)):
        models = {m["id"]: m for m in primary["models"]}
        if all(m["id"] in models and all(v is None or models[m["id"]].get(k) == v for k, v in m.items())
               for m in peer["models"]):
            return primary["id"], peer["id"]
    return None


def provider_names(db: Session) -> dict[str, str]:
    data = catalog(db)
    return {**LEGACY, **{pid: p["name"] for group in ("extensions", "providers")
                         for pid, p in data.get(group, {}).items() if p.get("name")}}


def fallback(task: str) -> str:
    if task in ("asr", "tts"):
        return "speech"
    return "student" if PARENT.get(task, task) == "student" else "legacy"


def binding_for(data: dict, task: str) -> dict | None:
    bindings: dict[str, dict] = data.get("bindings", {})
    return bindings.get(task) or bindings.get(PARENT.get(task, ""))


def provider_for(db: Session, task: str) -> str:
    key = task.partition(":")[0]
    target = binding_for(catalog(db), key)
    return target["provider"] if target else fallback(key)


def guard_running(db: Session, tasks: set[str]) -> None:
    """Keep a queued/running multi-request batch on the same route until it settles."""
    from .authoring.models import AuthoringJob
    from .course_studio.models import CourseStudioJob
    from .narration.models import NarrationJob

    authoring = bool(tasks.intersection(GROUPS["authoring"][1].keys() - {"plan"}))
    if authoring and db.scalar(select(AuthoringJob.id).where(AuthoringJob.status.in_(("queued", "running"))).limit(1)):
        raise HTTPException(409, "仍有命题批次在运行，请在批次完成或暂停后更改命题模型")
    if authoring or "knowledge" in tasks:
        if db.scalar(select(CourseStudioJob.id).where(CourseStudioJob.status.in_(("queued", "running"))).limit(1)):
            raise HTTPException(409, "仍有备课任务在进行，请在任务结束后更改对应模型")
    if tasks.intersection(set(GROUPS["courseware"][1]) | {"vision", "tts"}):
        if db.scalar(select(NarrationJob.id).where(NarrationJob.status.in_(("queued", "running"))).limit(1)):
            raise HTTPException(409, "仍有课件任务在运行，请在任务结束后更改对应模型")


def guard_provider(db: Session, pid: str) -> None:
    data = catalog(db)
    active = {task for task in TASKS - GROUPS.keys()
              if (binding_for(data, task) or {"provider": fallback(task)})["provider"] == pid}
    guard_running(db, active)


def protect_base(db: Session, pid: str, settings: dict, replacement: str | None, clear: bool) -> None:
    old = legacy_config(db, pid, include_key=False)
    fields = ("base_url", "model", "protocol", "vision_model", "voice", "effort", "reasoning_effort", "task_efforts")
    if not replacement and not clear and all(settings.get(k) == old.get(k) for k in fields):
        return
    if not replacement and not clear and legacy_config(db, pid, include_key=True)["api_key"]:
        if old["base_url"].rstrip("/") != settings["base_url"].rstrip("/"):
            raise HTTPException(422, "修改连接地址后请重新输入密钥，或清除原密钥")
    guard_provider(db, pid)
    if clear or any(settings.get(k) != old.get(k) for k in ("base_url", "model", "vision_model", "protocol")):
        if any(b["provider"] == pid for b in catalog(db).get("bindings", {}).values()):
            raise HTTPException(409, "已有功能单独指定此连接，请先在功能用模中解除指定")


def secrets_for(row: AssistantModelSettings | None) -> dict[str, str]:
    if not row or not row.encrypted_key:
        return {}
    try:
        keys: dict[str, str] = json.loads(assistant_settings.cipher().decrypt(row.encrypted_key.encode()))
        return keys
    except (InvalidToken, ValueError):
        raise HTTPException(503, "模型库密钥无法解密，请检查主密钥文件") from None


def chat_url(provider: dict) -> str:
    base: str = provider["base_url"].rstrip("/")
    return base + "/compatible-mode/v1" if provider["protocol"] == "dashscope" else base


class Routes:
    """Resolve only required credentials, without retaining a DB session in background tasks."""

    def __init__(self, db: Session | None):
        self.db = db
        self.row = db.get(AssistantModelSettings, CATALOG_ID) if db is not None else None
        self.data = self.row.configuration if self.row else {}
        self._keys: dict[str, str] | None = None
        self._legacy: dict[str, dict] = {}

    def resolve(self, task: str) -> dict | None:
        target = binding_for(self.data, task)
        if not target or self.db is None:
            return None
        pid, model = target["provider"], target["model"]
        if pid in LEGACY:
            if pid not in self._legacy:
                provider = legacy_providers(self.db)[pid]
                provider["api_key"] = legacy_config(self.db, pid, include_key=True)["api_key"]
                self._legacy[pid] = provider
            provider = self._legacy[pid]
            key = provider["api_key"]
        else:
            provider = self.data["providers"][pid]
            if self._keys is None:
                self._keys = secrets_for(self.row)
            key = self._keys[pid]
        entry = next((m for m in provider["models"] if m["id"] == model), None)
        if not entry or not key or not provider["base_url"]:
            raise HTTPException(503, "已分配的模型不可用，请管理员检查功能用模")
        connection = {"base_url": provider["base_url"], "model": model, "api_key": key, "provider_id": pid}
        if task == "tts":
            return {**connection, "protocol": provider["protocol"], "voice": entry["voice"]}
        if task == "asr":
            return connection
        return {**connection, "base_url": chat_url(provider), "effort": target.get("effort", "")}


def asr_connection(db: Session) -> tuple[str, str, str]:
    value = Routes(db).resolve("asr")
    if value is None:
        value = {**service_connections.configuration("speech", db), "model": ASR_MODEL}
    if (value.get("protocol", "dashscope") != "dashscope" or not value.get("api_key")
            or not beijing(value.get("base_url", "")) or value["model"] not in ASR_MODELS):
        raise HTTPException(503, "请管理员在模型库配置北京地域的百炼语音识别服务")
    return value["base_url"].rstrip("/"), value["model"], value["api_key"]


def authoring_config(db: Session | None, config: dict, group: str = "authoring") -> dict:
    routes = Routes(db)
    config = supported_defaults(routes.data, "legacy", config)
    base = config
    if target := routes.resolve(group):
        config = {**config, **target, "task_efforts": {}}
    tasks = GROUPS["moderation"][1] if group == "moderation" else AUTHORING_TASKS
    overrides = {task: route for task in tasks if (route := routes.resolve(task))}
    if group == "authoring":
        # Set the level only on this operation. The older task_efforts fallbacks
        # also affected blind review, independent solutions and revisions.
        for task, level in routes.data.get("authoring_efforts", {}).items():
            if task not in routes.data.get("bindings", {}):
                route = overrides.setdefault(task, {
                    **{k: base.get(k, "") for k in ("base_url", "api_key", "model")}, "provider_id": "legacy",
                })
                route["effort"] = level
    if group == "authoring" and target and "knowledge" not in overrides:
        # Knowledge extraction belongs to courseware even though it shares this client.
        overrides["knowledge"] = {
            **{k: base.get(k, "") for k in ("base_url", "api_key", "model")},
            "provider_id": "legacy", "effort": base.get("task_efforts", {}).get("knowledge", base.get("effort", "")),
        }
    return {**config, "routes": overrides} if overrides else config


def assistant_config(db: Session, config: dict, task: str = "assistant") -> dict:
    routes = Routes(db)
    config = supported_defaults(routes.data, "student", config)
    base = config
    if target := routes.resolve(task):
        config = {**config, **target, "reasoning_effort": target["effort"]}
    if task == "assistant" and (summary := routes.resolve("summary")):
        config["summary"] = {**summary, "reasoning_effort": summary["effort"]}
    elif task == "assistant" and target:
        config["summary"] = {key: base.get(key, "") for key in ("model", "base_url", "api_key", "reasoning_effort")}
    return config


def narration_config(db: Session | None, config: dict, task: str) -> dict:
    routes = Routes(db)
    result = dict(supported_defaults(routes.data, "legacy", config))
    if target := routes.resolve(task):
        result.update(target, task_efforts={})
    if vision := routes.resolve("vision"):
        result.update(vision_model=vision["model"], visual=vision, visual_disabled=False)
    elif target:
        # The old vision model must never be sent with a different provider's credentials.
        result["visual"] = {key: config[key] for key in ("api_key", "base_url", "effort")}
    return result


def speech_config(db: Session | None, config: dict) -> dict:
    target = Routes(db).resolve("tts")
    if not target:
        return config
    if target["protocol"] == "deepseek":
        target.update(format="wav", speed=1)
    if target["protocol"] == "dashscope":
        if config["format"] not in {"mp3", "wav", "pcm", "opus"}:
            target.update(format="mp3")
        target.update(speed=min(2, max(0.5, config["speed"])))
    return {**config, **target}
