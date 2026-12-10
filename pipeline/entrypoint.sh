#!/bin/sh
set -eu

: "${WM_PROJECT_ID:?WM_PROJECT_ID must be set}"
SOURCE="${WM_SOURCE:-birmingham-forward-steps}"

echo "ingest: $SOURCE"
npx tsx pipeline/run.ts --source="$SOURCE" --store=firestore --project="$WM_PROJECT_ID"

echo "verify"
npx tsx pipeline/verify.ts --store=firestore --project="$WM_PROJECT_ID"

echo "publish"
npx tsx pipeline/publish.ts --upload --store=firestore --project="$WM_PROJECT_ID"
