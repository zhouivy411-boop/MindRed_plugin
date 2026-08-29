import time
import logging
from typing import Optional

from ..extensions import db
from ..repositories.content_job_repo import ContentJobRepository
from ..repositories.post_repo import PostRepository
from ..services.content_fetcher import ContentFetcher


logger = logging.getLogger(__name__)


class ContentWorker:
    def __init__(self, fetcher: ContentFetcher, batch_size: int = 2, interval: int = 5) -> None:
        self.fetcher = fetcher
        self.batch_size = batch_size
        self.interval = interval

    def run_once(self) -> int:
        jobs = ContentJobRepository.claim_due(limit=self.batch_size)
        if not jobs:
            return 0

        processed = 0
        for job in jobs:
            try:
                post = PostRepository.get(job.post_id)
                if post is None:
                    ContentJobRepository.mark_error(job, "post not found")
                    continue

                result = self.fetcher.fetch(job.post_id, post.to_dict())
                if not result.ok:
                    ContentJobRepository.mark_error(job, result.error)
                    continue

                PostRepository.mark_content(post, result.content)
                ContentJobRepository.mark_done(job)
                processed += 1
            except Exception as exc:
                db.session.rollback()
                ContentJobRepository.mark_error(job, str(exc))
            finally:
                db.session.commit()

        return processed

    def run_forever(self, stop_event) -> None:
        while not stop_event.is_set():
            try:
                processed = self.run_once()
            except Exception as exc:
                db.session.rollback()
                logger.exception("content worker failed: %s", exc)
                stop_event.wait(self.interval)
                continue

            if not processed:
                stop_event.wait(self.interval)
