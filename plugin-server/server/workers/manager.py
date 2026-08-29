import threading

from ..config import Settings
from ..services.content_fetcher import ContentFetcher, HttpContentFetcher, NullContentFetcher
from ..services.qwen_client import QwenClient
from ..services.tag_service import TagService
from .content_worker import ContentWorker
from .tag_worker import TagWorker


class WorkerManager:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.stop_event = threading.Event()
        self.threads = []
        self.app = None

    def build_workers(self):
        if self.settings.content_source_url_template:
            content_fetcher: ContentFetcher = HttpContentFetcher(self.settings.content_source_url_template)
        else:
            content_fetcher = NullContentFetcher()

        qwen_client = QwenClient(
            base_url=self.settings.qwen_base_url,
            model=self.settings.qwen_model,
        )
        tag_service = TagService(qwen_client)
        content_worker = ContentWorker(
            fetcher=content_fetcher,
            batch_size=self.settings.content_batch_size,
            interval=self.settings.content_worker_interval,
        )
        tag_worker = TagWorker(
            tag_service=tag_service,
            batch_size=self.settings.tag_batch_size,
            interval=self.settings.tag_worker_interval,
        )
        return content_worker, tag_worker

    def start(self, app):
        if self.threads:
            return

        self.app = app
        content_worker, tag_worker = self.build_workers()
        self.threads = [
            threading.Thread(target=self._run_content_worker, args=(content_worker,), daemon=True),
            threading.Thread(target=self._run_tag_worker, args=(tag_worker,), daemon=True),
        ]
        for thread in self.threads:
            thread.start()

    def _run_content_worker(self, worker) -> None:
        if self.app is None:
            return
        with self.app.app_context():
            worker.run_forever(self.stop_event)

    def _run_tag_worker(self, worker) -> None:
        if self.app is None:
            return
        with self.app.app_context():
            worker.run_forever(self.stop_event)

    def stop(self):
        self.stop_event.set()
        for thread in self.threads:
            thread.join(timeout=1)
        self.threads = []
