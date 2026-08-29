from typing import Any, Dict, Optional

from ..extensions import db
from ..models.post import Post
from ..repositories.post_repo import PostRepository
from ..repositories.tag_job_repo import TagJobRepository
from ..utils import now_ms, trim
from .qwen_client import QwenClient


class TagService:
    def __init__(self, qwen_client: QwenClient) -> None:
        self.qwen_client = qwen_client

    def ensure_tag_job(self, post: Post) -> None:
        if not trim(post.tag):
            TagJobRepository.enqueue(post.post_id, priority=10)

    def process_post(self, post: Post) -> Post:
        if trim(post.tag):
            if post.tag_status != "done":
                post.tag_status = "done"
                post.tag_updated_at = now_ms()
                post.updated_at = now_ms()
                db.session.flush()
            return post

        result = self.qwen_client.analyze(post.to_dict())
        PostRepository.mark_tag(
            post,
            {
                "tag": result.tag,
                "confidence": result.confidence,
                "reason": result.reason,
                "status": "done" if trim(result.tag) else "empty",
                "source": "qwen",
            },
        )
        return post

