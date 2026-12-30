/**
 * Own money rounding guard (AUT-4788).
 *
 * Web and API each have one money calculation (`apps/core-web/src/lib/money.ts`, `apps/core-api/src/invoices`).
 * Existing own roundings are frozen per file in a baseline that may only shrink. Rule and exceptions:
 * docs/internal/03-Component-Specs/money-calculation.md.
 */
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

export const BASELINE_FILE = 'tools/money-rounding-baseline.json'
export const SIDES = { web: 'apps/core-web/src', api: 'apps/core-api/src' }

/** The shared calculation itself defines the functions everyone else must not redefine. */
const SHARED_MODULES = new Set(['apps/core-web/src/lib/money.ts'])

const SOURCE_FILE = /(?<!\.d)\.tsx?$/
const TEST_FILE = /\.(spec|test)\.tsx?$/
const SKIP_DIRS = new Set(['node_modules', 'generated', 'dist', 'coverage'])
/** Every finding names one of these, so other files need no parsing. */
const MAY_ROUND = /round|toFixed|toCents/
const HELPER_NAMES = new Set(['roundMoney', 'roundCents', 'toCents'])
const ARITHMETIC = new Set([
  ts.SyntaxKind.AsteriskToken,
  ts.SyntaxKind.PlusToken,
  ts.SyntaxKind.MinusToken,
  ts.SyntaxKind.SlashToken,
])

export const KINDS = {
  mathRound: 'Math.round(… * 100)',
  toFixed: 'toFixed(2) used for calculating',
  helper: 'own roundMoney / roundCents / toCents',
}

function unwrap(node) {
  let current = node
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current)
  ) {
    current = current.expression
  }
  return current
}

function isNumber(node, value) {
  const inner = unwrap(node)
  return ts.isNumericLiteral(inner) && Number(inner.text) === value
}

function timesHundred(node) {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AsteriskToken &&
    (isNumber(node.left, 100) || isNumber(node.right, 100))
  ) {
    return true
  }
  return ts.forEachChild(node, (child) => timesHundred(child) || undefined) ?? false
}

function isMathRound(node) {
  return (
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.expression.getText() === 'Math' &&
    node.expression.name.text === 'round'
  )
}

/** `(cents / 100).toFixed(2)` only formats whole cents; any other arithmetic rounds a float. */
function isFloatArithmetic(node) {
  const inner = unwrap(node)
  if (!ts.isBinaryExpression(inner) || !ARITHMETIC.has(inner.operatorToken.kind)) return false
  return !(inner.operatorToken.kind === ts.SyntaxKind.SlashToken && isNumber(inner.right, 100))
}

/** `Number(x.toFixed(2))`, `parseFloat(…)` and `+x.toFixed(2)` calculate on with the rounded value. */
function isReadBackAsNumber(node) {
  let parent = node.parent
  while (ts.isParenthesizedExpression(parent)) parent = parent.parent
  if (ts.isPrefixUnaryExpression(parent)) return parent.operator === ts.SyntaxKind.PlusToken
  return ts.isCallExpression(parent) && /^(Number|parseFloat|Number\.parseFloat)$/.test(parent.expression.getText())
}

function isCalculatingToFixed(node) {
  const callee = node.expression
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== 'toFixed') return false
  if (node.arguments.length !== 1 || !isNumber(node.arguments[0], 2)) return false
  return isFloatArithmetic(callee.expression) || isReadBackAsNumber(node)
}

function isFunctionValue(node) {
  return node !== undefined && (ts.isArrowFunction(node) || ts.isFunctionExpression(node))
}

function declaresHelper(node) {
  const named = node.name && ts.isIdentifier(node.name) && HELPER_NAMES.has(node.name.text)
  if (!named) return false
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return true
  return (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) && isFunctionValue(node.initializer)
}

function kindOf(node) {
  if (ts.isCallExpression(node)) {
    if (isMathRound(node)) return node.arguments.some(timesHundred) ? 'mathRound' : null
    return isCalculatingToFixed(node) ? 'toFixed' : null
  }
  return declaresHelper(node) ? 'helper' : null
}

/** Every own rounding in one source file, as `{ kind, line }` in source order. */
export function scanSource(source, fileName = 'file.tsx') {
  if (!MAY_ROUND.test(source)) return []
  const scriptKind = fileName.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.TSX
  const tree = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, scriptKind)
  const hits = []
  const visit = (node) => {
    const kind = kindOf(node)
    if (kind) hits.push({ kind, line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1 })
    ts.forEachChild(node, visit)
  }
  visit(tree)
  return hits
}

function listSources(rootDir, dir) {
  const absolute = path.join(rootDir, dir)
  if (!fs.existsSync(absolute)) return []
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const relative = `${dir}/${entry.name}`
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : listSources(rootDir, relative)
    const scanned = SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name)
    return scanned && !SHARED_MODULES.has(relative) ? [relative] : []
  })
}

/** Files of one side that hold own roundings, with their hits. */
export function analyzeSide(rootDir, side) {
  return listSources(rootDir, SIDES[side])
    .map((file) => ({ file, hits: scanSource(fs.readFileSync(path.join(rootDir, file), 'utf8'), file) }))
    .filter((entry) => entry.hits.length > 0)
}

export function countKinds(hits) {
  const counts = {}
  for (const kind of Object.keys(KINDS)) {
    const count = hits.filter((hit) => hit.kind === kind).length
    if (count > 0) counts[kind] = count
  }
  return counts
}

export function loadBaseline(baselinePath) {
  if (!fs.existsSync(baselinePath)) return {}
  return JSON.parse(fs.readFileSync(baselinePath, 'utf8')).files ?? {}
}

/** Differences between the scan of the given sides and their part of the baseline. */
export function compareWithBaseline(files, baseline, sides) {
  const found = new Map(files.map((entry) => [entry.file, entry.hits]))
  const inScope = (file) => sides.some((side) => file.startsWith(`${SIDES[side]}/`))
  const paths = [...new Set([...found.keys(), ...Object.keys(baseline).filter(inScope)])].sort()
  return paths.flatMap((file) => {
    const hits = found.get(file) ?? []
    const counts = countKinds(hits)
    return Object.keys(KINDS).flatMap((kind) => {
      const count = counts[kind] ?? 0
      const limit = baseline[file]?.[kind] ?? 0
      if (count === limit) return []
      const lines = hits.filter((hit) => hit.kind === kind).map((hit) => hit.line)
      return [{ file, kind, count, limit, lines }]
    })
  })
}

export function formatFindings(findings) {
  const described = findings.map(({ file, kind, count, limit, lines }) =>
    count > limit
      ? `${file}: ${count} x ${KINDS[kind]}, the baseline allows ${limit} (lines ${lines.join(', ')}).`
      : `${file}: ${count} x ${KINDS[kind]} left, the baseline still lists ${limit}.`,
  )
  return [
    'Own money rounding differs from the baseline:',
    ...described,
    '',
    'New code uses the shared money functions (docs/internal/03-Component-Specs/money-calculation.md).',
    'When a count went down, run `npm run money-rounding:baseline` and commit the smaller baseline.',
  ].join('\n')
}

/** Baseline JSON after a scan of the given sides; the other side keeps its entries. */
export function toBaselineJson(files, previous, sides) {
  const inScope = (file) => sides.some((side) => file.startsWith(`${SIDES[side]}/`))
  const entries = [
    ...Object.entries(previous).filter(([file]) => !inScope(file)),
    ...files.map((entry) => [entry.file, countKinds(entry.hits)]),
  ].sort(([a], [b]) => a.localeCompare(b))
  return `${JSON.stringify({ files: Object.fromEntries(entries) }, null, 2)}\n`
}
