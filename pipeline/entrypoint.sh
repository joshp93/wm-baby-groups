#!/bin/sh
set -u

: "${WM_PROJECT_ID:?WM_PROJECT_ID must be set}"

# Space-separated; defaults to Birmingham only so a new source has to be turned
# on deliberately.
SOURCES="${WM_SOURCES:-birmingham-forward-steps}"

# A single source failing must not stop the others, and must not stop publishing
# what we do have. Failures are collected and turned into a non-zero exit at the
# end, so the job still fails loudly.
FAILED=""

for SOURCE in $SOURCES; do
  echo "ingest: $SOURCE"
  if ! npx tsx pipeline/run.ts --source="$SOURCE" --store=firestore --project="$WM_PROJECT_ID"; then
    echo "ingest failed: $SOURCE"
    FAILED="$FAILED $SOURCE"
  fi
done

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
