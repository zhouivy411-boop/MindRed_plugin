from typing import List

from ..extensions import db
from ..models.content_job import ContentJob
from ..utils import now_ms, trim


class ContentJobRepository:
    @staticmethod
    def enqueue(post_id: str, run_after: int = 0) -> ContentJob:
        post_id = trim(post_id)
        if not post_id:
            raise ValueError("post_id is required")

        existing = ContentJob.query.filter(
            ContentJob.post_id == post_id,
            ContentJob.status.in_(["queued", "running"])
        ).first()
        if existing:
            if run_after and (existing.run_after == 0 or run_after < existing.run_after):
                existing.run_after = run_after
            existing.updated_at = now_ms()
            db.session.flush()
            return existing

        job = ContentJob(
            post_id=post_id,
            status="queued",
            attempts=0,
            run_after=run_after,
            locked_until=0,
            created_at=now_ms(),
            updated_at=now_ms(),
        )
        db.session.add(job)
        db.session.flush()
        return job

    @staticmethod
    def claim_due(limit: int = 1, lock_ms: int = 120000) -> List[ContentJob]:
        now = now_ms()
        jobs = (
            ContentJob.query.filter(
                ContentJob.status == "queued",
                ContentJob.run_after <= now,
            )
            .order_by(ContentJob.created_at.asc())
            .limit(limit * 4)
            .all()
        )

        claimed: List[ContentJob] = []
        for job in jobs:
            if len(claimed) >= limit:
                break
            if job.locked_until and job.locked_until > now:
                continue
            job.status = "running"
            job.locked_until = now + lock_ms
            job.attempts += 1
            job.updated_at = now
            claimed.append(job)

        if claimed:
            db.session.flush()
        return claimed

    @staticmethod
    def mark_done(job: ContentJob):
        job.status = "done"
        job.locked_until = 0
        job.updated_at = now_ms()
        db.session.flush()

    @staticmethod
    def mark_error(job: ContentJob, error: str, retry_delay_ms: int = 10000):
        job.status = "queued" if job.attempts < 5 else "error"
        job.last_error = trim(error)
        job.locked_until = 0
        job.run_after = now_ms() + retry_delay_ms
        job.updated_at = now_ms()
        db.session.flush()

