import mimetypes
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Iterable, Optional
from urllib import error, parse, request

from ..utils import now_ms, trim


@dataclass
class ImageFetchResult:
    ok: bool
    cover_image_url: str = ""
    cover_image_path: str = ""
    cover_image_mime: str = ""
    cover_image_saved_at: int = 0
    error: str = ""


def _normalize_image_url(value: Any) -> str:
    if isinstance(value, str):
        return trim(value)
    if isinstance(value, dict):
        for key in ("url", "image_url", "src", "original_url", "origin_url", "file_url", "thumbnail_url"):
            candidate = _normalize_image_url(value.get(key))
            if candidate:
                return candidate
    return ""


def _iter_candidate_urls(images: Any) -> Iterable[str]:
    if not isinstance(images, list):
        return []
    seen = set()
    candidates = []
    for item in images:
        url = _normalize_image_url(item)
        if not url or url in seen:
            continue
        seen.add(url)
        candidates.append(url)
    return candidates


def _safe_filename(text: str) -> str:
    value = re.sub(r"[^A-Za-z0-9._-]+", "_", trim(text))
    return value[:120] if value else "image"


def _guess_extension(content_type: str, url: str) -> str:
    common_map = {
        "image/jpeg": ".jpg",
        "image/jpg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif",
        "image/bmp": ".bmp",
        "image/tiff": ".tiff",
        "image/svg+xml": ".svg",
    }

    normalized_type = content_type.split(";", 1)[0].strip().lower()
    if normalized_type in common_map:
        return common_map[normalized_type]

    if content_type:
        guessed = mimetypes.guess_extension(normalized_type)
        if guessed:
            if guessed == ".jpe":
                return ".jpg"
            return guessed

    suffix = Path(parse.urlparse(url).path).suffix
    if suffix and len(suffix) <= 8:
        return suffix

    return ".webp"


def _is_image_content_type(content_type: str) -> bool:
    return content_type.startswith("image/")


class ImageFetcher:
    def __init__(self, storage_dir: str, timeout: int = 20) -> None:
        self.storage_dir = Path(storage_dir)
        self.timeout = timeout

    def fetch_first_valid_image(self, post: Dict[str, Any]) -> ImageFetchResult:
        post_id = trim(post.get("post_id"))
        if not post_id:
            return ImageFetchResult(ok=False, error="post_id is required")

        existing_path = trim(post.get("cover_image_path"))
        if existing_path and Path(existing_path).exists():
            return ImageFetchResult(
                ok=True,
                cover_image_url=trim(post.get("cover_image_url")),
                cover_image_path=existing_path,
                cover_image_mime=trim(post.get("cover_image_mime")),
                cover_image_saved_at=int(post.get("cover_image_saved_at") or 0),
            )

        self.storage_dir.mkdir(parents=True, exist_ok=True)
        candidates = list(_iter_candidate_urls(post.get("images")))
        if not candidates:
            return ImageFetchResult(ok=False, error="no image urls available")

        headers = {
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        }

        for candidate in candidates:
            try:
                req = request.Request(candidate, headers=headers, method="GET")
                with request.urlopen(req, timeout=self.timeout) as resp:
                    content_type = trim(resp.headers.get_content_type())
                    if not _is_image_content_type(content_type):
                        continue

                    body = resp.read()
                    if not body:
                        continue

                    ext = _guess_extension(content_type, resp.geturl() or candidate)
                    filename = f"{_safe_filename(post_id)}_{now_ms()}{ext}"
                    target_path = self.storage_dir / filename
                    with target_path.open("wb") as handle:
                        handle.write(body)

                    return ImageFetchResult(
                        ok=True,
                        cover_image_url=resp.geturl() or candidate,
                        cover_image_path=str(target_path),
                        cover_image_mime=content_type,
                        cover_image_saved_at=now_ms(),
                    )
            except (error.URLError, error.HTTPError, OSError, ValueError):
                continue

        return ImageFetchResult(ok=False, error="no valid image could be downloaded")
