from dataclasses import dataclass
import os

from .utils import env_float, env_int


@dataclass
class Settings:
    database_url: str
    qwen_base_url: str
    qwen_model: str
    host: str
    port: int
    debug: bool
    model_mode: str
    max_new_tokens: int
    temperature: float
    tag_worker_interval: int
    content_worker_interval: int
    tag_batch_size: int
    content_batch_size: int
    content_source_url_template: str
    enable_workers: bool

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            database_url=os.getenv("DATABASE_URL", "sqlite:///plugin_server.db"),
            qwen_base_url=os.getenv("QWEN_BASE_URL", "http://127.0.0.1:50000"),
            qwen_model=os.getenv("QWEN_MODEL", os.getenv("MODEL_ID", "qwen3.5")),
            host=os.getenv("HOST", "0.0.0.0"),
            port=env_int("PORT", 60000),
            debug=os.getenv("DEBUG", "0") == "1",
            model_mode=os.getenv("MODEL_MODE", "mock"),
            max_new_tokens=env_int("MAX_NEW_TOKENS", 128),
            temperature=env_float("TEMPERATURE", 0.2),
            tag_worker_interval=env_int("TAG_WORKER_INTERVAL", 2),
            content_worker_interval=env_int("CONTENT_WORKER_INTERVAL", 5),
            tag_batch_size=env_int("TAG_BATCH_SIZE", 4),
            content_batch_size=env_int("CONTENT_BATCH_SIZE", 2),
            content_source_url_template=os.getenv("CONTENT_SOURCE_URL_TEMPLATE", "").strip(),
            enable_workers=os.getenv("ENABLE_WORKERS", "1") == "1",
        )
