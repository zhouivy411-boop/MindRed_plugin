import json
from dataclasses import dataclass
from typing import Any, Dict, Optional
from urllib import parse, request

from ..utils import safe_json_loads, trim


@dataclass
class ContentFetchResult:
    ok: bool
    content: Dict[str, Any]
    error: str = ""


class ContentFetcher:
    def fetch(self, post_id: str, post: Dict[str, Any]) -> ContentFetchResult:
        raise NotImplementedError


class NullContentFetcher(ContentFetcher):
    def fetch(self, post_id: str, post: Dict[str, Any]) -> ContentFetchResult:
        return ContentFetchResult(ok=False, content=post, error="content fetch disabled")


class HttpContentFetcher(ContentFetcher):
    def __init__(self, template: str, timeout: int = 20) -> None:
        self.template = trim(template)
        self.timeout = timeout

    def fetch(self, post_id: str, post: Dict[str, Any]) -> ContentFetchResult:
        if not self.template:
            return ContentFetchResult(ok=False, content=post, error="content source template is empty")

        target = self.template.format(post_id=post_id)
        req = request.Request(target, method="GET")
        with request.urlopen(req, timeout=self.timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            payload = safe_json_loads(raw)
            if not isinstance(payload, dict):
                return ContentFetchResult(ok=False, content=post, error="content source returned non-json")

            merged = dict(post)
            for key in ("title", "content", "author", "url", "content_hash", "images", "content_status"):
                if key in payload:
                    merged[key] = payload[key]

            return ContentFetchResult(ok=True, content=merged)

