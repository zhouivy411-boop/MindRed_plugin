from typing import Any, Dict

from ..models.post import Post
from ..repositories.content_job_repo import ContentJobRepository
from ..repositories.post_repo import PostRepository
from ..utils import now_ms, trim
from .tag_service import TagService


class LookupService:
    def __init__(self, tag_service: TagService):
        self.tag_service = tag_service

    def lookup_or_enqueue(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        post_payload = self._normalize_post_payload(payload)
        post = PostRepository.upsert(post_payload)

        queued_content = False
        queued_tag = False
        if not trim(post.content):
            ContentJobRepository.enqueue(post.post_id)
            post.content_status = "missing"
            queued_content = True

        if not trim(post.tag):
            self.tag_service.ensure_tag_job(post)
            post.tag_status = "queued"
            queued_tag = True

        post.last_seen_at = now_ms()
        post.updated_at = now_ms()
        return {
            "post": post.to_dict(),
            "queued_content": queued_content,
            "queued_tag": queued_tag,
            "status": "hit" if trim(post.tag) else "queued",
        }

    def _normalize_post_payload(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        post = payload.get("post")
        if isinstance(post, dict):
            return {
                "post_id": trim(post.get("post_id")),
                "title": trim(post.get("title")),
                "content": trim(post.get("content")),
                "author": trim(post.get("author")),
                "url": trim(post.get("url")),
                "likes": post.get("likes", 0),
                "images": post.get("images", []),
                "content_hash": trim(post.get("content_hash")),
            }

        return {
            "post_id": trim(payload.get("post_id")),
            "title": trim(payload.get("title")),
            "content": trim(payload.get("content")),
            "author": trim(payload.get("author")),
            "url": trim(payload.get("url")),
            "likes": payload.get("likes", 0),
            "images": payload.get("images", []),
            "content_hash": trim(payload.get("content_hash")),
        }
