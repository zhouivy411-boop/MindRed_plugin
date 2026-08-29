from typing import Any, Dict, List, Optional

from ..extensions import db
from ..models.post import Post
from ..utils import first_non_empty, now_ms, normalize_display_tag, safe_json_dumps, trim


class PostRepository:
    @staticmethod
    def get(post_id: str) -> Optional[Post]:
        post_id = trim(post_id)
        if not post_id:
            return None
        return Post.query.filter_by(post_id=post_id).first()

    @staticmethod
    def list_tag_candidates(limit: int = 20) -> List[Post]:
        return (
            Post.query.filter(
                Post.tag_status.in_(["empty", "error"]),
            )
            .order_by(Post.last_seen_at.desc(), Post.created_at.asc())
            .limit(max(int(limit or 0), 1))
            .all()
        )

    @staticmethod
    def upsert(payload: Dict[str, Any]) -> Post:
        post_id = trim(payload.get("post_id"))
        if not post_id:
            raise ValueError("post_id is required")

        post = PostRepository.get(post_id)
        if post is None:
            post = Post(post_id=post_id, created_at=now_ms())
            db.session.add(post)

        post.title = first_non_empty(payload.get("title"), post.title)
        post.content = first_non_empty(payload.get("content"), post.content)
        post.author = first_non_empty(payload.get("author"), post.author)
        post.url = first_non_empty(payload.get("url"), post.url)
        post.content_hash = first_non_empty(payload.get("content_hash"), post.content_hash)
        post.images = payload.get("images") if isinstance(payload.get("images"), list) else post.images
        if "cover_image_url" in payload:
            post.cover_image_url = first_non_empty(payload.get("cover_image_url"), post.cover_image_url)
        if "cover_image_path" in payload:
            post.cover_image_path = first_non_empty(payload.get("cover_image_path"), post.cover_image_path)
        if "cover_image_mime" in payload:
            post.cover_image_mime = first_non_empty(payload.get("cover_image_mime"), post.cover_image_mime)
        if "cover_image_saved_at" in payload:
            try:
                post.cover_image_saved_at = int(payload.get("cover_image_saved_at") or 0)
            except (TypeError, ValueError):
                post.cover_image_saved_at = post.cover_image_saved_at
        post.last_seen_at = now_ms()
        post.updated_at = now_ms()
        if trim(post.content) and post.content_status in ("missing", "error"):
            post.content_status = "ready"
            post.content_updated_at = now_ms()
        post.tag = normalize_display_tag(post.tag)
        if trim(post.tag) and post.tag_status not in ("done",):
            post.tag_status = "done"
            post.tag_updated_at = now_ms()

        db.session.flush()
        return post

    @staticmethod
    def mark_content(post: Post, content_payload: Dict[str, Any]) -> Post:
        if "title" in content_payload:
            post.title = trim(content_payload.get("title"))
        if "content" in content_payload:
            post.content = trim(content_payload.get("content"))
        if "author" in content_payload:
            post.author = trim(content_payload.get("author"))
        if "url" in content_payload:
            post.url = trim(content_payload.get("url"))
        if "images" in content_payload and isinstance(content_payload.get("images"), list):
            post.images = content_payload.get("images")
        if "content_hash" in content_payload:
            post.content_hash = trim(content_payload.get("content_hash"))
        if "cover_image_url" in content_payload:
            post.cover_image_url = first_non_empty(content_payload.get("cover_image_url"), post.cover_image_url)
        if "cover_image_path" in content_payload:
            post.cover_image_path = first_non_empty(content_payload.get("cover_image_path"), post.cover_image_path)
        if "cover_image_mime" in content_payload:
            post.cover_image_mime = first_non_empty(content_payload.get("cover_image_mime"), post.cover_image_mime)
        if "cover_image_saved_at" in content_payload:
            try:
                post.cover_image_saved_at = int(content_payload.get("cover_image_saved_at") or 0)
            except (TypeError, ValueError):
                post.cover_image_saved_at = post.cover_image_saved_at
        post.content_status = content_payload.get("content_status") or "ready"
        post.content_updated_at = now_ms()
        post.updated_at = now_ms()
        db.session.flush()
        return post

    @staticmethod
    def mark_cover_image(post: Post, cover_payload: Dict[str, Any]) -> Post:
        post.cover_image_url = first_non_empty(cover_payload.get("cover_image_url"), post.cover_image_url)
        post.cover_image_path = first_non_empty(cover_payload.get("cover_image_path"), post.cover_image_path)
        post.cover_image_mime = first_non_empty(cover_payload.get("cover_image_mime"), post.cover_image_mime)
        try:
            post.cover_image_saved_at = int(cover_payload.get("cover_image_saved_at") or post.cover_image_saved_at or 0)
        except (TypeError, ValueError):
            pass
        post.updated_at = now_ms()
        db.session.flush()
        return post

    @staticmethod
    def mark_tag(post: Post, tag_payload: Dict[str, Any]) -> Post:
        post.tag = normalize_display_tag(tag_payload.get("tag"))
        post.tag_status = tag_payload.get("status") or ("done" if post.tag else "empty")
        post.tag_confidence = float(tag_payload.get("confidence") or 0.0)
        post.tag_reason = trim(tag_payload.get("reason"))
        post.tag_source = trim(tag_payload.get("source")) or "qwen"
        post.tag_updated_at = now_ms()
        post.updated_at = now_ms()
        db.session.flush()
        return post
