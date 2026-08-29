import json
from dataclasses import dataclass
from typing import Any, Dict, List
from urllib import error, request

from ..utils import (
    extract_json_object,
    normalize_confidence,
    normalize_focused_tag,
    safe_json_loads,
    safe_json_dumps,
    trim,
)


def build_prompt(post: Dict[str, Any]) -> List[Dict[str, Any]]:
    images = post.get("images", []) if isinstance(post.get("images"), list) else []
    user_parts: List[Dict[str, Any]] = [
        {
            "type": "text",
            "text": safe_json_dumps(
                {
                    "post_id": post.get("post_id", ""),
                    "title": post.get("title", ""),
                    "content": post.get("content", ""),
                    "author": post.get("author", ""),
                    "url": post.get("url", ""),
                    "likes": post.get("likes", 0),
                    "task": "请根据标题和图片判断是否存在身材焦虑、容貌焦虑、年龄焦虑、身高焦虑内容，并且只输出以下标签之一：身材焦虑、容貌焦虑、年龄焦虑、身高焦虑、无焦虑信息。"
                }
            ),
        }
    ]

    for image_url in images[:4]:
        image_url = trim(image_url)
        if not image_url:
            continue
        user_parts.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": image_url,
                },
            }
        )

    return [
        {
            "role": "system",
            "content": (
                "You are a Xiaohongshu post classifier. "
                "Return JSON only with fields tag, confidence, reason. "
                "tag must be one of: 身材焦虑, 容貌焦虑, 年龄焦虑, 身高焦虑, 无焦虑信息."
            ),
        },
        {"role": "user", "content": user_parts},
    ]


@dataclass
class TagResult:
    tag: str
    confidence: float
    reason: str
    raw: Dict[str, Any]


class QwenClient:
    def __init__(self, base_url: str, model: str, timeout: int = 120) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout = timeout

    def analyze(self, post: Dict[str, Any]) -> TagResult:
        payload = {
            "model": self.model,
            "messages": build_prompt(post),
            "temperature": 0.2,
            "max_tokens": 256,
            "stream": False,
        }
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = request.Request(
            f"{self.base_url}/v1/chat/completions",
            data=body,
            method="POST",
            headers={"Content-Type": "application/json"},
        )

        try:
            with request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                data = safe_json_loads(raw) or {}
        except error.HTTPError as exc:
            body = exc.read().decode("utf-8", errors="replace") if exc.fp else ""
            raise RuntimeError(
                f"Qwen request failed: HTTP {exc.code}{': ' + body[:500] if body else ''}"
            ) from exc
        except error.URLError as exc:
            raise RuntimeError(f"Qwen request failed: {exc.reason}") from exc

        content = ""
        if isinstance(data, dict):
            choices = data.get("choices") or []
            if choices and isinstance(choices, list):
                message = choices[0].get("message") if isinstance(choices[0], dict) else {}
                if isinstance(message, dict):
                    content = trim(message.get("content"))

        parsed = extract_json_object(content) or {}
        tag = normalize_focused_tag(parsed.get("tag") or parsed.get("tags") or parsed.get("label"))
        confidence = normalize_confidence(parsed.get("confidence", 0.0))
        reason = trim(parsed.get("reason")) or "qwen fallback"
        return TagResult(tag=tag, confidence=confidence, reason=reason, raw=data if isinstance(data, dict) else {})
