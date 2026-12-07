#!/usr/bin/env bash
set -euo pipefail

npm run build:e2e --workspace=core-web
npm run build:pwa --workspace=core-web

if PLAYWRIGHT_BLOB_FILE=attempt-1.zip npm run test:e2e:shard --workspace=core-web -- "$1" "$2"; then
  rm -rf apps/core-web/blob-report
  exit 0
fi

mkdir -p apps/core-web/first-attempt
for path in playwright-report test-results; do
  if [ -e "apps/core-web/$path" ]; then
    mv "apps/core-web/$path" apps/core-web/first-attempt/
  fi
done

echo "::warning::UI smoke shard $1/$2 failed on the first attempt; retrying."
echo "UI smoke shard $1/$2 required a retry. First-attempt artifacts are in the Playwright report." >> "$GITHUB_STEP_SUMMARY"
sleep 3

last_run_file="apps/core-web/first-attempt/test-results/.last-run.json"
has_failed_tests=false
if [ -f "$last_run_file" ] && node -e '
  const fs = require("node:fs");
  try {
    const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    process.exit(Array.isArray(data.failedTests) && data.failedTests.length > 0 ? 0 : 1);
  } catch {
    process.exit(1);
  }
' "$last_run_file"; then
  has_failed_tests=true
fi

retry_status=0
if [ "$has_failed_tests" = true ]; then
  mkdir -p apps/core-web/test-results
  cp "$last_run_file" apps/core-web/test-results/.last-run.json
  PLAYWRIGHT_BLOB_FILE=attempt-2.zip npm run test:e2e:last-failed --workspace=core-web || retry_status=$?
else
  PLAYWRIGHT_BLOB_FILE=attempt-2.zip npm run test:e2e:shard --workspace=core-web -- "$1" "$2" || retry_status=$?
fi

if [ -d apps/core-web/blob-report ] && compgen -G "apps/core-web/blob-report/*.zip" >/dev/null; then
  PLAYWRIGHT_HTML_OPEN=never npm exec --workspace=core-web -- playwright merge-reports --reporter=html blob-report || true
  rm -rf apps/core-web/blob-report
fi

exit "$retry_status"
