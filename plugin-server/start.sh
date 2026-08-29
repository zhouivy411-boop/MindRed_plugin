#!/usr/bin/env bash
set -euo pipefail

export PORT="${PORT:-60000}"
export HOST="${HOST:-0.0.0.0}"
export MODEL_MODE="${MODEL_MODE:-mock}"

cd "$(dirname "$0")"
exec python app.py
