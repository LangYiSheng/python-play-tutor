"""Administrator-only model registration, discovery and per-feature assignments."""
import json
import time
from typing import Annotated, Any, Literal, Self
from urllib.parse import urlsplit
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import model_catalog as registry
from .assistant_settings import cipher
from .auth import require_admin
from .chat_parameters import ANTHROPIC_URL, chat_path, model_headers, model_payload, model_reply
from .db import get_db
from .integration_models import AssistantModelSettings
from .model_capabilities import EFFORTS, RECOMMENDATIONS, available_efforts, capabilities
from .models import User
from .narration.tts_catalog import VOICE_CATALOG

router = APIRouter(prefix="/admin/model-catalog", tags=["model-catalog"], dependencies=[Depends(require_admin)])
DB = Annotated[Session, Depends(get_db)]
ModelID = Annotated[str, Field(min_length=1, max_length=200, pattern=r"^[^\s\x00-\x1f]+$")]


class Payload(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Model(Payload):
    id: ModelID
    kind: Literal["chat", "tts", "asr"] = "chat"
    vision: bool | None = None
    efforts: list[str] | None = Field(default=None, max_length=7)
    context: int | None = Field(default=None, ge=1, le=100_000_000)
    voice: str = Field(default="", max_length=200)

    @model_validator(mode="after")
    def validate_capabilities(self) -> Self:
        if self.efforts and set(self.efforts).difference(EFFORTS):
            raise ValueError("思考等级不可用")
        if self.kind == "tts" and not self.voice:
            raise ValueError("请为合成模型指定默认音色")
        if self.kind != "chat":
            self.context = self.vision = self.efforts = None
        if self.kind != "tts":
            self.voice = ""
        return self


class Connection(Payload):
    id: str = Field(default="", max_length=100)
    base_url: str = Field(max_length=500)
    protocol: Literal["openai", "deepseek", "dashscope", "anthropic"] = "openai"
    api_key: str = Field(default="", max_length=4096, pattern=r"^[ -~]*$")

    @model_validator(mode="after")
    def valid_url(self) -> Self:
        self.base_url = self.base_url.rstrip("/")
        url = urlsplit(self.base_url)
        if (url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None
                or url.query or url.fragment or "\\" in self.base_url or any(c.isspace() for c in self.base_url)
                or url.port == 0):
            raise ValueError("请输入不含凭据和查询参数的 HTTPS 地址")
        if self.protocol == "dashscope" and not registry.beijing(self.base_url):
            raise ValueError("请填写北京地域百炼工作空间域名或 https://dashscope.aliyuncs.com")
        if self.protocol == "anthropic" and self.base_url != ANTHROPIC_URL:
            raise ValueError("Anthropic 原生协议请使用 https://api.anthropic.com/v1")
        return self


class Provider(Connection):
    expected_revision: int = Field(ge=0)
    connection_revision: int | None = Field(default=None, ge=0)
    peer_revision: int | None = Field(default=None, ge=0)
    default_model: ModelID | None = None
    clear_key: bool = False
    name: str = Field(min_length=1, max_length=64)
    models: list[Model] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def check_models(self) -> Self:
        if self.clear_key and (self.api_key or self.id not in registry.LEGACY):
            raise ValueError("无法同时清除和更换密钥")
        if len({m.id for m in self.models}) != len(self.models):
            raise ValueError("同一连接的模型名称不能重复")
        for model in self.models:
            if self.protocol == "anthropic" and (model.kind != "chat" or
                                                  set(model.efforts or ()).intersection({"none", "minimal"})):
                raise ValueError("Anthropic 仅支持大语言模型，不支持关闭或最少思考等级")
            if model.kind == "asr" and (self.protocol != "dashscope" or model.id not in registry.ASR_MODELS):
                raise ValueError("语音识别需使用北京地域的千问语音识别模型")
        return self


class Target(Payload):
    provider: str = Field(min_length=1, max_length=100)
    model: ModelID
    effort: str = Field(default="", max_length=20)
    follow_model: bool = False


class Assignments(Payload):
    expected_revision: int = Field(ge=0)
    bindings: dict[str, Target] = Field(max_length=len(registry.TASKS))


def validate(bindings: dict, providers: dict) -> None:
    for task, target in bindings.items():
        if task not in registry.TASKS:
            raise HTTPException(422, "该功能尚不支持模型分配")
        pid = target["provider"]
        provider = providers.get(pid)
        kind = task if task in ("tts", "asr") else "chat"
        if not provider or not provider.get("key_configured", True) or not provider["base_url"]:
            raise HTTPException(422, "请先配置所选模型的连接")
        model = next((m for m in provider["models"] if m["id"] == target["model"] and m["kind"] == kind), None)
        if not model:
            raise HTTPException(422, "该模型已移除或与功能不兼容，请先调整功能用模")
        if task == "vision" and not model.get("vision"):
            raise HTTPException(422, "课件图像识别需要已确认支持图片输入的模型")
        levels = available_efforts(provider["base_url"], model) if kind == "chat" else None
        if target.get("effort") and target["effort"] not in (levels or ()):
            raise HTTPException(422, "该模型未确认支持所选思考等级，请调整功能用模")


@router.get("")
def read_catalog(db: DB) -> dict:
    row = db.get(AssistantModelSettings, registry.CATALOG_ID)
    data = row.configuration if row else {}
    legacy = registry.legacy_providers(db)
    private = dict(data.get("providers", {}))
    providers = [*legacy.values(), *({**p, "key_configured": True} for p in private.values())]
    defaults = {}
    connections = {pid: registry.supported_defaults(data, pid, registry.legacy_config(db, pid, include_key=False))
                   for pid in legacy}
    for task in registry.TASKS:
        pid = registry.fallback(task)
        raw = connections[pid]
        effort = raw.get("task_efforts", {}).get(task, raw.get("effort", raw.get("reasoning_effort", "")))
        model = raw.get("vision_model") if task == "vision" else raw["model"]
        if task == "asr":
            model = registry.ASR_MODEL if any(m["kind"] == "asr" for m in legacy[pid]["models"]) else ""
        capable = not (task == "vision" and raw.get("visual_disabled"))
        defaults[task] = {"provider": pid, "model": model, "effort": effort,
                          "ready": bool(capable and model and legacy[pid]["base_url"] and legacy[pid]["key_configured"])}
    bindings = {task: dict(t) for task, t in data.get("bindings", {}).items()}
    if pair := registry.shared_provider(db, legacy):
        primary, peer = pair
        legacy[primary]["peer_revision"] = legacy[peer]["connection_revision"]
        providers = [p for p in providers if p["id"] != peer]
        for target in (*bindings.values(), *defaults.values()):
            if target["provider"] == peer:
                target["provider"] = primary
    for provider in providers:
        provider["models"] = [{**m, "efforts": available_efforts(provider["base_url"], m)}
                              if m["kind"] == "chat" else m for m in provider["models"]]
    for task, level in data.get("authoring_efforts", {}).items():
        group = bindings.get("authoring") or defaults["authoring"]
        bindings[task] = {"provider": group["provider"], "model": group["model"], "effort": level,
                          "follow_model": True}
    return {"revision": row.revision if row else 0, "providers": providers, "bindings": bindings,
            "voices": VOICE_CATALOG, "recommendations": RECOMMENDATIONS,
            "groups": [{"id": key, "title": title, "tasks": tasks} for key, (title, tasks) in registry.GROUPS.items()],
            "special": registry.SPECIAL, "defaults": defaults, "efforts": EFFORTS, "asr_models": registry.ASR_MODELS}


def editing(db: Session, revision: int) -> AssistantModelSettings:
    db.scalar(select(User).where(User.role == "admin").order_by(User.id).limit(1).with_for_update())
    row = db.get(AssistantModelSettings, registry.CATALOG_ID, with_for_update=True)
    if revision != (row.revision if row else 0):
        raise HTTPException(409, "设置已被其他管理员更改，请刷新后再保存")
    if not row:
        row = AssistantModelSettings(id=registry.CATALOG_ID, revision=0, configuration={})
        db.add(row)
    return row


def write(db: Session, row: AssistantModelSettings, *, keys: dict[str, str] | None = None, **update: Any) -> dict:
    configuration = {**row.configuration, **update}
    if levels := configuration.get("authoring_efforts"):
        providers = {**registry.legacy_providers(db), **configuration.get("providers", {})}
        parent = configuration.get("bindings", {}).get("authoring") or {
            "provider": "legacy", "model": providers["legacy"]["default_model"],
        }
        validate({task: {**parent, "effort": level} for task, level in levels.items()}, providers)
    if keys is not None:
        row.encrypted_key = cipher(create=True).encrypt(json.dumps(keys).encode()).decode() if keys else ""
    row.configuration = configuration
    row.revision += 1
    db.commit()
    return read_catalog(db)


@router.put("/bindings")
def assign(body: Assignments, db: DB) -> dict:
    row = editing(db, body.expected_revision)
    bindings = body.model_dump()["bindings"]
    legacy = registry.legacy_providers(db)
    levels = {}
    for task, binding in list(bindings.items()):
        if not binding.pop("follow_model"):
            continue
        if task not in registry.GROUPS["authoring"][1] or not binding["effort"]:
            raise HTTPException(422, "仅命题子项可单独设置思考等级")
        levels[task] = bindings.pop(task)["effort"]
    providers = {**legacy, **row.configuration.get("providers", {})}
    validate(bindings, providers)
    if pair := registry.shared_provider(db, legacy):
        primary, peer = pair
        # A change elsewhere must not move an existing job's billing or runtime route.
        for task, old in row.configuration.get("bindings", {}).items():
            if old["provider"] == peer and bindings.get(task) == {**old, "provider": primary}:
                bindings[task] = old
    changed = {task for task in registry.TASKS - registry.GROUPS.keys()
               if registry.binding_for(row.configuration, task) != registry.binding_for({"bindings": bindings}, task)}
    previous = row.configuration.get("authoring_efforts", {})
    changed.update(task for task in previous.keys() | levels.keys() if previous.get(task) != levels.get(task))
    registry.guard_running(db, changed)
    return write(db, row, bindings=bindings, authoring_efforts=levels)


def connection_key(request: Connection, existing: dict | None, keys: dict[str, str]) -> str:
    if request.id and not existing:
        raise HTTPException(404, "找不到该连接")
    if request.api_key:
        return request.api_key
    if existing and existing["base_url"] == request.base_url and existing["protocol"] == request.protocol:
        if keys.get(request.id):
            return keys[request.id]
        raise HTTPException(422, "请输入 API Key")
    raise HTTPException(422, "新连接或修改地址、协议后请重新输入密钥")


def update_connection(db: Session, body: Provider) -> None:
    """Edit a pre-existing connection without replacing limits, voice settings or other credentials."""
    pid = body.id
    current = registry.legacy_providers(db)[pid]
    if body.connection_revision is None:
        # Older clients can only extend a model list, never update credentials or routing.
        if (body.base_url != current["base_url"] or body.protocol != current["protocol"]
                or body.api_key or body.clear_key or body.default_model):
            raise HTTPException(409, "连接已变化，请刷新后再保存")
        return
    connection = db.get(AssistantModelSettings, registry.CONNECTION_IDS[pid], with_for_update=True)
    if body.connection_revision != (connection.revision if connection else 0):
        raise HTTPException(409, "连接已被修改，请刷新后再保存")
    if pid == "speech" and body.protocol == "anthropic":
        raise HTTPException(422, "语音服务不支持 Anthropic 协议")
    if pid != "speech" and body.protocol == "dashscope":
        raise HTTPException(422, "该连接请使用 OpenAI 兼容协议与兼容地址")
    raw = registry.legacy_config(db, pid, include_key=False)
    raw.pop("api_key", None)
    models = {m.id: m for m in body.models}
    primary = models.get(body.default_model or raw["model"])
    if not primary or primary.kind != ("tts" if pid == "speech" else "chat"):
        raise HTTPException(422, "请选择连接的默认模型")
    updated = {**raw, "base_url": body.base_url, "model": primary.id}
    if pid == "speech":
        updated.update(voice=primary.voice, protocol=body.protocol)
        if body.protocol == "deepseek":
            updated.update(format="wav", speed=1)
        elif body.protocol == "dashscope":
            if updated["format"] not in ("mp3", "wav", "pcm", "opus"):
                updated["format"] = "mp3"
            updated["speed"] = min(2, max(0.5, updated["speed"]))
    if pid == "legacy":
        vision = models.get(raw.get("vision_model", ""))
        if not vision or vision.kind != "chat":
            if raw.get("vision_model") not in (None, "", raw["model"]):
                raise HTTPException(422, "请保留课件图像识别使用的模型")
            updated["vision_model"] = primary.id
    if not body.api_key and not body.clear_key and updated == raw and body.protocol == current["protocol"]:
        return
    registry.guard_provider(db, pid)
    key = ""
    if not body.clear_key:
        previous = "" if body.api_key else registry.legacy_config(db, pid, include_key=True)["api_key"]
        key = connection_key(body, current, {pid: previous})
    if connection is None:
        connection = AssistantModelSettings(id=registry.CONNECTION_IDS[pid], revision=0)
        db.add(connection)
    connection.configuration = updated
    connection.encrypted_key = cipher(create=True).encrypt(key.encode()).decode() if key else ""
    connection.revision += 1
    db.flush()


@router.put("/provider")
def save_provider(body: Provider, db: DB) -> dict:
    row = editing(db, body.expected_revision)
    edits = {body.id: body}
    if body.peer_revision is not None:
        existing = registry.legacy_providers(db)
        pair = registry.shared_provider(db, existing)
        if (not pair or body.id != pair[0] or body.connection_revision != existing[pair[0]]["connection_revision"]
                or body.peer_revision != existing[pair[1]]["connection_revision"]):
            raise HTTPException(409, "服务商配置已变化，请刷新后再保存")
        edits[pair[1]] = body.model_copy(update={"id": pair[1], "connection_revision": body.peer_revision})
    if any(name == body.name and pid not in edits for pid, name in registry.provider_names(db).items()):
        raise HTTPException(422, "请使用不同的连接名称")
    if body.id in registry.LEGACY:
        linked = {k: v for k, v in row.configuration.get("bindings", {}).items() if v["provider"] in edits}
        if body.connection_revision is not None:
            candidate = {"base_url": body.base_url, "key_configured": not body.clear_key,
                         "models": body.model_dump()["models"]}
            validate(linked, dict.fromkeys(edits, candidate))
        extensions = dict(row.configuration.get("extensions", {}))
        for pid, edit in edits.items():
            update_connection(db, edit)
            extensions[pid] = edit.model_dump(include={"base_url", "protocol", "models", "name"})
        row.configuration = {**row.configuration, "extensions": extensions}
        validate(linked, registry.legacy_providers(db))
        return write(db, row)
    providers = dict(row.configuration.get("providers", {}))
    pid = body.id or uuid4().hex
    keys = registry.secrets_for(row)
    keys[pid] = connection_key(body, providers.get(pid), keys)
    if body.id:
        registry.guard_provider(db, pid)
    providers[pid] = {**body.model_dump(include={"base_url", "protocol", "models", "name"}), "id": pid}
    validate({k: v for k, v in row.configuration.get("bindings", {}).items() if v["provider"] == pid}, providers)
    return write(db, row, keys=keys, providers=providers)


@router.delete("/provider/{pid}")
def remove_provider(pid: str, expected_revision: int, db: DB) -> dict:
    row = editing(db, expected_revision)
    providers = dict(row.configuration.get("providers", {}))
    if pid not in providers:
        raise HTTPException(404, "该连接不存在或有默认功能依赖")
    if any(t["provider"] == pid for t in row.configuration.get("bindings", {}).values()):
        raise HTTPException(409, "该连接仍有功能在用，请先更换对应功能的模型")
    del providers[pid]
    keys = registry.secrets_for(row)
    del keys[pid]
    return write(db, row, keys=keys, providers=providers)


def reported(info: dict[str, Any]) -> Model:
    return Model(id=info["id"], **capabilities(info))


def resolve_key(body: Connection, db: Session) -> str:
    row = db.get(AssistantModelSettings, registry.CATALOG_ID)
    if body.id in registry.LEGACY:
        current = registry.legacy_providers(db)[body.id]
        previous = "" if body.api_key else registry.legacy_config(db, body.id, include_key=True)["api_key"]
        key = connection_key(body, current, {body.id: previous})
    else:
        existing = row.configuration.get("providers", {}).get(body.id) if row else None
        key = connection_key(body, existing, registry.secrets_for(row))
    db.rollback()
    return key


@router.post("/discover")
def discover(body: Connection, db: DB) -> dict:
    key = resolve_key(body, db)
    base = registry.chat_url(body.model_dump())
    try:
        with httpx.stream("GET", base + "/models",
                          headers=model_headers(base, key), follow_redirects=False,
                          timeout=12) as response:
            if response.status_code != 200:
                raise HTTPException(502, f"获取模型失败（HTTP {response.status_code}），请检查地址或手动添加模型")
            raw = bytearray()
            for chunk in response.iter_bytes():
                raw.extend(chunk)
                if len(raw) > 4_000_000:
                    raise HTTPException(502, "模型清单过大，请手动添加模型")
        data = json.loads(raw)
    except (httpx.HTTPError, httpx.InvalidURL, ValueError, RecursionError):
        raise HTTPException(502, "无法获取模型清单，请检查连接或手动添加模型") from None
    models = {}
    entries = data.get("data") if isinstance(data, dict) else None
    for value in entries if isinstance(entries, list) else ():
        if not isinstance(value, dict) or not isinstance(value.get("id"), str) or key in value["id"]:
            continue
        try:
            model = reported(value)
            model.efforts = available_efforts(base, model.model_dump())
        except ValidationError:
            continue
        models[model.id] = model
        if len(models) >= 500:
            break
    if not models:
        raise HTTPException(502, "服务未返回可用的模型清单，请手动添加模型")
    return {"models": list(models.values())}


class ModelTest(Payload):
    provider: str = Field(min_length=1, max_length=100)
    model: ModelID
    expected_revision: int = Field(ge=0)


@router.post("/test")
def probe_model(body: ModelTest, db: DB) -> dict[str, int]:
    """Probe one saved language model. No URL, credential or prompt is accepted from the client."""
    data = read_catalog(db)
    if data["revision"] != body.expected_revision:
        raise HTTPException(409, "模型库已更新，请刷新后再测试")
    provider = next((p for p in data["providers"] if p["id"] == body.provider), None)
    if not provider or not any(m["kind"] == "chat" and m["id"] == body.model for m in provider["models"]):
        raise HTTPException(404, "找不到已保存的大语言模型")
    try:
        connection = Connection(id=body.provider, base_url=provider["base_url"], protocol=provider["protocol"])
    except ValidationError:
        raise HTTPException(422, "请先确认服务商地址与协议") from None
    key = resolve_key(connection, db)
    base = registry.chat_url(provider)
    payload = model_payload(base, {"model": body.model, "max_tokens": 512,
                                   "messages": [{"role": "user", "content": "请只回复 OK"}]})
    started = time.monotonic()
    try:
        with httpx.Client(base_url=base, timeout=20, follow_redirects=False) as client:
            response = client.post(chat_path(base), headers=model_headers(base, key), json=payload)
        if response.status_code != 200:
            reason = {401: "请检查密钥", 403: "请确认模型权限", 404: "请检查模型 ID 和地址",
                      429: "服务商限流或额度不足"}.get(response.status_code, "请检查模型和协议")
            raise HTTPException(502, f"模型测试失败（HTTP {response.status_code}），{reason}")
        result = model_reply(base, response).json()["choices"][0]["message"]["content"]
        if not isinstance(result, str) or not result.strip():
            raise HTTPException(502, "模型未返回文本，请确认模型是否支持对话")
    except httpx.TimeoutException:
        raise HTTPException(504, "模型响应超时，请稍后重试") from None
    except (httpx.HTTPError, httpx.InvalidURL, KeyError, TypeError, ValueError, IndexError, RecursionError):
        raise HTTPException(502, "未收到有效的对话结果，请检查服务商地址与协议") from None
    return {"elapsed_ms": round((time.monotonic() - started) * 1000)}
