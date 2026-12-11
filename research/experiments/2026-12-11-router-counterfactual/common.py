"""Shared pieces of the counterfactual router pipeline: paths, config, hashing, JSONL, prices, budget, gateway."""
from __future__ import annotations

import hashlib
import json
import os
import socket
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse

import yaml

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
SIM_DIR = HERE.parent / "2026-12-09-posthog-env-simulator"
if str(SIM_DIR) not in sys.path:  # build_dataset (training formatter) is reused verbatim
    sys.path.insert(0, str(SIM_DIR))

COMPONENTS = ("agents", "simulator", "judge")


def load_config(path: str | os.PathLike | None = None) -> dict:
    p = Path(path) if path else HERE / "config.yaml"
    raw = p.read_text()
    cfg = yaml.safe_load(raw)
    cfg["_hash"] = hashlib.sha256(raw.encode()).hexdigest()[:12]
    cfg["_path"] = str(p)
    return cfg


def rpath(value: str | os.PathLike) -> Path:
    """Config path: absolute, or relative to the repository root."""
    p = Path(value)
    return p if p.is_absolute() else ROOT / p


def run_dir(cfg: dict, run_id: str) -> Path:
    d = rpath(cfg["runtime"]) / run_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def h(seed: str, *parts) -> int:
    return int(hashlib.sha256("|".join([seed, *map(str, parts)]).encode()).hexdigest()[:16], 16)


def sha(text: str | bytes, n: int = 16) -> str:
    return hashlib.sha256(text if isinstance(text, bytes) else text.encode()).hexdigest()[:n]


def canon(obj) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def read_jsonl(path: str | os.PathLike) -> list[dict]:
    p = Path(path)
    if not p.exists():
        return []
    out = []
    with open(p) as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except json.JSONDecodeError:  # a line cut by a kill: the rest of the log is still valid
                    break
    return out


def write_jsonl(path: str | os.PathLike, rows) -> None:
    p = Path(path)
    tmp = p.with_suffix(p.suffix + ".tmp")
    with open(tmp, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    tmp.replace(p)


def append_jsonl(path: str | os.PathLike, row: dict) -> None:
    with open(path, "a") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")
        f.flush()
        os.fsync(f.fileno())


def write_json(path: str | os.PathLike, obj) -> None:
    p = Path(path)
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, indent=2, ensure_ascii=False))
    tmp.replace(p)


def load_env(keys=("INTERNAL_AI_GATEWAY_API_KEY", "INTERNAL_AI_GATEWAY_BASE_URL", "AI_GATEWAY_GRADIATED_API_KEY", "GRADIATED_API_KEY")) -> None:
    """Fill missing keys from the ignored repo .env without printing anything."""
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        if "=" not in line or line.lstrip().startswith("#"):
            continue
        k, v = line.split("=", 1)
        k = k.strip().removeprefix("export ").strip()
        if k in keys and not os.environ.get(k):
            os.environ[k] = v.strip().strip('"').strip("'")


def gateway_base(cfg: dict) -> str:
    """Internal AI Gateway URL; falls back to the tailnet IP when MagicDNS does not resolve here."""
    url = os.environ.get("INTERNAL_AI_GATEWAY_BASE_URL") or cfg["gateway"]["base_url"]
    try:
        socket.getaddrinfo(urlparse(url).hostname, None)
        return url.rstrip("/")
    except socket.gaierror:
        return cfg["gateway"]["fallback_url"].rstrip("/")


# ----------------------------------------------------------------------------- prices


def cost_anthropic(prices: dict, model: str, usage: dict) -> float:
    """List-price cost; cache writes priced by TTL when the usage splits them (5 min 1.25x, 1 h 2x input)."""
    p = prices[model]
    split = usage.get("cache_creation") or {}
    w5, w1 = split.get("ephemeral_5m_input_tokens"), split.get("ephemeral_1h_input_tokens")
    writes = ((w5 or 0) * p["cache_write"] + (w1 or 0) * p["cache_write_1h"]) if (w5 is not None or w1 is not None) \
        else (usage.get("cache_creation_input_tokens") or 0) * p["cache_write"]
    return (
        (usage.get("input_tokens") or 0) * p["input"]
        + writes
        + (usage.get("cache_read_input_tokens") or 0) * p["cache_read"]
        + (usage.get("output_tokens") or 0) * p["output"]
    ) / 1e6


def cost_openai(prices: dict, model: str, usage: dict) -> float:
    p = prices[model]
    return ((usage.get("prompt_tokens") or 0) * p["input"] + (usage.get("completion_tokens") or 0) * p["output"]) / 1e6


# ----------------------------------------------------------------------------- budget


class BudgetExceeded(RuntimeError):
    pass


class Ledger:
    """Spend per component for one run, persisted after every change (one process writes at a time)."""

    def __init__(self, path: str | os.PathLike, budget: dict):
        self.path = Path(path)
        self.caps = {c: float(budget[f"{c}_usd"]) for c in COMPONENTS}
        self.total_cap = float(budget["total_usd"])
        self.lock = threading.Lock()
        self.spent = {c: 0.0 for c in COMPONENTS}
        if self.path.exists():
            self.spent.update(json.loads(self.path.read_text()).get("spent", {}))

    def add(self, component: str, usd: float) -> None:
        with self.lock:
            self.spent[component] = self.spent.get(component, 0.0) + float(usd)
            write_json(self.path, {"spent": self.spent, "caps": self.caps, "total_cap": self.total_cap})

    def remaining(self, component: str) -> float:
        with self.lock:
            return min(self.caps[component] - self.spent.get(component, 0.0), self.total_cap - sum(self.spent.values()))

    def require(self, component: str, need: float = 0.0) -> None:
        left = self.remaining(component)
        if left <= need:
            raise BudgetExceeded(f"{component}: needs ${need:.2f}, ${left:.2f} left of its cap")
