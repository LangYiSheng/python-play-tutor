"""Python-only remote sandbox; grading and durable queue stay in our backend."""
from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import os
import time
from typing import Any

import httpx

from .coding_questions import diagnose_coding_feedback
from .judge import JudgeNotDispatched, JudgeResult, JudgeSubmissionUnknown, JudgeUnavailable

JUDGE_HTTP_LIMITS = httpx.Limits(max_connections=8, max_keepalive_connections=4)


def create_judge_http_client(*, transport: httpx.AsyncBaseTransport | None = None) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        timeout=15,
        limits=JUDGE_HTTP_LIMITS,
        transport=transport,
        trust_env=False,
    )


class GoJudgeAdapter:
    def __init__(
        self,
        base_url: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self.base_url = (base_url if base_url is not None else os.getenv("REBORN_GO_JUDGE_URL", "")).rstrip("/")
        self.transport = transport
        self.client = client
        self.diagnostics: list[dict[str, Any]] = []

    @asynccontextmanager
    async def _borrow_client(self) -> AsyncIterator[httpx.AsyncClient]:
        if self.client is not None and self.transport is None:
            yield self.client
            return
        async with create_judge_http_client(transport=self.transport) as owned_client:
            yield owned_client

    async def execute(self, code: str, cases: list[dict[str, Any]], public_count: int = 0) -> JudgeResult:
        self.diagnostics = []
        if not self.base_url:
            raise JudgeUnavailable("go-judge 未配置，正式判题不可用；仍可在浏览器运行公开样例")
        if not 1 <= len(cases) <= 20 or not 0 <= public_count <= len(cases):
            raise JudgeUnavailable("测试用例配置无效")
        states: list[str] = []
        samples: list[dict[str, Any]] = []
        start = time.monotonic()
        headers = {"Authorization": "Bearer " + os.getenv("REBORN_GO_JUDGE_AUTH_TOKEN", "")}
        run_url = f"{self.base_url}/run"
        async with self._borrow_client() as client:
            for index, case in enumerate(cases):
                payload = {"cmd": [{
                    "args": ["/usr/local/bin/python3", "-I", "-B", "/w/main.py"],
                    "env": ["PATH=/usr/local/bin:/usr/bin", "LANG=C.UTF-8"],
                    "files": [{"content": str(case.get("input", ""))},
                              {"name": "stdout", "max": 16384}, {"name": "stderr", "max": 8192}],
                    "cpuLimit": 2_000_000_000, "clockLimit": 5_000_000_000,
                    "memoryLimit": 128 * 1024 * 1024, "procLimit": 16,
                    "copyIn": {"main.py": {"content": code}},
                }]}
                try:
                    response = await client.post(run_url, json=payload, headers=headers)
                    response.raise_for_status()
                    items = response.json()
                    if not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict):
                        raise ValueError("Invalid execution response")
                    item = items[0]
                    remote = item["status"]
                    files = item.get("files", {})
                    stdout, stderr = files.get("stdout", ""), files.get("stderr", "")
                    if not isinstance(stdout, str) or not isinstance(stderr, str) or not isinstance(remote, str):
                        raise ValueError("Invalid execution fields")
                except httpx.ConnectError as exc:
                    if states:
                        raise JudgeSubmissionUnknown("判题连接中断，已有部分用例执行；需管理员对账，不自动重送") from exc
                    raise JudgeNotDispatched("go-judge 连接失败，提交保留在队列中") from exc
                except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError) as exc:
                    raise JudgeSubmissionUnknown("go-judge 执行结果不确定；需管理员对账，不自动重送") from exc
                if remote == "Accepted" and item.get("exitStatus") == 0:
                    expected = str(case.get("expected_output", case.get("output", "")))
                    state = "accepted" if stdout.replace("\r\n", "\n").rstrip() == expected.replace("\r\n", "\n").rstrip() else "wrong_answer"
                else:
                    state = {
                        "Time Limit Exceeded": "time_limit", "Memory Limit Exceeded": "memory_limit",
                        "Output Limit Exceeded": "runtime_error", "Nonzero Exit Status": "runtime_error",
                        "Signalled": "runtime_error", "Dangerous Syscall": "runtime_error",
                    }.get(remote, "infrastructure_error")
                    if remote == "Nonzero Exit Status":
                        last_line = stderr.rstrip().split("\n")[-1]
                        if last_line.startswith("MemoryError"):
                            state = "memory_limit"
                        elif last_line.startswith(("SyntaxError:", "IndentationError:", "TabError:")):
                            state = "compile_error"
                states.append(state)
                self.diagnostics.append({
                    "index": index, "status": state, "stdout": stdout[:16384], "stderr": stderr[:8192],
                    "output_truncated": len(stdout) > 16384 or len(stderr) > 8192,
                    "time_ns": item.get("time") if isinstance(item.get("time"), int) else None,
                    "memory_bytes": item.get("memory") if isinstance(item.get("memory"), int) else None,
                })
                # No hidden output, diagnostic text, index or timing is exposed.
                if index < public_count:
                    samples.append({"status": state, "stdout": stdout[:4000], "stderr": stderr[:2000], "compile_output": ""})
                if state == "infrastructure_error":
                    return JudgeResult(state, {"status": state, "detail": "隔离执行服务异常，请联系管理员", "samples": samples})
        state = next((s for s in states if s != "accepted"), "accepted")
        feedback = {
            "status": state,
            "samples": samples,
            "passed_count": states.count("accepted"),
            "total_count": len(states),
            "elapsed_ms": round((time.monotonic() - start) * 1000),
        }
        if state != "accepted":
            requires_stdin = any(str(case.get("input", "")).strip() for case in cases[:public_count])
            detail = diagnose_coding_feedback(code, state, samples, requires_stdin=requires_stdin)
            if detail:
                feedback["detail"] = detail
        return JudgeResult(state, feedback)
