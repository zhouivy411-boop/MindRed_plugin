# plugin-server

Flask production service for Xiaohongshu tag lookup, content backfill, and Qwen-powered tag generation.

## Architecture

- `api/` handles HTTP routes and OpenAI-compatible responses
- `models/` defines `posts`, `tag_jobs`, and `content_jobs`
- `repositories/` wraps database access and job state transitions
- `services/` contains lookup, content fetch, and Qwen client logic
- `workers/` runs background loops for content backfill and tag generation
- `server/app_factory.py` wires everything together

## Endpoints

- `GET /health`
- `GET /v1/models`
- `POST /v1/chat/completions`
- `OPTIONS /v1/chat/completions`

## Default flow

1. Plugin sends a post lookup request.
2. Service checks `posts` by `post_id`.
3. If tag exists, it returns immediately.
4. If content is incomplete, it enqueues a content job.
5. If tag is empty, it enqueues a tag job.
6. Workers backfill content and generate tags asynchronously.
7. Next plugin request reads the updated DB record.

## Environment

- `PORT=60000`
- `HOST=0.0.0.0`
- `DATABASE_URL=sqlite:///plugin_server.db`
- `MODEL_MODE=mock`
- `QWEN_BASE_URL=http://127.0.0.1:50000`
- `QWEN_MODEL=qwen3.5`
- `CONTENT_SOURCE_URL_TEMPLATE=`
- `TAG_WORKER_INTERVAL=2`
- `CONTENT_WORKER_INTERVAL=5`
- `TAG_BATCH_SIZE=4`
- `CONTENT_BATCH_SIZE=2`

## Install

```bash
conda activate Q3VL
cd plugin-server
pip install -r requirements.txt
```

## Run

```bash
bash start.sh
```

## Notes

- `MODEL_MODE=mock` is enough to validate the pipeline end-to-end.
- Switch to `MODEL_MODE=transformers` only if you want the server itself to host a local model.
- For your current setup, the worker calls the Qwen service at `QWEN_BASE_URL`.

