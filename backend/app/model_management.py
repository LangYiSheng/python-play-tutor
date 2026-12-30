"""Administrator-only model registration, discovery and per-feature assignments."""
import json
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
from .db import get_db
from .integration_models import AssistantModelSettings
from .models import User

router = APIRouter(prefix="/admin/model-catalog", tags=["model-catalog"], dependencies=[Depends(require_admin)])
DB = Annotated[Session, Depends(get_db)]
EFFORTS = ("none", "minimal", "low", "medium", "high", "max", "xhigh")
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
    protocol: Literal["openai", "deepseek", "dashscope"] = "openai"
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
        return self


class Provider(Connection):
    expected_revision: int = Field(ge=0)
    name: str = Field(min_length=1, max_length=64)
    models: list[Model] = Field(min_length=1, max_length=500)

    @model_validator(mode="after")
    def check_models(self) -> Self:
        if len({m.id for m in self.models}) != len(self.models):
            raise ValueError("同一连接的模型名称不能重复")
        for model in self.models:
            if model.kind == "asr" and (self.protocol != "dashscope" or model.id not in registry.ASR_MODELS):
                raise ValueError("语音识别需使用北京地域的千问语音识别模型")
        return self


class Target(Payload):
    provider: str = Field(min_length=1, max_length=100)
    model: ModelID
    effort: str = Field(default="", max_length=20)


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
        if target.get("effort") and (kind != "chat" or target["effort"] not in (model.get("efforts") or ())):
            raise HTTPException(422, "该模型未确认支持所选思考等级，请调整功能用模")


@router.get("")
def read_catalog(db: DB) -> dict:
    row = db.get(AssistantModelSettings, registry.CATALOG_ID)
    data = row.configuration if row else {}
    legacy = registry.legacy_providers(db)
    private = dict(data.get("providers", {}))
    providers = [*legacy.values(), *({**p, "key_configured": True} for p in private.values())]
    defaults = {}
    for task in registry.TASKS:
        pid = registry.fallback(task)
        raw = registry.legacy_config(db, pid, include_key=False)
        effort = raw.get("task_efforts", {}).get(task, raw.get("effort", raw.get("reasoning_effort", "")))
        model = raw.get("vision_model") if task == "vision" else raw["model"]
        if task == "asr":
            model = registry.ASR_MODEL if any(m["kind"] == "asr" for m in legacy[pid]["models"]) else ""
        defaults[task] = {"provider": pid, "model": model, "effort": effort,
                          "ready": bool(model and legacy[pid]["base_url"] and legacy[pid]["key_configured"])}
    return {"revision": row.revision if row else 0, "providers": providers, "bindings": data.get("bindings", {}),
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
    if keys is not None:
        row.encrypted_key = cipher(create=True).encrypt(json.dumps(keys).encode()).decode() if keys else ""
    row.configuration = {**row.configuration, **update}
    row.revision += 1
    db.commit()
    return read_catalog(db)


@router.put("/bindings")
def assign(body: Assignments, db: DB) -> dict:
    row = editing(db, body.expected_revision)
    bindings = body.model_dump()["bindings"]
    validate(bindings, {**registry.legacy_providers(db), **row.configuration.get("providers", {})})
    changed = {task for task in registry.TASKS - registry.GROUPS.keys()
               if registry.binding_for(row.configuration, task) != registry.binding_for({"bindings": bindings}, task)}
    registry.guard_running(db, changed)
    return write(db, row, bindings=bindings)


def connection_key(request: Connection, existing: dict | None, keys: dict[str, str]) -> str:
    if request.id and not existing:
        raise HTTPException(404, "找不到该连接")
    if request.api_key:
        return request.api_key
    if existing and existing["base_url"] == request.base_url and existing["protocol"] == request.protocol:
        return keys[request.id]
    raise HTTPException(422, "新连接或修改地址、协议后请重新输入密钥")


@router.put("/provider")
def save_provider(body: Provider, db: DB) -> dict:
    row = editing(db, body.expected_revision)
    if body.id in registry.LEGACY:
        current = registry.legacy_providers(db)[body.id]
        if (body.base_url, body.protocol) != (current["base_url"], current["protocol"]) or body.api_key:
            raise HTTPException(409, "请在基础连接中单独修改地址、协议或密钥")
        extensions = dict(row.configuration.get("extensions", {}))
        extensions[body.id] = body.model_dump(include={"base_url", "protocol", "models"})
        row.configuration = {**row.configuration, "extensions": extensions}
        validate({k: v for k, v in row.configuration.get("bindings", {}).items() if v["provider"] == body.id},
                 registry.legacy_providers(db))
        return write(db, row)
    providers = dict(row.configuration.get("providers", {}))
    if any(p["name"] == body.name and p["id"] != body.id for p in providers.values()):
        raise HTTPException(422, "请使用不同的连接名称")
    pid = body.id or uuid4().hex
    keys = registry.secrets_for(row)
    keys[pid] = connection_key(body, providers.get(pid), keys)
    if body.id:
        registry.guard_provider(db, pid)
    providers[pid] = {**body.model_dump(exclude={"expected_revision", "api_key"}), "id": pid}
    validate({k: v for k, v in row.configuration.get("bindings", {}).items() if v["provider"] == pid}, providers)
    return write(db, row, keys=keys, providers=providers)


@router.delete("/provider/{pid}")
def remove_provider(pid: str, expected_revision: int, db: DB) -> dict:
    row = editing(db, expected_revision)
    providers = dict(row.configuration.get("providers", {}))
    if pid not in providers:
        raise HTTPException(404, "该连接不存在或属于基础连接")
    if any(t["provider"] == pid for t in row.configuration.get("bindings", {}).values()):
        raise HTTPException(409, "该连接仍有功能在用，请先更换对应功能的模型")
    del providers[pid]
    keys = registry.secrets_for(row)
    del keys[pid]
    return write(db, row, keys=keys, providers=providers)


def reported(info: dict) -> Model:
    # Compatible /models endpoints often report names only. Do not invent capabilities.
    capabilities = info.get("capabilities")
    details = capabilities if isinstance(capabilities, dict) else {}
    architecture = info.get("architecture")
    modalities = info.get("input_modalities") or (
        architecture.get("input_modalities") if isinstance(architecture, dict) else None)
    image = "image" in modalities if isinstance(modalities, list) else details.get("vision", info.get("vision"))
    context = info.get("context_length", info.get("context_window", details.get("context_window")))
    efforts = info.get("reasoning_efforts", details.get("reasoning_efforts"))
    return Model(id=info["id"], vision=image if type(image) is bool else None,
                 context=context if type(context) is int and 1 <= context <= 100_000_000 else None,
                 efforts=[e for e in EFFORTS if e in efforts] if isinstance(efforts, list) else None)


@router.post("/discover")
def discover(body: Connection, db: DB) -> dict:
    row = db.get(AssistantModelSettings, registry.CATALOG_ID)
    if body.id in registry.LEGACY:
        current = registry.legacy_providers(db)[body.id]
        if (body.base_url, body.protocol) != (current["base_url"], current["protocol"]) or body.api_key:
            raise HTTPException(409, "连接已变化，请刷新后重试")
        key = registry.legacy_config(db, body.id, include_key=True)["api_key"]
        if not key:
            raise HTTPException(422, "请先配置基础连接")
    else:
        existing = row.configuration.get("providers", {}).get(body.id) if row else None
        key = connection_key(body, existing, registry.secrets_for(row))
    db.rollback()
    try:
        with httpx.stream("GET", registry.chat_url(body.model_dump()) + "/models",
                          headers={"Authorization": f"Bearer {key}"}, follow_redirects=False,
                          timeout=12) as response:
            if response.status_code != 200:
                raise HTTPException(502, f"获取模型失败（HTTP {response.status_code}），请检查地址或手动登记模型")
            raw = bytearray()
            for chunk in response.iter_bytes():
                raw.extend(chunk)
                if len(raw) > 4_000_000:
                    raise HTTPException(502, "模型清单过大，请手动登记")
        data = json.loads(raw)
    except (httpx.HTTPError, httpx.InvalidURL, ValueError, RecursionError):
        raise HTTPException(502, "无法获取模型清单，请检查连接或手动登记模型") from None
    models = {}
    entries = data.get("data") if isinstance(data, dict) else None
    for value in entries if isinstance(entries, list) else ():
        if not isinstance(value, dict) or not isinstance(value.get("id"), str) or key in value["id"]:
            continue
        try:
            model = reported(value)
        except ValidationError:
            continue
        models[model.id] = model
        if len(models) >= 500:
            break
    if not models:
        raise HTTPException(502, "服务未返回可用的模型清单，请手动登记")
    return {"models": list(models.values())}
