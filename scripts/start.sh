#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$HOME/.local/bin:$ROOT_DIR/.tools/node/bin:$PATH"

PORT="${PORT:-8000}"
echo "Starting MultiLayer Paper Reading System at http://127.0.0.1:${PORT}"
cd "$ROOT_DIR/backend"
exec uv run uvicorn app.main:app --host 127.0.0.1 --port "$PORT"
