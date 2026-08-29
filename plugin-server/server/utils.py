import json
import os
import time
from typing import Any, Dict, Optional


TAG_TAXONOMY = [
    "容貌焦虑",
    "身材焦虑",
    "年龄焦虑",
    "身高焦虑",
    "营销推广",
    "种草推荐",
    "情绪宣泄",
    "生活记录",
    "负面情绪",
    "正向激励",
    "无焦虑信息",
]

LEGACY_TAG_DISPLAY_LABELS = {
    "待入库",
    "入库中",
    "已入库",
    "分析中",
    "同步失败",
}


def now_ms() -> int:
    return int(time.time() * 1000)


def env_int(name: str, default: int) -> int:
    value = os.getenv(name)
    if value is None:
        return default
    try:
        return int(value)
    except ValueError:
        return default


def env_float(name: str, default: float) -> float:
    value = os.getenv(name)
    if value is None:
        return default
    try:
        return float(value)
    except ValueError:
        return default


def trim(value: Any) -> str:
    return str(value or "").strip()


def safe_json_loads(text: str) -> Optional[Any]:
    try:
        return json.loads(text)
    except Exception:
        return None


def safe_json_dumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def extract_json_object(text: str) -> Optional[Dict[str, Any]]:
    raw = trim(text)
    if not raw:
        return None

    fenced_start = raw.find("```")
    fenced_end = raw.rfind("```")
    if fenced_start >= 0 and fenced_end > fenced_start:
        fenced = raw[fenced_start + 3 : fenced_end].strip()
        if fenced.lower().startswith("json"):
            fenced = fenced[4:].strip()
        parsed = safe_json_loads(fenced)
        if isinstance(parsed, dict):
            return parsed

    first = raw.find("{")
    last = raw.rfind("}")
    if first >= 0 and last > first:
        parsed = safe_json_loads(raw[first : last + 1])
        if isinstance(parsed, dict):
            return parsed

    parsed = safe_json_loads(raw)
    if isinstance(parsed, dict):
        return parsed

    return None


def normalize_tag(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        for item in value:
            normalized = normalize_tag(item)
            if normalized:
                return normalized
        return ""
    if isinstance(value, dict):
        for key in ("tag", "label", "name", "value"):
            normalized = normalize_tag(value.get(key))
            if normalized:
                return normalized
        if "tags" in value:
            return normalize_tag(value["tags"])
    return ""


def normalize_focused_tag(value: Any) -> str:
    raw = trim(value)
    if not raw:
        return "无焦虑信息"

    for candidate in ("身材焦虑", "容貌焦虑", "年龄焦虑", "身高焦虑", "无焦虑信息"):
        if candidate in raw:
            return candidate

    if "身材" in raw:
        return "身材焦虑"
    if "容貌" in raw or "长相" in raw or "颜值" in raw:
        return "容貌焦虑"
    if "年龄" in raw or "年纪" in raw:
        return "年龄焦虑"
    if "身高" in raw or "个子" in raw or "长高" in raw:
        return "身高焦虑"
    if "无" in raw or "没有" in raw or "不焦虑" in raw:
        return "无焦虑信息"

    return "无焦虑信息"


def normalize_display_tag(value: Any) -> str:
    raw = trim(value)
    if not raw or raw in LEGACY_TAG_DISPLAY_LABELS:
        return ""
    return raw


def normalize_confidence(value: Any) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return 0.0
    if num < 0:
        return 0.0
    if num > 1:
        return 1.0
    return num


def first_non_empty(*values: Any) -> str:
    for value in values:
        text = trim(value)
        if text:
            return text
    return ""
