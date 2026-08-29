from ..extensions import db
from ..utils import now_ms


class TagJob(db.Model):
    __tablename__ = "tag_jobs"

    id = db.Column(db.Integer, primary_key=True)
    post_id = db.Column(db.String(128), index=True, nullable=False)
    status = db.Column(db.String(32), default="queued", index=True, nullable=False)
    priority = db.Column(db.Integer, default=0, index=True, nullable=False)
    attempts = db.Column(db.Integer, default=0, nullable=False)
    run_after = db.Column(db.BigInteger, default=0, index=True, nullable=False)
    locked_until = db.Column(db.BigInteger, default=0, index=True, nullable=False)
    last_error = db.Column(db.Text, default="", nullable=False)
    created_at = db.Column(db.BigInteger, default=now_ms, nullable=False)
    updated_at = db.Column(db.BigInteger, default=now_ms, nullable=False)

