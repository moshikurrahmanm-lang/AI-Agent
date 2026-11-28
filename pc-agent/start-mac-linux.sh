#!/usr/bin/env bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Please install Node.js 18+ from https://nodejs.org/"
  exit 1
fi
exec node "$DIR/mayra-pc-agent.mjs"
