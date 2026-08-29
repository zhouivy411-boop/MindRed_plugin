from ..extensions import db
from ..utils import now_ms


class Post(db.Model):
    __tablename__ = "posts"

    id = db.Column(db.Integer, primary_key=True)
    post_id = db.Column(db.String(128), unique=True, index=True, nullable=False)
    title = db.Column(db.Text, default="", nullable=False)
    content = db.Column(db.Text, default="", nullable=False)
    author = db.Column(db.Text, default="", nullable=False)
    url = db.Column(db.Text, default="", nullable=False)
    images_json = db.Column(db.Text, default="[]", nullable=False)
    cover_image_url = db.Column(db.Text, default="", nullable=False)
    cover_image_path = db.Column(db.Text, default="", nullable=False)
    cover_image_mime = db.Column(db.String(128), default="", nullable=False)
    cover_image_saved_at = db.Column(db.BigInteger, default=0, nullable=False)
    content_hash = db.Column(db.String(128), default="", index=True, nullable=False)
    content_status = db.Column(db.String(32), default="missing", index=True, nullable=False)
    tag = db.Column(db.String(128), default="", index=True, nullable=False)
    tag_status = db.Column(db.String(32), default="empty", index=True, nullable=False)
    tag_confidence = db.Column(db.Float, default=0.0, nullable=False)
    tag_reason = db.Column(db.Text, default="", nullable=False)
    tag_source = db.Column(db.String(32), default="", nullable=False)
    content_updated_at = db.Column(db.BigInteger, default=0, nullable=False)
    tag_updated_at = db.Column(db.BigInteger, default=0, nullable=False)
    last_seen_at = db.Column(db.BigInteger, default=0, index=True, nullable=False)
    created_at = db.Column(db.BigInteger, default=now_ms, nullable=False)
    updated_at = db.Column(db.BigInteger, default=now_ms, nullable=False)

    def to_dict(self):
        return {
            "post_id": self.post_id,
            "title": self.title,
            "content": self.content,
            "author": self.author,
            "url": self.url,
            "images": self.images,
            "cover_image_url": self.cover_image_url,
            "cover_image_path": self.cover_image_path,
            "cover_image_mime": self.cover_image_mime,
            "cover_image_saved_at": self.cover_image_saved_at,
            "content_hash": self.content_hash,
            "content_status": self.content_status,
            "tag": self.tag,
            "tag_status": self.tag_status,
            "tag_confidence": self.tag_confidence,
            "tag_reason": self.tag_reason,
            "tag_source": self.tag_source,
            "content_updated_at": self.content_updated_at,
            "tag_updated_at": self.tag_updated_at,
            "last_seen_at": self.last_seen_at,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    @property
    def images(self):
        from ..utils import safe_json_loads

        value = safe_json_loads(self.images_json)
        return value if isinstance(value, list) else []

    @images.setter
    def images(self, value):
        from ..utils import safe_json_dumps

        self.images_json = safe_json_dumps(value if isinstance(value, list) else [])
