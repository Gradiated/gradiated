"""Replica of the PostHog Signals research orchestrator (products/signals/backend/report_generation/research.py).

A task is one multi-turn session: signal 1 (the opening) -> signals 2..N -> actionability -> priority (when
actionable) -> title and summary -> verification plan (when actionable) -> supersede (re-research only).
Each stage prompt depends only on the report, never on the agent's answers, so the replica sends the
archived prompt verbatim. A branch the original never reached (an agent rates a report actionable that the
production agent did not) takes its prompt from a bank of other archived runs.

JSON handling mirrors custom_prompt_multi_turn_runner.py: extract_json_from_text (ported verbatim), one retry
per stage (four for the verification plan, with its own prompt), validation errors appended on follow-ups,
and one nudge for an empty end-turn.
"""
from __future__ import annotations

import json
import re
from collections.abc import Collection
from typing import Any

RESEARCH_JSON_RETRY_PROMPT = (
    "Your last reply did not contain the JSON object the task asks for. Reply now with only that JSON object, "
    "matching the schema above. Do not add prose or code fences."
)
VERIFICATION_RETRY_PROMPT = (
    "Correct only the verification plan from your previous reply using the validation errors below. "
    "Preserve the completed research. Do not do more research or change other report sections. "
    "Reply with only the corrected verification JSON object matching the schema above."
)
VALIDATION_SUFFIX = "\n\nCorrect these validation errors in your previous output:\n"
EMPTY_TURN_NUDGE = "\n\nPlease respond now with the JSON object matching the schema above."
TRUNC_MARK = "…[truncated]"  # the archive capture's cut marker

STAGE_RES = [
    ("finding", re.compile(r"^## Signal (\d+) of (\d+)")),
    ("actionability", re.compile(r"^You have investigated all (\d+) signal\(s\)\. Now assess: \*\*is this report actionable\?\*\*")),
    ("priority", re.compile(r"^Now assess the \*\*priority\*\* of this report based on your research across all (\d+) signal\(s\)")),
    ("presentation", re.compile(r"^Now write the final \*\*report title and summary\*\*")),
    ("verification", re.compile(r"^As the final step, write the \*\*verification plan\*\*")),
    ("supersede", re.compile(r"^Review only these PRs created by automated Self-driving implementation runs:")),
]
OPTIONAL_STAGES = {"verification", "supersede"}  # production catches their failures and keeps the report
ACTIONABILITY = ("immediately_actionable", "requires_human_input", "not_actionable")
PRIORITIES = ("P0", "P1", "P2", "P3", "P4")
N_SIGNALS_RE = re.compile(r"Signal 1/(\d+)")
PREVIOUS_ASSESSMENT_RE = re.compile(r"This report was previously assessed as:\s*```json\s*(\{.*?\})\s*```", re.S)


def detect(text: str) -> tuple[str, dict]:
    """Classify an orchestrator user message: a stage prompt, a JSON retry, a nudged resend, or other."""
    if text.startswith(RESEARCH_JSON_RETRY_PROMPT) or text.startswith(VERIFICATION_RETRY_PROMPT):
        return "retry", {}
    nudged = text.endswith(EMPTY_TURN_NUDGE)
    body = text[: -len(EMPTY_TURN_NUDGE)] if nudged else text
    for stage, rx in STAGE_RES:
        m = rx.match(body)
        if m:
            info = {"nudged": nudged, "body": body}
            if stage == "finding":
                info |= {"index": int(m.group(1)), "total": int(m.group(2))}
            elif stage in ("actionability", "priority"):
                info["total"] = int(m.group(1))
            return stage, info
    return "other", {"nudged": nudged, "body": body}


# ----------------------------------------------------------------------------- JSON extraction (ported verbatim)


class TruncatedAgentOutputError(ValueError):
    def __init__(self, label: str):
        super().__init__(
            f"Output truncated in {label}: end-turn text stops inside a JSON object, "
            "so only a fragment of the reply is present"
        )


def _open_object_depth(text: str) -> int:
    depth = 0
    in_string = False
    escaped = False
    for char in text:
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth = max(depth - 1, 0)
    return depth


def _collect_json_values(text: str) -> tuple[list[Any], bool]:
    values: list[Any] = []
    for pattern in (r"```json\s*(.*?)\s*```", r"```\s*(.*?)\s*```"):
        for match in re.finditer(pattern, text, re.DOTALL):
            try:
                values.append(json.loads(match.group(1).strip()))
            except json.JSONDecodeError:
                continue
    decoder = json.JSONDecoder()
    start = 0
    while (brace_pos := text.find("{", start)) != -1:
        try:
            value, end_pos = decoder.raw_decode(text, brace_pos)
        except json.JSONDecodeError as e:
            if e.pos >= len(text.rstrip()) or e.msg.startswith("Unterminated string"):
                return values, True
            start = brace_pos + 1
            continue
        values.append(value)
        start = end_pos
    try:
        values.append(json.loads(text.strip()))
    except json.JSONDecodeError:
        pass
    return values, False


def extract_json_from_text(text: str | None, label: str, required_keys: Collection[str] | None = None) -> Any:
    if text is None:
        raise ValueError(f"Text to extract JSON from ({label}) is None")
    values, truncated = _collect_json_values(text)
    if required_keys:
        if truncated:
            raise TruncatedAgentOutputError(label)
        for value in reversed(values):
            if isinstance(value, dict) and all(key in value for key in required_keys):
                return value
    elif values:
        return values[0]
    if truncated:
        raise TruncatedAgentOutputError(label)
    if values:
        return values[0]
    stripped = text.strip()
    if not stripped:
        raise ValueError(f"No JSON in {label}: end-turn text was empty or whitespace-only")
    if _open_object_depth(text) > 0:
        raise TruncatedAgentOutputError(label)
    if "```" in text:
        raise ValueError(f"No valid JSON in {label}: text has a code fence but its contents did not parse as JSON")
    raise ValueError(f"No JSON in {label}: end-turn text was prose with no JSON object (starts with {stripped[:60]!r})")


# ----------------------------------------------------------------------------- stage schemas (lenient pydantic mirror)

_TRUE = {"true", "t", "yes", "y", "on", "1"}
_FALSE = {"false", "f", "no", "n", "off", "0"}


def _bool(v) -> bool | None:
    if isinstance(v, bool):
        return v
    if isinstance(v, int) and v in (0, 1):
        return bool(v)
    if isinstance(v, str) and v.strip().lower() in _TRUE | _FALSE:
        return v.strip().lower() in _TRUE
    return None


def _err(kind: str, loc: list, msg: str) -> dict:
    return {"type": kind, "loc": loc, "msg": msg}


def _check(obj: dict, loc: list, spec: dict) -> list[dict]:
    """spec: field -> (type, required); types: str, bool, list, dict, enum tuple, ('str', max_len)."""
    errs = []
    for field, (kind, required) in spec.items():
        if field not in obj or (obj[field] is None and required):
            if required:
                errs.append(_err("missing", loc + [field], "Field required"))
            continue
        v = obj[field]
        if v is None:
            continue
        if kind == "str" and not isinstance(v, str):
            errs.append(_err("string_type", loc + [field], "Input should be a valid string"))
        elif isinstance(kind, tuple) and kind[0] == "str":
            if not isinstance(v, str):
                errs.append(_err("string_type", loc + [field], "Input should be a valid string"))
            elif len(v) > kind[1]:
                errs.append(_err("string_too_long", loc + [field], f"String should have at most {kind[1]} characters"))
        elif kind == "bool" and _bool(v) is None:
            errs.append(_err("bool_parsing" if isinstance(v, str) else "bool_type", loc + [field],
                             "Input should be a valid boolean, unable to interpret input" if isinstance(v, str) else "Input should be a valid boolean"))
        elif kind == "list" and not isinstance(v, list):
            errs.append(_err("list_type", loc + [field], "Input should be a valid list"))
        elif kind == "dict" and not isinstance(v, dict):
            errs.append(_err("dict_type", loc + [field], "Input should be a valid dictionary"))
        elif isinstance(kind, tuple) and kind[0] == "enum" and v not in kind[1]:
            opts = [f"'{o}'" for o in kind[1]]
            errs.append(_err("enum", loc + [field], f"Input should be {', '.join(opts[:-1])} or {opts[-1]}"))
    return errs


FINDING = {"signal_id": ("str", True), "relevant_code_paths": ("list", False), "relevant_commit_hashes": ("dict", False),
           "data_queried": ("str", True), "verified": ("bool", True)}
ASSESSMENT = {"explanation": ("str", True), "actionability": (("enum", ACTIONABILITY), True), "already_addressed": ("bool", True)}
PRIORITY = {"explanation": ("str", True), "priority": (("enum", PRIORITIES), True)}
PRESENTATION = {"title": (("str", 96), True), "summary": ("str", True), "tags": ("list", False), "charts": ("list", False)}
VERIFICATION = {"current_state": ("str", True), "outcome": ("str", True), "checks": ("list", False)}
SUPERSEDE = {"obsolete_pr_urls": ("list", True), "reason": ("str", True)}


def required_keys(stage: str, update: bool) -> set[str]:
    if stage == "finding":
        return {"previous_finding_correct"}
    if update and stage in ("actionability", "priority"):
        return {"previous_assessment_correct"}
    return {k for k, (_, req) in {"actionability": ASSESSMENT, "priority": PRIORITY, "presentation": PRESENTATION,
                                    "verification": VERIFICATION, "supersede": SUPERSEDE}[stage].items() if req}


def _envelope(obj: dict, flag: str, inner: str, spec: dict, model: str) -> list[dict]:
    errs = _check(obj, [], {flag: ("bool", True)})
    if errs:
        return errs
    body = obj.get(inner)
    if not _bool(obj[flag]) and body is None:
        return [_err("value_error", [], f"Value error, {inner} is required when {flag} is false")]
    if body is not None and not isinstance(body, dict):
        return [_err("model_type", [inner], f"Input should be a valid dictionary or instance of {model}")]
    return _check(body, [inner], spec) if body is not None else []


def validate(stage: str, obj: Any, update: bool = False) -> list[dict]:
    """Validation errors for a stage answer (empty = valid)."""
    if not isinstance(obj, dict):
        return [_err("model_type", [], "Input should be a valid dictionary or instance of the answer model")]
    if stage == "finding":
        return _envelope(obj, "previous_finding_correct", "finding", FINDING, "SignalFinding")
    if update and stage in ("actionability", "priority"):
        spec, model = (ASSESSMENT, "ActionabilityAssessment") if stage == "actionability" else (PRIORITY, "PriorityAssessment")
        return _envelope(obj, "previous_assessment_correct", "assessment", spec, model)
    errs = _check(obj, [], {"actionability": ASSESSMENT, "priority": PRIORITY, "presentation": PRESENTATION,
                            "verification": VERIFICATION, "supersede": SUPERSEDE}[stage])
    if stage == "verification" and isinstance(obj.get("checks"), list):
        for i, check in enumerate(obj["checks"]):  # CheckSpec.probe_hints: max_length=5
            hints = None
            if isinstance(check, dict):
                hints = check.get("probe_hints", (check.get("config") or {}).get("probe_hints") if isinstance(check.get("config"), dict) else None)
            if isinstance(hints, list) and len(hints) > 5:
                errs.append(_err("too_long", ["checks", i, "probe_hints"], f"List should have at most 5 items after validation, not {len(hints)}"))
    return errs


def parse_answer(stage: str, text: str | None, update: bool = False) -> tuple[Any, str | None, list[dict]]:
    """-> (parsed, error_kind, errors). error_kind: None (valid), 'value' (no usable JSON) or 'validation'."""
    try:
        obj = extract_json_from_text(text, stage, required_keys(stage, update))
    except ValueError as e:
        return None, "value", [{"msg": str(e)}]
    errs = validate(stage, obj, update)
    return obj, ("validation" if errs else None), errs


# ----------------------------------------------------------------------------- prompt bank


class PromptBank:
    """Stage prompts from other archived runs, for branches the task's own run never reached."""

    def __init__(self, items: list[dict]):
        self.items = items  # {stage, team, day, n_signals, rerun, text}

    def get(self, stage: str, n_signals: int, team: str, day: str) -> dict | None:
        pool = [i for i in self.items if i["stage"] == stage and not i.get("rerun")]
        if not pool:
            return None
        pool.sort(key=lambda i: (i["team"] != team, i["n_signals"] != n_signals, abs(_day(i["day"]) - _day(day)), i["source"]))
        best = dict(pool[0])
        if best["n_signals"] != n_signals:  # stage prompts name the signal count once
            best["text"] = re.sub(r"all \d+ signal\(s\)", f"all {n_signals} signal(s)", best["text"], count=1)
        return best

    def splice(self, stage: str, truncated: str, n_signals: int, team: str, day: str) -> dict | None:
        """Repair a prompt the archive cut short: its own head, then the rest of the closest bank prompt from
        the point where the head ends (prompts of one team differ almost only in a tags line)."""
        got = self.get(stage, n_signals, team, day)
        if not got:
            return None
        head = truncated.split(TRUNC_MARK)[0]
        for width in (240, 120, 60):
            anchor = head[-width:]
            pos = got["text"].find(anchor)
            if len(anchor) == width and pos >= 0:
                return {"text": head + got["text"][pos + width:], "source": f"spliced:{got['source']}", "head_chars": len(head)}
        return None

    @staticmethod
    def prune(items: list[dict], per_key: int = 4) -> list[dict]:
        """At most per_key prompts per (stage, team, n_signals), spread over distinct days."""
        groups: dict[tuple, list[dict]] = {}
        for it in sorted(items, key=lambda i: (i["day"], i["source"])):
            groups.setdefault((it["stage"], it["team"], it["n_signals"]), []).append(it)
        out = []
        for g in groups.values():
            days, picked = [], []
            for it in g:
                if it["day"] not in days:
                    days.append(it["day"])
                    picked.append(it)
            step = max(1, len(picked) // per_key)
            out += picked[::step][:per_key]
        return out


def _day(day: str) -> int:
    y, m, d = (int(x) for x in day.split("-"))
    return y * 372 + m * 31 + d


# ----------------------------------------------------------------------------- the stage machine


class Orchestrator:
    """Feed it the agent's end-turn text; it answers with the next user message, done, or a failure."""

    def __init__(self, plan: dict, bank: PromptBank | None = None):
        self.plan, self.bank = plan, bank
        self.n = plan["n_signals"]
        self.stage, self.index = "finding", 1
        self.retries, self.nudged = 0, False
        self.last_sent = plan.get("opening_text", "")
        self.answers: dict[str, Any] = {}
        self.actionability: str | None = None
        self.already_addressed = False
        self.events: list[dict] = []  # decisions, for the log and the parity test
        self.done = False
        self.failure: str | None = None

    @property
    def key(self) -> str:
        return f"finding_{self.index}" if self.stage == "finding" else self.stage

    def _update(self, stage: str) -> bool:
        return bool(self.plan.get("update", {}).get(stage))

    def _send(self, text: str, kind: str) -> dict:
        self.last_sent = text
        ev = {"action": "send", "text": text, "kind": kind, "stage": self.key}
        self.events.append({k: v for k, v in ev.items() if k != "text"})
        return ev

    def _prompt(self, stage: str, index: int = 0) -> dict | None:
        if stage == "finding":
            text = self.plan["signals"].get(str(index))
            return {"text": text, "source": "original"} if text else None
        text = self.plan.get(stage)
        if text:
            return {"text": text, "source": "original"}
        if self.bank and stage in ("priority", "verification"):
            got = self.bank.get(stage, self.n, self.plan.get("team", ""), self.plan.get("day", "2026-11-15"))
            if got:
                return {"text": got["text"], "source": f"bank:{got['source']}"}
        return None

    def _next(self) -> tuple[str, int] | None:
        actionable = self.actionability not in (None, "not_actionable")
        order = {"finding": None, "actionability": "priority" if actionable else "presentation", "priority": "presentation",
                 "presentation": "verification" if actionable else "supersede", "verification": "supersede", "supersede": None}
        if self.stage == "finding":
            return ("finding", self.index + 1) if self.index < self.n else ("actionability", 0)
        nxt = order[self.stage]
        if nxt == "verification" and not actionable:
            nxt = "supersede"
        if nxt == "supersede":
            ok = self.plan.get("supersede") and self.actionability == "immediately_actionable" and not self.already_addressed
            return ("supersede", 0) if ok else None
        return (nxt, 0) if nxt else None

    def _advance(self) -> dict:
        while True:
            nxt = self._next()
            if nxt is None:
                self.done = True
                self.events.append({"action": "done", "stage": self.key})
                return {"action": "done"}
            self.stage, self.index = nxt
            self.retries, self.nudged = 0, False
            p = self._prompt(*nxt)
            if p:
                ev = self._send(p["text"], "stage")
                self.events[-1]["source"] = p["source"]
                ev["source"] = p["source"]
                return ev
            if self.stage in OPTIONAL_STAGES or self.stage == "priority":
                self.events.append({"action": "skip", "stage": self.key, "reason": "no_prompt"})
                continue
            return self._fail("missing_prompt")

    def _fail(self, reason: str) -> dict:
        self.failure = reason
        self.events.append({"action": "fail", "stage": self.key, "reason": reason})
        return {"action": "fail", "reason": reason}

    def _record(self, obj: dict) -> None:
        self.answers[self.key] = obj
        if self.stage == "actionability":
            body = obj.get("assessment") if self._update("actionability") else obj
            if isinstance(body, dict) and body.get("actionability") in ACTIONABILITY:
                self.actionability = body["actionability"]
                self.already_addressed = bool(_bool(body.get("already_addressed")))
            else:  # "previous assessment still correct": production keeps the earlier verdict
                self.actionability = self.plan.get("previous_actionability") or "requires_human_input"
                self.already_addressed = bool(self.plan.get("previous_already_addressed"))

    def on_turn_end(self, text: str | None) -> dict:
        if self.done or self.failure:
            raise RuntimeError("orchestrator already finished")
        if text is None or not text.strip():
            if not self.nudged:
                self.nudged = True
                return self._send(self.last_sent + EMPTY_TURN_NUDGE, "nudge")
            if self.stage in OPTIONAL_STAGES:
                self.events.append({"action": "skip", "stage": self.key, "reason": "empty_turn"})
                return self._advance()
            return self._fail("empty_turn")
        obj, kind, errs = parse_answer(self.stage, text, self._update(self.stage))
        if kind is None:
            self._record(obj)
            return self._advance()
        limit = 4 if self.stage == "verification" else 1
        if self.retries < limit:
            self.retries += 1
            self.nudged = False
            base = VERIFICATION_RETRY_PROMPT if self.stage == "verification" else RESEARCH_JSON_RETRY_PROMPT
            initial = self.stage == "finding" and self.index == 1  # the first turn's retry carries no error list
            msg = base + (VALIDATION_SUFFIX + json.dumps(errs) if kind == "validation" and not initial else "")
            return self._send(msg, "retry")
        if self.stage in OPTIONAL_STAGES:
            self.events.append({"action": "skip", "stage": self.key, "reason": "invalid_json_exhausted"})
            return self._advance()
        return self._fail("invalid_json_exhausted")


# ----------------------------------------------------------------------------- reading an archived run


def _blocks(content) -> list[dict]:
    return [{"type": "text", "text": content}] if isinstance(content, str) else (content or [])


def user_text(msg: dict) -> str | None:
    """Text of an orchestrator user message (no tool results; harness 'Tool loaded.' ignored)."""
    if msg["role"] != "user":
        return None
    blocks = _blocks(msg["content"])
    if any(b.get("type") == "tool_result" for b in blocks):
        return None
    texts = [b["text"] for b in blocks if b.get("type") == "text" and b.get("text") != "Tool loaded."]
    return "\n\n".join(texts) if texts else None


def assistant_text(msg: dict) -> str:
    return "\n\n".join(b["text"] for b in _blocks(msg["content"]) if b.get("type") == "text" and b.get("text"))


def original_turns(messages: list[dict], final_text: str | None, outputs_by_len: dict[int, str] | None = None) -> list[dict]:
    """Orchestrator turns of an archived run: [{user, stage, info, answer, tool_calls}] in order.
    messages[first user] is the opening; the answer of a turn is the last assistant text before the next
    orchestrator message (the final generation's output for the last turn). The archive's input copy cuts
    long assistant text ("…[truncated]"), so outputs_by_len (generation input length -> its full output
    text) supplies the full answer when given."""
    turns: list[dict] = []
    cur = None
    seen_opening = False
    outputs_by_len = outputs_by_len or {}
    for j, m in enumerate(messages):
        if m["role"] == "system":
            continue
        if m["role"] == "user":
            text = user_text(m)
            if text is None:
                continue
            if not seen_opening:
                seen_opening = True
                cur = {"user": _blocks(m["content"])[-1].get("text", ""), "stage": "finding", "info": {"index": 1, "opening": True}, "answer": None, "tool_calls": 0}
            else:
                stage, info = detect(text)
                cur = {"user": text, "stage": stage, "info": info, "answer": None, "tool_calls": 0}
            turns.append(cur)
        elif m["role"] == "assistant" and cur is not None:
            cur["tool_calls"] += sum(b.get("type") == "tool_use" for b in _blocks(m["content"]))
            full = outputs_by_len.get(j)
            cur["answer"] = full if full is not None and full[:60] == assistant_text(m)[:60] else assistant_text(m)
    if turns:
        turns[-1]["answer"] = final_text if final_text is not None else turns[-1]["answer"]
    return turns


def plan_from_turns(turns: list[dict], opening_text: str) -> dict:
    """The orchestrator's inputs, taken from the stage prompts the original run received."""
    plan: dict[str, Any] = {"signals": {}, "update": {}, "opening_text": opening_text}
    for t in turns[1:]:
        stage, info = t["stage"], t["info"]
        if stage in ("retry", "other"):
            continue
        body = info.get("body", t["user"])
        if stage == "finding":
            plan["signals"].setdefault(str(info["index"]), body)
        else:
            plan.setdefault(stage, body)
            if stage in ("actionability", "priority") and "previous_assessment_correct" in body:
                plan["update"][stage] = True
            if stage == "actionability":
                m = PREVIOUS_ASSESSMENT_RE.search(body)
                if m:
                    try:
                        prev = json.loads(m.group(1))
                        plan["previous_actionability"] = prev.get("actionability")
                        plan["previous_already_addressed"] = bool(_bool(prev.get("already_addressed")))
                    except json.JSONDecodeError:
                        pass
    m = N_SIGNALS_RE.search(opening_text)
    totals = [t["info"].get("total") for t in turns if t["info"].get("total")]
    plan["n_signals"] = totals[0] if totals else (int(m.group(1)) if m else 1)
    return plan
