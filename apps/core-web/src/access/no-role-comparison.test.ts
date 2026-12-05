import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = join(__dirname, '..')
const ROLE = "'(?:OWNER|ADMIN|TECH|SALES|DEMO|ACCOUNTING)'"
/** `x === 'OWNER'`, `x !== 'TECH'`, `['OWNER', ...].includes(x)`, `case 'ADMIN':` on a role. */
const ROLE_COMPARISON = new RegExp(
  `(?:[!=]==\\s*${ROLE})|(?:${ROLE}\\s*[!=]==)|(?:\\[\\s*${ROLE}(?:\\s*,\\s*${ROLE})*\\s*\\]\\s*(?:as const\\s*)?\\.includes)|(?:new Set\\(\\[\\s*${ROLE})`,
)

/** Only the adapter (`src/access`) and the e2e session bypass may name roles. */
const ALLOWED = [
  /^access\//,
  /^api\/auth-session\.ts$/,
  /^api\/me-permissions\.ts$/,
  // Not tenant roles: a vehicle party role and a vehicle-stock enum.
  /^pages\/vehicles\/vehicle-party-model\.ts$/,
  /^pages\/vehicle-stock\/VehicleStockReportsPage\.tsx$/,
  // The backend still decides these by role inside the service (customer block, ADR-0034 1c); no catalogue id
  // exists yet. The entries disappear with the ids.
  /^components\/customers\/CustomerBlockEditorSection\.tsx$/,
  /^components\/customers\/CustomerBlockOverrideControl\.tsx$/,
  /^components\/workshop\/use-intake-order-block-override\.ts$/,
  /^pages\/sales\/InvoiceDraftEditPage\.tsx$/,
]

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.|\.generated\./.test(name) ? [path] : []
  })
}

describe('role comparisons', () => {
  it('stay in the access adapter: no other core-web file decides from a role name', () => {
    const offenders = sourceFiles(SRC)
      .map((file) => relative(SRC, file))
      .filter((file) => !ALLOWED.some((pattern) => pattern.test(file)))
      .filter((file) => ROLE_COMPARISON.test(readFileSync(join(SRC, file), 'utf8')))
    expect(offenders).toEqual([])
  })
})
