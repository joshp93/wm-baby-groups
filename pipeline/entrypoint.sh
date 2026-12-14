#!/bin/sh
set -u

: "${WM_PROJECT_ID:?WM_PROJECT_ID must be set}"

# Space-separated override for a single source; otherwise every enabled source
# in the registry (Firestore) runs.
if [ -n "${WM_SOURCES:-}" ]; then
  SOURCES="$WM_SOURCES"
else
  SOURCES=$(npx tsx pipeline/sources-cli.ts --list-enabled)
fi

echo "sources:$SOURCES"

FAILED=""

# Ingest runs sources concurrently (WM_CONCURRENCY, default 5). Verify and
# publish stay sequential so the snapshot is built from a settled store.
if ! WM_SOURCES="$SOURCES" npx tsx pipeline/job.ts; then
  FAILED="$FAILED ingest"
fi

echo "verify"
if ! npx tsx pipeline/verify.ts --store=firestore --project="$WM_PROJECT_ID"; then
  FAILED="$FAILED verify"
fi

echo "publish"
if ! npx tsx pipeline/publish.ts --upload --store=firestore --project="$WM_PROJECT_ID"; then
  FAILED="$FAILED publish"
fi

if [ -n "$FAILED" ]; then
  echo "failed steps:$FAILED"
  exit 1
fi
