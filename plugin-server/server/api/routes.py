import time
import uuid
from typing import Any, Dict, Iterable, List

from flask import Blueprint, current_app, jsonify, request

from ..extensions import db
from ..repositories.post_repo import PostRepository
from ..services.image_fetcher import ImageFetcher
from ..utils import extract_json_object, now_ms, normalize_display_tag, safe_json_dumps, trim


def _extract_post_from_messages(data: Dict[str, Any]) -> Dict[str, Any]:
    messages = data.get("messages")
    if isinstance(messages, list):
        for message in reversed(messages):
            if not isinstance(message, dict):
                continue
            content = message.get("content")
            if isinstance(content, str):
                parsed = extract_json_object(content)
                if isinstance(parsed, dict):
                    if isinstance(parsed.get("post"), dict):
                        return parsed["post"]
                    return parsed
    if isinstance(data.get("post"), dict):
        return data["post"]
    return {}


def _normalize_post_payload(payload: Dict[str, Any]) -> Dict[str, Any]:
    post = payload.get("post")
    source = post if isinstance(post, dict) else payload
    return {
        "post_id": trim(source.get("post_id")),
        "title": trim(source.get("title")),
        "content": trim(source.get("content")),
        "author": trim(source.get("author")),
        "url": trim(source.get("url")),
        "likes": source.get("likes", 0),
        "images": source.get("images", []),
        "content_hash": trim(source.get("content_hash")),
        "cover_image_url": trim(source.get("cover_image_url")),
        "cover_image_path": trim(source.get("cover_image_path")),
        "cover_image_mime": trim(source.get("cover_image_mime")),
        "cover_image_saved_at": source.get("cover_image_saved_at", 0),
    }


def _sync_posts(payloads: Iterable[Dict[str, Any]]) -> List[Dict[str, Any]]:
    results: List[Dict[str, Any]] = []
    image_fetcher = ImageFetcher(current_app.config["IMAGE_STORAGE_DIR"])
    for payload in payloads:
        post_payload = _normalize_post_payload(payload if isinstance(payload, dict) else {})
        post_id = trim(post_payload.get("post_id"))
        if not post_id:
            continue

        existing = PostRepository.get(post_id)
        had_content = existing is not None and bool(trim(existing.content))
        post = PostRepository.upsert(post_payload)
        has_content = bool(trim(post.content))
        cover_result = image_fetcher.fetch_first_valid_image(post.to_dict())
        if cover_result.ok:
            PostRepository.mark_cover_image(
                post,
                {
                    "cover_image_url": cover_result.cover_image_url,
                    "cover_image_path": cover_result.cover_image_path,
                    "cover_image_mime": cover_result.cover_image_mime,
                    "cover_image_saved_at": cover_result.cover_image_saved_at,
                },
            )

        if had_content:
            sync_status = "hit"
        elif existing is None:
            sync_status = "created"
        else:
            sync_status = "updated"

        results.append(
            {
                **post.to_dict(),
                "sync_status": sync_status,
                "badge_label": normalize_display_tag(post.tag) or "待分析",
                "sync_source": "plugin",
                "queued_content": not has_content,
                "queued_tag": False,
                "cover_image_fetched": bool(cover_result.ok),
                "cover_image_error": cover_result.error,
            }
        )

    if not results:
        raise ValueError("posts are required")

    return results


def _parse_post_ids(value: Any) -> List[str]:
    if isinstance(value, str):
        raw_items = value.split(",")
    elif isinstance(value, list):
        raw_items = value
    else:
        raw_items = []

    seen = set()
    post_ids: List[str] = []
    for item in raw_items:
        post_id = trim(item)
        if not post_id or post_id in seen:
            continue
        seen.add(post_id)
        post_ids.append(post_id)
    return post_ids


def register_routes(app, settings):
    bp = Blueprint("plugin_server", __name__)

    @bp.route("/", methods=["GET"])
    def index():
        return jsonify(
            {
                "name": "plugin-server",
                "ok": True,
                "port": settings.port,
                "model_mode": settings.model_mode,
            }
        )

    @bp.route("/health", methods=["GET", "OPTIONS"])
    def health():
        if request.method == "OPTIONS":
            return ("", 204)
        return jsonify({"ok": True, "ts": now_ms()})

    @bp.route("/v1/models", methods=["GET", "OPTIONS"])
    def models():
        if request.method == "OPTIONS":
            return ("", 204)
        return jsonify(
            {
                "object": "list",
                "data": [
                    {
                        "id": settings.qwen_model,
                        "object": "model",
                        "owned_by": "plugin-server",
                    }
                ],
            }
        )

    @bp.route("/v1/posts/sync", methods=["POST", "OPTIONS"])
    def sync_posts():
        if request.method == "OPTIONS":
            return ("", 204)

        data = request.get_json(silent=True) or {}
        raw_posts = data.get("posts")
        if isinstance(raw_posts, list):
            posts = raw_posts
        elif isinstance(data.get("queue"), list):
            posts = data["queue"]
        elif isinstance(data.get("post"), dict):
            posts = [data]
        else:
            posts = []

        try:
            results = _sync_posts(posts)
            db.session.commit()
        except Exception as exc:
            db.session.rollback()
            return jsonify({"error": str(exc)}), 500

        summary = {
            "hit": sum(1 for item in results if item.get("sync_status") == "hit"),
            "created": sum(1 for item in results if item.get("sync_status") == "created"),
            "updated": sum(1 for item in results if item.get("sync_status") == "updated"),
        }
        return jsonify(
            {
                "ok": True,
                "results": results,
                "summary": summary,
                "updated_at": now_ms(),
            }
        )

    @bp.route("/v1/posts/tag-events", methods=["GET", "OPTIONS"])
    def tag_events():
        if request.method == "OPTIONS":
            return ("", 204)

        since = 0
        try:
            since = int(request.args.get("since", "0") or 0)
        except (TypeError, ValueError):
            since = 0
        post_ids = _parse_post_ids(request.args.get("post_ids", ""))
        from ..models.post import Post

        stmt = Post.query.filter(
            Post.tag_status == "done",
            Post.tag_updated_at > since,
        )
        if post_ids:
            stmt = stmt.filter(Post.post_id.in_(post_ids))

        posts = stmt.order_by(Post.tag_updated_at.asc(), Post.updated_at.asc()).all()
        events = []
        latest_cursor = since
        for post in posts:
            latest_cursor = max(latest_cursor, int(post.tag_updated_at or 0))
            events.append(
                {
                    **post.to_dict(),
                    "event_type": "tag_updated",
                    "cursor": int(post.tag_updated_at or 0),
                    "badge_label": normalize_display_tag(post.tag) or "待分析",
                }
            )

        return jsonify(
            {
                "ok": True,
                "events": events,
                "cursor": latest_cursor,
                "updated_at": now_ms(),
            }
        )

    @bp.route("/v1/chat/completions", methods=["POST", "OPTIONS"])
    def chat_completions():
        if request.method == "OPTIONS":
            return ("", 204)

        data = request.get_json(silent=True) or {}
        request_id = str(uuid.uuid4())
        post_payload = _extract_post_from_messages(data)
        if not trim(post_payload.get("post_id")):
            return jsonify({"error": "post_id is required"}), 400

        try:
            result = _sync_posts([{"post": post_payload}])[0]
            db.session.commit()
        except Exception as exc:
            db.session.rollback()
            return jsonify({"error": str(exc)}), 500

        response_content = safe_json_dumps(result)
        return jsonify(
            {
                "id": f"chatcmpl-{request_id}",
                "object": "chat.completion",
                "created": int(time.time()),
                "model": data.get("model") or settings.qwen_model,
                "choices": [
                    {
                        "index": 0,
                        "message": {
                            "role": "assistant",
                            "content": response_content,
                        },
                        "finish_reason": "stop",
                    }
                ],
                "usage": {
                    "prompt_tokens": 0,
                    "completion_tokens": 0,
                    "total_tokens": 0,
                },
                "meta": {
                    "post_id": result["post_id"],
                    "sync_status": result["sync_status"],
                },
            }
        )

    app.register_blueprint(bp)
