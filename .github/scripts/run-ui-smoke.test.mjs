import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve('.github/scripts/run-ui-smoke.sh');
const posix = (path) => process.platform === 'win32' ? `/${path[0].toLowerCase()}${path.slice(2).replaceAll('\\', '/')}` : path;
const bash = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/bash.exe' : 'bash';

function runScenario(failures, options = {}) {
  const { writeLastRun = true } = options;
  const dir = mkdtempSync(join(tmpdir(), 'ci-smoke-'));
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  writeFileSync(
    join(bin, 'npm'),
    `#!/bin/bash
set -e
cmd="$1"
sub="$2"
if [ "$cmd" = "run" ] && { [ "$sub" = "build:e2e" ] || [ "$sub" = "build:pwa" ]; }; then
  bcount=0
  [ ! -f build_count ] || bcount=$(cat build_count)
  echo "$((bcount + 1))" > build_count
  exit 0
fi
if [ "$cmd" = "exec" ] && echo "$*" | grep -q "merge-reports"; then
  mkdir -p apps/core-web/playwright-report
  for blob in apps/core-web/blob-report/*.zip; do
    printf '%s\\n' "\${blob##*/}"
  done > apps/core-web/playwright-report/merged.txt
  exit 0
fi
if [ "$cmd" = "run" ] && { [ "$sub" = "test:e2e:shard" ] || [ "$sub" = "test:e2e:last-failed" ]; }; then
  echo "$sub" >> invocations.log
  count=0
  [ ! -f count ] || count=$(cat count)
  count=$((count + 1))
  echo "$count" > count
  mkdir -p apps/core-web/playwright-report apps/core-web/test-results apps/core-web/blob-report
  rm -f apps/core-web/blob-report/*.zip
  echo "attempt $count" > apps/core-web/playwright-report/result.txt
  echo "blob $count" > "apps/core-web/blob-report/attempt-\${count}.zip"
  if [ "$count" -le "${failures}" ]; then
    if [ "${writeLastRun}" = "true" ]; then
      echo '{"status":"failed","failedTests":["spec-a"]}' > apps/core-web/test-results/.last-run.json
    fi
    exit 1
  fi
  exit 0
fi
echo "unexpected npm call: $*" >&2
exit 2
`,
    { mode: 0o755 },
  );
  writeFileSync(join(bin, 'sleep'), '#!/bin/bash\nexit 0\n', { mode: 0o755 });
  const summary = join(dir, 'summary');
  const result = spawnSync(bash, [posix(script), '1', '4'], {
    cwd: dir,
    encoding: 'utf8',
    timeout: 10000,
    env: {
      ...process.env,
      PATH: [bin, ...(process.platform === 'win32' ? ['C:/Program Files/Git/usr/bin'] : []), process.env.PATH].join(delimiter),
      GITHUB_STEP_SUMMARY: posix(summary),
    },
  });
  const firstReport = join(dir, 'apps/core-web/first-attempt/playwright-report/result.txt');
  const mergedReport = join(dir, 'apps/core-web/playwright-report/merged.txt');
  const invocationsPath = join(dir, 'invocations.log');
  const buildCountPath = join(dir, 'build_count');
  const output = {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    summary: existsSync(summary) ? readFileSync(summary, 'utf8') : '',
    first: existsSync(firstReport) ? readFileSync(firstReport, 'utf8').trim() : null,
    merged: existsSync(mergedReport) ? readFileSync(mergedReport, 'utf8').trim().split('\n') : null,
    blobExists: existsSync(join(dir, 'apps/core-web/blob-report')),
    invocations: existsSync(invocationsPath)
      ? readFileSync(invocationsPath, 'utf8').trim().split('\n')
      : [],
    buildCount: existsSync(buildCountPath) ? Number(readFileSync(buildCountPath, 'utf8').trim()) : 0,
  };
  rmSync(dir, { recursive: true, force: true });
  return output;
}

test('first attempt success builds once, cleans blob-report, and does not warn', () => {
  const result = runScenario(0);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /::warning::/);
  assert.equal(result.first, null);
  assert.equal(result.blobExists, false);
  assert.equal(result.buildCount, 2);
  assert.deepEqual(result.invocations, ['test:e2e:shard']);
});

test('a successful retry uses --last-failed without rebuilding, merges blob reports, and preserves first report', () => {
  const result = runScenario(1, { writeLastRun: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /::warning::/);
  assert.match(result.summary, /retry/i);
  assert.equal(result.first, 'attempt 1');
  assert.deepEqual(result.merged, ['attempt-1.zip', 'attempt-2.zip']);
  assert.equal(result.blobExists, false);
  assert.equal(result.buildCount, 2);
  assert.deepEqual(result.invocations, ['test:e2e:shard', 'test:e2e:last-failed']);
});

test('falls back to full shard retry when .last-run.json is absent', () => {
  const result = runScenario(1, { writeLastRun: false });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.first, 'attempt 1');
  assert.deepEqual(result.merged, ['attempt-1.zip', 'attempt-2.zip']);
  assert.equal(result.buildCount, 2);
  assert.deepEqual(result.invocations, ['test:e2e:shard', 'test:e2e:shard']);
});

test('two failed attempts fail, merge reports, and preserve the first report', () => {
  const result = runScenario(2, { writeLastRun: true });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.first, 'attempt 1');
  assert.deepEqual(result.merged, ['attempt-1.zip', 'attempt-2.zip']);
  assert.deepEqual(result.invocations, ['test:e2e:shard', 'test:e2e:last-failed']);
});
