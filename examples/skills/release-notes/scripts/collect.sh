#!/bin/sh
# Lista los commits desde el último tag, sin merges y sin los ruidos de versión o formato.
# Uso: sh scripts/collect.sh [base]
set -eu

base="${1:-$(git describe --tags --abbrev=0 2>/dev/null || true)}"
if [ -z "$base" ]; then
  echo "no tag found: pass the base commit as the first argument" >&2
  exit 1
fi

git log --no-merges --pretty=format:'%h %s' "$base"..HEAD |
  grep -v -E '^(.) (chore|style|ci)(\(|:)' |
  grep -v -E '^[0-9a-f]+ (bump|formatting)' |
  nl -ba
