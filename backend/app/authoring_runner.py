"""Synchronous remote execution shared by Lectio coding tasks and case verification."""

from __future__ import annotations

import time
from typing import Any

import httpx

MAX_STDOUT_CHARS = 16_384
MAX_STDERR_CHARS = 8_192
DEFAULT_TIMEOUT_SECONDS = 2.5


def classify_nonzero_stderr(stderr: str) -> str:
    lines = [line.strip() for line in stderr.replace("\r\n", "\n").split("\n") if line.strip()]
    last = lines[-1] if lines else ""
    if last.startswith(("SyntaxError:", "IndentationError:", "TabError:")):
        return "compile_error"
    if last.startswith("MemoryError"):
        return "memory_limit"
    return "runtime_error"


class GoJudgeCodingRunner:
    """Synchronous remote go-judge runner (`/run`) matching production grading isolation."""

    def __init__(self, base_url: str, auth_token: str = "", *, output_limit: int = MAX_STDOUT_CHARS) -> None:
        self.base_url = base_url.rstrip("/")
        self.auth_token = auth_token
        self.output_limit = output_limit

    def run(
        self,
        code: str,
        stdin_text: str,
        *,
        timeout_s: float = DEFAULT_TIMEOUT_SECONDS,
    ) -> tuple[str, str, str, int]:
        payload = {
            "cmd": [
                {
                    "args": ["/usr/local/bin/python3", "-I", "-B", "/w/main.py"],
                    "env": ["PATH=/usr/local/bin:/usr/bin", "LANG=C.UTF-8"],
                    "files": [
                        {"content": stdin_text},
                        {"name": "stdout", "max": self.output_limit},
                        {"name": "stderr", "max": MAX_STDERR_CHARS},
                    ],
                    "cpuLimit": int(min(timeout_s, 2.0) * 1_000_000_000),
                    "clockLimit": int(max(timeout_s, 5.0) * 1_000_000_000),
                    "memoryLimit": 128 * 1024 * 1024,
                    "procLimit": 16,
                    "copyIn": {"main.py": {"content": code}},
                }
            ]
        }
        headers = {"Authorization": f"Bearer {self.auth_token}"} if self.auth_token else {}
        start = time.monotonic()
        try:
            with httpx.Client(base_url=self.base_url, headers=headers, timeout=15, trust_env=False) as client:
                resp = client.post("/run", json=payload)
                resp.raise_for_status()
                items = resp.json()
        except Exception as exc:
            elapsed = round((time.monotonic() - start) * 1000)
            return "infrastructure_error", "", f"go-judge 调用失败：{exc}", elapsed

        elapsed = round((time.monotonic() - start) * 1000)
        if not isinstance(items, list) or len(items) != 1 or not isinstance(items[0], dict):
            return "infrastructure_error", "", "go-judge 响应格式异常", elapsed
        item = items[0]
        remote = str(item.get("status") or "")
        raw_files = item.get("files")
        files: dict[str, Any] = raw_files if isinstance(raw_files, dict) else {}
        stdout = str(files.get("stdout", ""))[:self.output_limit]
        stderr = str(files.get("stderr", ""))[:MAX_STDERR_CHARS]
        if remote == "Accepted" and item.get("exitStatus") == 0:
            return "ok", stdout, stderr, elapsed
        status_map = {
            "Time Limit Exceeded": "time_limit",
            "Memory Limit Exceeded": "memory_limit",
            "Output Limit Exceeded": "runtime_error",
            "Nonzero Exit Status": classify_nonzero_stderr(stderr),
            "Signalled": "runtime_error",
            "Dangerous Syscall": "runtime_error",
        }
        return status_map.get(remote, "infrastructure_error"), stdout, stderr, elapsed
