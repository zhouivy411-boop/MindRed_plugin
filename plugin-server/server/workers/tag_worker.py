import time
import logging

from ..extensions import db
from ..repositories.post_repo import PostRepository
from ..repositories.tag_job_repo import TagJobRepository
from ..services.tag_service import TagService


logger = logging.getLogger(__name__)


class TagWorker:
    def __init__(self, tag_service: TagService, batch_size: int = 4, interval: int = 2) -> None:
        self.tag_service = tag_service
        self.batch_size = batch_size
        self.interval = interval

    def enqueue_missing_tags(self) -> int:
        posts = PostRepository.list_tag_candidates(limit=self.batch_size * 5)
        enqueued = 0
        for post in posts:
            try:
                TagJobRepository.enqueue(post.post_id, priority=post.last_seen_at or 0)
                enqueued += 1
            except Exception:
                db.session.rollback()
        if enqueued:
            db.session.commit()
        return enqueued

    def run_once(self) -> int:
        self.enqueue_missing_tags()
        jobs = TagJobRepository.claim_due(limit=self.batch_size)
        if not jobs:
            return 0

        processed = 0
        for job in jobs:
            try:
                post = PostRepository.get(job.post_id)
                if post is None:
                    TagJobRepository.mark_error(job, "post not found")
                    continue

                self.tag_service.process_post(post)
                TagJobRepository.mark_done(job)
                processed += 1
            except Exception as exc:
                db.session.rollback()
                TagJobRepository.mark_error(job, str(exc))
            finally:
                db.session.commit()

        return processed

    def run_forever(self, stop_event) -> None:
        while not stop_event.is_set():
            try:
                processed = self.run_once()
            except Exception as exc:
                db.session.rollback()
                logger.exception("tag worker failed: %s", exc)
                stop_event.wait(self.interval)
                continue

            if not processed:
                stop_event.wait(self.interval)
