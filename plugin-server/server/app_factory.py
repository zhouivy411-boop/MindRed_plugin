import os

from flask import Flask
from flask_cors import CORS
from sqlalchemy import inspect, text

from .api import register_routes
from .config import Settings
from .extensions import db
from .models import content_job, post, tag_job  # noqa: F401
from .workers.manager import WorkerManager


def create_app() -> Flask:
    settings = Settings.from_env()
    app = Flask(__name__)
    app.config["SQLALCHEMY_DATABASE_URI"] = _resolve_database_uri(settings.database_url, app.instance_path)
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    app.config["JSON_AS_ASCII"] = False
    app.config["IMAGE_STORAGE_DIR"] = os.path.join(app.instance_path, "cover_images")
    if app.config["SQLALCHEMY_DATABASE_URI"].startswith("sqlite:///"):
        app.config["SQLALCHEMY_ENGINE_OPTIONS"] = {
            "connect_args": {
                "check_same_thread": False,
                "timeout": 30,
            }
        }

    CORS(app, resources={r"/*": {"origins": "*"}}, supports_credentials=False)
    db.init_app(app)

    with app.app_context():
        db.create_all()
        _ensure_sqlite_post_columns()
        os.makedirs(app.config["IMAGE_STORAGE_DIR"], exist_ok=True)
        _configure_sqlite_pragmas()

    register_routes(app, settings)
    if settings.enable_workers:
        worker_manager = WorkerManager(settings)
        worker_manager.start(app)
        app.extensions["worker_manager"] = worker_manager

    return app


def _resolve_database_uri(database_url: str, instance_path: str) -> str:
    value = (database_url or "").strip()
    if not value.startswith("sqlite:///"):
        return value

    # Keep SQLite storage stable across launch contexts by anchoring relative
    # paths to the Flask instance directory.
    raw_path = value[len("sqlite:///") :]
    if raw_path.startswith("/"):
        return value

    absolute_path = os.path.join(instance_path, raw_path or "plugin_server.db")
    return f"sqlite:///{absolute_path}"


def _ensure_sqlite_post_columns() -> None:
    inspector = inspect(db.engine)
    if "posts" not in inspector.get_table_names():
        return

    existing_columns = {column["name"] for column in inspector.get_columns("posts")}
    migrations = [
        ("cover_image_url", "ALTER TABLE posts ADD COLUMN cover_image_url TEXT NOT NULL DEFAULT ''"),
        ("cover_image_path", "ALTER TABLE posts ADD COLUMN cover_image_path TEXT NOT NULL DEFAULT ''"),
        ("cover_image_mime", "ALTER TABLE posts ADD COLUMN cover_image_mime TEXT NOT NULL DEFAULT ''"),
        ("cover_image_saved_at", "ALTER TABLE posts ADD COLUMN cover_image_saved_at BIGINT NOT NULL DEFAULT 0"),
    ]

    with db.engine.begin() as connection:
        for column_name, statement in migrations:
            if column_name in existing_columns:
                continue
            connection.execute(text(statement))


def _configure_sqlite_pragmas() -> None:
    if not db.engine.url.drivername.startswith("sqlite"):
        return

    with db.engine.begin() as connection:
        connection.execute(text("PRAGMA journal_mode=WAL"))
        connection.execute(text("PRAGMA synchronous=NORMAL"))
        connection.execute(text("PRAGMA busy_timeout=30000"))
