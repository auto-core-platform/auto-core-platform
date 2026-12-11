#!/usr/bin/env node
// Guards the golden-path tags of the Playwright UI suite. See tools/golden-tags-lib.mjs.
// Usage: node tools/check-golden-tags.mjs [--report <playwright --list json>]
// Without --report it lists the suite itself (`playwright test --list`, no browser or web server needed).
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkGoldenTags, listTaggedTests } from './golden-tags-lib.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webRoot = path.join(repoRoot, 'apps/core-web')
const baselinePath = path.join(repoRoot, 'tools/golden-tags-baseline.json')

async function loadListing(argv) {
  const reportIndex = argv.indexOf('--report')
  if (reportIndex !== -1) {
    return JSON.parse(readFileSync(argv[reportIndex + 1], 'utf8'))
  }
  const { UI_SMOKE_PROJECTS } = await import('../apps/core-web/scripts/run-e2e-sharded.mjs')
  const cli = path.join(repoRoot, 'node_modules/@playwright/test/cli.js')
  const result = spawnSync(process.execPath, [cli, 'test', '--list', '--reporter=json', ...UI_SMOKE_PROJECTS], {
    cwd: webRoot,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    // The JSON goes to stdout; keep CI reporters (blob, html) out of a listing.
    env: { ...process.env, CI: '' },
  })
  if (result.status !== 0) {
    process.stderr.write(result.stderr)
    throw new Error(`playwright test --list failed with status ${result.status}`)
  }
  return JSON.parse(result.stdout)
}

const report = await loadListing(process.argv.slice(2))
if (report.errors?.length) {
  for (const error of report.errors) console.error(`::error::${error.message ?? JSON.stringify(error)}`)
  process.exit(1)
}
const { UI_SMOKE_PROJECTS } = await import('../apps/core-web/scripts/run-e2e-sharded.mjs')
const projects = UI_SMOKE_PROJECTS.map((flag) => flag.replace('--project=', ''))
const baseline = JSON.parse(readFileSync(baselinePath, 'utf8'))
const { errors, notes, counts, selectedCount } = checkGoldenTags(listTaggedTests(report), baseline, projects)

console.log(`Pull-request Playwright selection (@golden-*, @smoke): ${selectedCount} tests.`)
for (const [tag, count] of Object.entries(counts)) console.log(`  ${tag}: ${count}`)
for (const note of notes) console.log(`::notice::${note}`)
for (const error of errors) console.error(`::error::${error}`)
process.exit(errors.length > 0 ? 1 : 0)
