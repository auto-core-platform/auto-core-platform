import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const adrDirectory = new URL('../../docs/internal/01-ADR/', import.meta.url)
const docsDirectory = new URL('../../docs/', import.meta.url)
const accountingAdr = '2026-09-20-legal-invoicing-and-accounting-export.md'
const bankReconciliationAdr = '2026-11-18-bank-reconciliation.md'
const savedViewsAdr = '2026-11-09-server-side-saved-views.md'
const savedViewsTenantRowMarker = '`saved_views` (TENANT)'

function readAdr(fileName) {
  return readFileSync(new URL(fileName, adrDirectory), 'utf8')
}

function readDocs(fileName) {
  return readFileSync(new URL(fileName, docsDirectory), 'utf8')
}

function linksTo(markdown, fileName) {
  const links = markdown.matchAll(/\]\((?:\.\/)?([^\s)#]+)(?:#[^\s)]+)?\)/g)
  return Array.from(links).some(([, target]) => target === fileName)
}

test('the ADR index links to bank reconciliation in its ADR-0040 row', () => {
  const row = readAdr('README.md')
    .split(/\r?\n/)
    .find((line) => /^\|\s*ADR-0040\s*\|/.test(line))
  assert.ok(
    row && linksTo(row, bankReconciliationAdr),
    `README.md must link to ${bankReconciliationAdr} in the ADR-0040 row`,
  )
})

test('the accounting and bank reconciliation ADRs link to each other', () => {
  const directions = [
    [accountingAdr, bankReconciliationAdr],
    [bankReconciliationAdr, accountingAdr],
  ]
  for (const [source, target] of directions) {
    assert.ok(linksTo(readAdr(source), target), `${source} must link to ${target}`)
  }
})

// Returns a single table row (markdown line) that contains `marker`.
function tableRow(markdown, marker) {
  return markdown.split(/\r?\n/).find((line) => line.includes(marker))
}

// Returns a numbered ADR item (e.g. section "16"): the line starting with
// "16. " plus any indented continuation lines that belong to the same item.
function adrItem(markdown, number) {
  const lines = markdown.split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith(`${number}. `))
  if (start === -1) return undefined
  const collected = [lines[start]]
  for (let i = start + 1; i < lines.length; i += 1) {
    if (!/^\s+\S/.test(lines[i])) break
    collected.push(lines[i])
  }
  return collected.join('\n')
}

// True when some clause of `text` states that unshare returns 403 while the
// row owner is inactive. Markdown bold markers are stripped and the text is
// split into clauses so that unshare, 403, the owner, and inactivity must all
// sit in the same statement (not merely somewhere in the document).
function statesUnshare403WhileOwnerInactive(text) {
  return text
    .replace(/\*\*/g, '')
    .split(/[.;:\u2014\u2013\n]/)
    .some((clause) => {
      const lower = clause.toLowerCase()
      return (
        /\bunshare\b/.test(lower) &&
        /\b403\b/.test(lower) &&
        /\binactive\b/.test(lower) &&
        /\bowner\b/.test(lower)
      )
    })
}

test('the saved_views TENANT row in the deletion policy states unshare returns 403 while the owner is inactive', () => {
  const row = tableRow(readDocs('deletion-policy.md'), savedViewsTenantRowMarker)
  assert.ok(
    row,
    `docs/deletion-policy.md must contain a ${savedViewsTenantRowMarker} row`,
  )
  assert.ok(
    statesUnshare403WhileOwnerInactive(row),
    'the saved_views (TENANT) row must state that unshare returns 403 while the row owner is inactive',
  )
})

test('the saved_views TENANT row and ADR-0039 §16 both state unshare returns 403 while the owner is inactive', () => {
  const row = tableRow(readDocs('deletion-policy.md'), savedViewsTenantRowMarker)
  assert.ok(
    row,
    `docs/deletion-policy.md must contain a ${savedViewsTenantRowMarker} row`,
  )
  const section16 = adrItem(readAdr(savedViewsAdr), '16')
  assert.ok(section16, `ADR-0039 (${savedViewsAdr}) must define item 16`)
  assert.ok(
    statesUnshare403WhileOwnerInactive(row),
    'the saved_views (TENANT) row must state 403 while the row owner is inactive',
  )
  assert.ok(
    statesUnshare403WhileOwnerInactive(section16),
    'ADR-0039 §16 must state 403 while the owner is inactive',
  )
})
