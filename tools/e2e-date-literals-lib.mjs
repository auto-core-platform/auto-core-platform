/**
 * Hard-coded calendar date guard for backend e2e specs (AUT-995).
 *
 * A spec that names a calendar day and later compares it with "now" breaks at UTC midnight —
 * the settlement credit note that broke main CI on 2026-11-15. Main already holds hundreds of
 * those literals, so existing files are frozen in a per-file baseline count that may only shrink.
 */
import fs from 'node:fs'
import path from 'node:path'

export const SKILL_DOC = '.agents/skills/acp-testing/SKILL.md'
export const E2E_DIR = 'apps/core-api/test'
export const BASELINE_FILE = 'tools/e2e-date-literals-baseline.json'
export const CHECK_FILE = 'tools/check-e2e-date-literals.mjs'

/**
 * Specs whose whole scenario lives in a closed fixture period that never meets the live clock
 * and that therefore stay free to name days. Short on purpose: widening this list is a review
 * decision, not a convenience (`compareWithBaseline` skips them entirely).
 */
export const CLOSED_FIXTURE_ALLOWLIST = ['apps/core-api/test/legal-invoicing-credit-notes.e2e-spec.ts']

const SPEC_FILE = /\.e2e-spec\.ts$/
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git'])
const DATE = /\d{4}-\d{2}-\d{2}/g
const QUOTES = new Set(["'", '"', '`'])
const OCCURRENCES_LISTED = 10

/** Clock pins that make a named day harmless for the whole file. */
const FIXTURE_CLOCK = [
  /\buseFakeTimers\s*\([\s\S]{0,80}?\bnow\s*:/,
  /\bsetSystemTime\s*\(/,
  /\bsetLoanerNowForTests\s*\(/,
  /\bconst\s+fixture[A-Za-z0-9_]*(?:Date|Clock)\s*=/,
]

const lineEnd = (source, from) => {
  const newline = source.indexOf('\n', from)
  return newline === -1 ? source.length : newline
}

/** Index just after the string or template that opens at `open`. */
function endOfString(source, open) {
  const quote = source[open]
  let cursor = open + 1
  while (cursor < source.length && source[cursor] !== quote) {
    cursor += source[cursor] === '\\' ? 2 : 1
  }
  return Math.min(cursor + 1, source.length)
}

/** [contentStart, contentEnd) of every string or template literal, with comments skipped. */
function stringSpans(source) {
  const spans = []
  let index = 0
  while (index < source.length) {
    const pair = source.slice(index, index + 2)
    if (pair === '//') {
      index = lineEnd(source, index)
      continue
    }
    if (pair === '/*') {
      const closed = source.indexOf('*/', index + 2)
      index = closed === -1 ? source.length : closed + 2
      continue
    }
    if (QUOTES.has(source[index])) {
      const contentStart = index + 1
      const end = endOfString(source, index)
      spans.push([contentStart, end - 1])
      index = end
      continue
    }
    index += 1
  }
  return spans
}

/** 1-based line of an index, for indexes visited in ascending order. */
function lineCounter(source) {
  let cursor = 0
  let line = 1
  return (index) => {
    while (cursor < index) {
      if (source[cursor] === '\n') line += 1
      cursor += 1
    }
    return line
  }
}

/** Every ISO date inside a string literal, as `{ line, literal }` in source order. */
export function scanSource(source) {
  const lineAt = lineCounter(source)
  const occurrences = []
  for (const [from, to] of stringSpans(source)) {
    for (const match of source.slice(from, to).matchAll(DATE)) {
      occurrences.push({ line: lineAt(from + match.index), literal: match[0] })
    }
  }
  return occurrences
}

export function usesFixtureClock(source) {
  return FIXTURE_CLOCK.some((pattern) => pattern.test(source))
}

function exemptReason(file, source) {
  if (CLOSED_FIXTURE_ALLOWLIST.includes(file)) return 'closed-fixture'
  return usesFixtureClock(source) ? 'fixture-clock' : null
}

/** Every `*.e2e-spec.ts` under apps/core-api/test, as repo-relative paths. */
export function listSpecFiles(rootDir) {
  const found = []
  const walk = (dir, prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const relative = `${prefix}${entry.name}`
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIP_DIRS.has(entry.name)) {
          walk(path.join(dir, entry.name), `${relative}/`)
        }
      } else if (SPEC_FILE.test(entry.name)) {
        found.push(relative)
      }
    }
  }
  const target = path.join(rootDir, E2E_DIR)
  if (fs.existsSync(target)) walk(target, `${E2E_DIR}/`)
  return found.sort()
}

/** Count and exemption of every scanned spec, including the files that hold no literal. */
export function analyzeFiles(rootDir) {
  return listSpecFiles(rootDir).map((file) => {
    const source = fs.readFileSync(path.join(rootDir, file), 'utf8')
    const occurrences = scanSource(source)
    return { file, count: occurrences.length, occurrences, exempt: exemptReason(file, source) !== null }
  })
}

/** @returns {Map<string, number>} baseline file path to allowed literal count */
export function loadBaseline(baselinePath) {
  if (!fs.existsSync(baselinePath)) return new Map()
  const files = JSON.parse(fs.readFileSync(baselinePath, 'utf8')).files ?? {}
  return new Map(Object.entries(files).map(([file, count]) => [file, Number(count)]))
}

/**
 * Ratchets each file against its baseline: more literals than allowed, none at all for a file
 * outside the baseline, or fewer than the baseline still holds — a ratchet may only shrink.
 */
export function compareWithBaseline(files, baseline) {
  const findings = []
  const scanned = new Set()
  for (const file of files) {
    scanned.add(file.file)
    if (file.exempt) continue
    const limit = baseline.get(file.file)
    if (limit === undefined) {
      if (file.count > 0) findings.push({ ...file, type: 'new-file', limit: 0 })
    } else if (file.count !== limit) {
      findings.push({ ...file, type: file.count > limit ? 'over-baseline' : 'under-baseline', limit })
    }
  }
  for (const [file, limit] of baseline) {
    if (!scanned.has(file)) findings.push({ file, count: 0, occurrences: [], type: 'under-baseline', limit })
  }
  return findings.sort((a, b) => a.file.localeCompare(b.file))
}

function describeFinding(finding) {
  if (finding.type === 'under-baseline') {
    return `${finding.file}: ${finding.count} hard-coded date literal(s) left, the baseline still allows ${finding.limit}.`
  }
  const where = finding.type === 'new-file' ? 'the file is not in the baseline' : `the baseline allows ${finding.limit}`
  const listed = finding.occurrences.slice(0, OCCURRENCES_LISTED)
  const lines = [
    `${finding.file}: ${finding.count} hard-coded calendar date literal(s), ${where}.`,
    ...listed.map((hit) => `  ${finding.file}:${hit.line}  '${hit.literal}'`),
  ]
  if (finding.occurrences.length > listed.length) {
    lines.push(`  … and ${finding.occurrences.length - listed.length} more in this file`)
  }
  return lines.join('\n')
}

export function formatFindings(findings) {
  if (findings.length === 0) return ''
  const lines = [
    `${findings.length} backend e2e spec(s) violate the hard-coded date ratchet:`,
    ...findings.map(describeFinding),
    '',
    'New specs derive the day from the record they just created, or pin the whole scenario to one',
    `fixture clock — see ${SKILL_DOC}.`,
    `The committed baseline (${BASELINE_FILE}) may only shrink. When a count went down, run`,
    'npm run e2e-dates:baseline and commit the diff. Raising a count is a deliberate',
    'baseline change that needs review; the check never grows the baseline itself.',
  ]
  return lines.join('\n')
}

/** Baseline entries of a scan: files that hold literals and are not exempt. */
export function baselineEntries(files) {
  return files
    .filter((file) => !file.exempt && file.count > 0)
    .map((file) => [file.file, file.count])
}

/** Baseline JSON: file path to current literal count, exempt and empty files left out. */
export function toBaselineJson(files) {
  const entries = baselineEntries(files).sort((a, b) => a[0].localeCompare(b[0]))
  return `${JSON.stringify({ files: Object.fromEntries(entries) }, null, 2)}\n`
}
