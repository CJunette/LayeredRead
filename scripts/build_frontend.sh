#!/usr/bin/env bash
set -euo pipefail
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export PATH="$ROOT_DIR/.tools/node/bin:$PATH"
cd "$ROOT_DIR/frontend"
npm run build
