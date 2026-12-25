import fs from 'node:fs'
import path from 'node:path'
import { interpolationVariables } from './i18n-check-lib.mjs'
import { deTranslationFailsQualityCheck } from './error-de-quality.mjs'

/**
 * The hand-written catalog (apps/core-api/src/common/errors/catalog/*.json) is the only source of API error codes.
 * Everything else is generated from it; the scan of the API source only checks that no code is missing.
 */
const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const CORE_API_SRC = path.join(REPO_ROOT, 'apps/core-api/src')
const LOCALES_ROOT = path.join(REPO_ROOT, 'locales')
const CATALOG_DIR = path.join(CORE_API_SRC, 'common/errors/catalog')
const REGISTRY_PATH = path.join(
  CORE_API_SRC,
  'common/errors/public-error-code-registry.generated.json',
)
const UNLISTED_BASELINE_PATH = path.join(REPO_ROOT, 'tools/error-codes-unlisted-baseline.json')
const WEB_CODES_PATH = path.join(
  REPO_ROOT,
  'apps/core-web/src/api/generated/public-error-codes.ts',
)

function repoPath(filePath) {
  return path.relative(REPO_ROOT, filePath).split(path.sep).join('/')
}

/** @returns {string[]} thrown codes that are knowingly not client-safe yet; the list may only shrink */
export function readUnlistedBaseline() {
  return JSON.parse(fs.readFileSync(UNLISTED_BASELINE_PATH, 'utf8')).codes
}

/** Wire codes that are never user-facing API errors (features, prisma, fixtures). */
const CODE_BLOCKLIST = new Set([
  'P2000',
  'P2002',
  'P2003',
  'P2025',
  'P2034',
  'P2014',
  'P2016',
  'BAD_REQUEST',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'UNAUTHORIZED',
  'ABS',
  'ESP',
  'ISOFIX',
  'BLUETOOTH',
  'NAVIGATION',
  'TOW_BAR',
  'S1',
  'MAIN',
  'TRANSIT',
  'MUC',
  'OP001',
  'TAKEN',
  'NETWORK',
  'EB2ADTS',
  'CHPA',
  'UNIVERSAL',
  'TIMEOUT',
  'STELLANTIS',
  'GRZ',
  'LOT',
  'LIGHTS',
  'BRAKES',
  'TYRES',
  'HORN',
  'QUEUED',
  'EUR',
  'B1',
  'B2',
  'EXT',
  'ARC',
  'BMW',
  'WAUZZZSYNTH000528',
])

/**
 * @typedef {{
 *   en: string,
 *   de: string,
 *   public: boolean,
 *   params?: string[],
 *   nullableParams?: string[],
 *   structuredParams?: string[],
 *   note?: string,
 * }} CatalogEntry
 */

const CODE_PATTERN = /^[A-Z][A-Z0-9_]+$/
const PARAM_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/
const PARAM_FIELDS = ['params', 'nullableParams', 'structuredParams']
const ENTRY_FIELDS = new Set(['en', 'de', 'public', ...PARAM_FIELDS, 'note'])

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFilledString(value) {
  return typeof value === 'string' && value.trim().length > 0
}

/** Entry keys in file order. JSON.parse keeps only the last of two equal keys, so duplicates are read from the text. */
function listEntryKeys(text) {
  return [...text.matchAll(/"([A-Z][A-Z0-9_]+)"\s*:\s*\{/g)].map((match) => match[1])
}

function checkTexts(code, entry) {
  const errors = ['en', 'de']
    .filter((lang) => !isFilledString(entry[lang]))
    .map((lang) => `${code}: "${lang}" text is missing or empty`)
  if (errors.length > 0) return errors

  if (deTranslationFailsQualityCheck(entry.de, entry.en, code)) {
    errors.push(
      `${code}: "de" text fails the quality check (equals "en", reads like English or contains technical text)`,
    )
  }
  const deVars = interpolationVariables(entry.de)
  const enVars = interpolationVariables(entry.en)
  if (deVars.join(',') !== enVars.join(',')) {
    errors.push(`${code}: interpolation mismatch: de=[${deVars}] en=[${enVars}]`)
  }
  return errors
}

function isParamList(value) {
  return (
    Array.isArray(value) &&
    value.every((name) => typeof name === 'string' && PARAM_PATTERN.test(name)) &&
    new Set(value).size === value.length
  )
}

function checkParams(code, entry) {
  const present = PARAM_FIELDS.filter((field) => entry[field] !== undefined)
  const errors = present
    .filter((field) => !isParamList(entry[field]))
    .map((field) => `${code}: "${field}" must be a list of unique field names`)
  if (errors.length > 0) return errors

  const params = entry.params ?? []
  for (const name of entry.nullableParams ?? []) {
    if (!params.includes(name)) errors.push(`${code}: nullable param "${name}" is missing in "params"`)
  }
  if (entry.public === false && present.some((field) => entry[field].length > 0)) {
    errors.push(`${code}: only public codes can forward params, set "public": true or remove them`)
  }
  return errors
}

/**
 * @param {string} code
 * @param {unknown} entry
 * @returns {string[]} problems, empty when the entry is valid
 */
export function validateCatalogEntry(code, entry) {
  if (!CODE_PATTERN.test(code)) return [`${code}: codes are written in UPPER_SNAKE_CASE`]
  if (!isObject(entry)) return [`${code}: entry must be an object`]
  const errors = Object.keys(entry)
    .filter((field) => !ENTRY_FIELDS.has(field))
    .map((field) => `${code}: unknown field "${field}"`)
  if (typeof entry.public !== 'boolean') errors.push(`${code}: "public" must be true or false`)
  if (entry.note !== undefined && !isFilledString(entry.note)) errors.push(`${code}: "note" must be a text`)
  return [...errors, ...checkTexts(code, entry), ...checkParams(code, entry)]
}

function parseCatalogFile(filePath) {
  const text = fs.readFileSync(filePath, 'utf8')
  const parsed = JSON.parse(text)
  if (!isObject(parsed)) throw new Error('the file must contain one object')
  return { parsed, keys: listEntryKeys(text) }
}

/**
 * Reads and validates every catalog file.
 * @param {string} [catalogDir]
 * @returns {{ entries: Map<string, CatalogEntry>, errors: string[] }}
 */
export function loadCatalog(catalogDir = CATALOG_DIR) {
  const entries = new Map()
  const fileOfCode = new Map()
  const errors = []
  const names = fs.readdirSync(catalogDir).filter((name) => name.endsWith('.json')).sort()

  for (const name of names) {
    const file = repoPath(path.join(catalogDir, name))
    let content
    try {
      content = parseCatalogFile(path.join(catalogDir, name))
    } catch (error) {
      errors.push(`${file}: ${error.message}`)
      continue
    }
    for (const code of content.keys) {
      const first = fileOfCode.get(code)
      if (first) errors.push(`${file}: duplicate code ${code} (already in ${first})`)
      else fileOfCode.set(code, file)
    }
    for (const [code, entry] of Object.entries(content.parsed)) {
      errors.push(...validateCatalogEntry(code, entry).map((problem) => `${file}: ${problem}`))
      if (!entries.has(code)) entries.set(code, entry)
    }
  }
  return { entries, errors }
}

/**
 * @param {string} dir
 * @returns {string[]} TypeScript files without tests
 */
function listSourceFiles(dir) {
  const out = []
  const walk = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue
        walk(full)
        continue
      }
      if (!entry.name.endsWith('.ts')) continue
      if (/\.(spec|test|e2e-spec)\.ts$/.test(entry.name)) continue
      out.push(full)
    }
  }
  walk(dir)
  return out.sort()
}

/**
 * @param {string} src
 * @returns {string[]}
 */
function extractErrorCodeObjectValues(src) {
  const values = []
  for (const block of src.matchAll(
    /export const [A-Z0-9_]+_(?:ERROR|ROW_ISSUE)_CODES\s*=\s*\{([\s\S]*?)\}\s+as const/g,
  )) {
    for (const m of block[1].matchAll(/:\s*'([A-Z][A-Z0-9_]+)'/g)) {
      values.push(m[1])
    }
  }
  for (const block of src.matchAll(
    /export const [A-Z0-9_]+_BLOCKER_CODES\s*=\s*\[([\s\S]*?)\]\s+as const/g,
  )) {
    for (const m of block[1].matchAll(/'([A-Z][A-Z0-9_]+)'/g)) {
      values.push(m[1])
    }
  }
  for (const m of src.matchAll(
    /export const [A-Z0-9_]+_CODE\s*=\s*'([A-Z][A-Z0-9_]+)'/g,
  )) {
    values.push(m[1])
  }
  return values
}

/**
 * @param {string} block
 * @returns {{ code: string, message: string } | null}
 */
function readCodeMessageFromObjectBlock(block) {
  const codeMatch = block.match(
    /code:\s*(?:[A-Z0-9_]+\.)?['"]([A-Z][A-Z0-9_]+)['"]/,
  )
  const messageMatch = block.match(/message:\s*['"]([^'"]+)['"]/)
  if (!codeMatch || !messageMatch) {
    return null
  }
  return { code: codeMatch[1], message: messageMatch[1] }
}

/**
 * Pair wire codes with messages only inside the same object literal (no cross-object scan).
 * @param {string} src
 * @returns {Map<string, string>}
 */
export function extractCodeMessagePairs(src) {
  const pairs = new Map()

  for (const m of src.matchAll(
    /\{\s*code:\s*(?:[A-Z0-9_]+\.)?['"]([A-Z][A-Z0-9_]+)['"]\s*,\s*message:\s*['"]([^'"]+)['"]\s*\}/g,
  )) {
    if (!pairs.has(m[1])) pairs.set(m[1], m[2])
  }
  for (const m of src.matchAll(
    /\{\s*message:\s*['"]([^'"]+)['"]\s*,\s*code:\s*(?:[A-Z0-9_]+\.)?['"]([A-Z][A-Z0-9_]+)['"]\s*\}/g,
  )) {
    if (!pairs.has(m[2])) pairs.set(m[2], m[1])
  }

  for (const m of src.matchAll(/throw\s+new\s+\w*Exception\(\s*\{([\s\S]*?)\}\s*,/g)) {
    const parsed = readCodeMessageFromObjectBlock(m[1])
    if (parsed && !pairs.has(parsed.code)) {
      pairs.set(parsed.code, parsed.message)
    }
  }

  const forwardCode =
    /code:\s*(?:[A-Z0-9_]+\.)?['"]([A-Z][A-Z0-9_]+)['"][\s\S]{0,200}?message:\s*['"]([^'"]+)['"]/g
  for (const m of src.matchAll(forwardCode)) {
    if (!pairs.has(m[1])) pairs.set(m[1], m[2])
  }
  const forwardMessage =
    /message:\s*['"]([^'"]+)['"][\s\S]{0,200}?code:\s*(?:[A-Z0-9_]+\.)?['"]([A-Z][A-Z0-9_]+)['"]/g
  for (const m of src.matchAll(forwardMessage)) {
    if (!pairs.has(m[2])) pairs.set(m[2], m[1])
  }

  return pairs
}

function sourceCodes(src, pairs) {
  return [
    ...extractErrorCodeObjectValues(src),
    ...[...pairs.keys()].filter((code) => code.includes('_') || code.length >= 10),
    ...[...src.matchAll(/code:\s*'([A-Z][A-Z0-9_]+)'/g)].map((m) => m[1]).filter((code) => code.includes('_')),
  ].filter((code) => !CODE_BLOCKLIST.has(code))
}

function readSources(sourceDir) {
  return listSourceFiles(sourceDir).map((filePath) => ({
    file: repoPath(filePath),
    src: fs.readFileSync(filePath, 'utf8'),
  }))
}

const THROWN_EXCEPTION =
  /new\s+(?:BadRequest|Unauthorized|Forbidden|NotFound|Conflict|UnprocessableEntity|Http|Gone|PayloadTooLarge|ServiceUnavailable|NotAcceptable)Exception\(\s*\{([^}]{0,600})/g
const THROWN_CODE = /\bcode:\s*(?:'([A-Z][A-Z0-9_]+)'|([A-Z][A-Z0-9_]+)\b)/

function readCodeConstants(src) {
  return [...src.matchAll(/^(export )?const ([A-Z][A-Z0-9_]+)\s*=\s*'([A-Z][A-Z0-9_]+)'/gm)].map(
    ([, exported, name, code]) => ({ exported: Boolean(exported), name, code }),
  )
}

function scanThrownCodes(sources) {
  const constantsOf = new Map(sources.map(({ file, src }) => [file, readCodeConstants(src)]))
  const exportedCodes = new Map(
    [...constantsOf.values()].flat().filter(({ exported }) => exported).map(({ name, code }) => [name, code]),
  )
  const thrown = new Map()
  for (const { file, src } of sources) {
    const localCodes = new Map(constantsOf.get(file).map(({ name, code }) => [name, code]))
    for (const [, body] of src.matchAll(THROWN_EXCEPTION)) {
      const [, literal, constant] = body.match(THROWN_CODE) ?? []
      const code = literal ?? localCodes.get(constant) ?? exportedCodes.get(constant)
      if (!code) continue
      const known = thrown.get(code) ?? { file }
      known.message ??= body.match(/\bmessage:\s*(['"])(.+?)\1/)?.[2]
      thrown.set(code, known)
    }
  }
  return thrown
}

/**
 * Domain codes passed as `code:` (literal or constant) to a Nest HTTP exception, with the first file and message found.
 * @param {string} [sourceDir]
 * @returns {Map<string, { file: string, message?: string }>}
 */
export function collectThrownCodes(sourceDir = CORE_API_SRC) {
  return scanThrownCodes(readSources(sourceDir))
}

/**
 * Error codes defined or thrown in the API source, with the first file and message found.
 * @param {string} [sourceDir]
 * @returns {Map<string, { file: string, message?: string }>}
 */
export function scanSourceCodes(sourceDir = CORE_API_SRC) {
  const sources = readSources(sourceDir)
  const found = new Map()
  for (const { file, src } of sources) {
    const pairs = extractCodeMessagePairs(src)
    for (const code of sourceCodes(src, pairs)) {
      const known = found.get(code) ?? { file }
      known.message ??= pairs.get(code)
      found.set(code, known)
    }
  }
  // A few baselined codes have no catalog entry yet; they are skipped only when nothing but a throw reveals them.
  const baseline = new Set(readUnlistedBaseline())
  for (const [code, source] of scanThrownCodes(sources)) {
    if (!found.has(code) && !baseline.has(code)) found.set(code, source)
  }
  return found
}

/**
 * @param {ReadonlyMap<string, unknown>} entries
 * @param {Map<string, { file: string, message?: string }>} scanned
 * @param {string} [catalogDir]
 * @returns {string[]}
 */
export function findCodesMissingInCatalog(entries, scanned, catalogDir = CATALOG_DIR) {
  return [...scanned]
    .filter(([code]) => !entries.has(code))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([code, { file, message }]) => {
      const entry = JSON.stringify({ en: message ?? '', de: '', public: true }, null, 2)
      const indented = `"${code}": ${entry}`.replaceAll('\n', '\n      ')
      return `${code} (${file}) is missing in the error code catalog. Add it to the file of its module in ${repoPath(catalogDir)}/ and fill in both texts:\n      ${indented}`
    })
}

/**
 * @param {{ catalogDir?: string, sourceDir?: string }} [dirs]
 * @returns {{
 *   codes: Record<string, { public: boolean, params: string[], nullableParams?: string[], structuredParams?: string[] }>,
 *   messages: { en: Map<string, string>, de: Map<string, string> },
 * }}
 */
export function buildRegistryModel({ catalogDir = CATALOG_DIR, sourceDir = CORE_API_SRC } = {}) {
  const { entries, errors } = loadCatalog(catalogDir)
  errors.push(...findCodesMissingInCatalog(entries, scanSourceCodes(sourceDir), catalogDir))
  if (errors.length > 0) {
    throw new Error(`Error code catalog is not valid:\n${errors.map((line) => `  - ${line}`).join('\n')}`)
  }

  const codes = {}
  const messages = { en: new Map(), de: new Map() }
  for (const code of [...entries.keys()].sort()) {
    const { en, de, public: isPublic, params = [], nullableParams, structuredParams } = entries.get(code)
    // JSON.stringify leaves out the optional lists that are undefined.
    codes[code] = { public: isPublic, params, nullableParams, structuredParams }
    messages.en.set(code, en)
    messages.de.set(code, de)
  }
  return { codes, messages }
}

function renderRegistry(model) {
  return `${JSON.stringify({ version: 1, codes: model.codes }, null, 2)}\n`
}

function renderWebCodes(model) {
  const publicCodes = Object.entries(model.codes)
    .filter(([, meta]) => meta.public)
    .map(([code]) => code)
    .sort()
  const paramsEntries = Object.entries(model.codes)
    .filter(([, meta]) => meta.params.length > 0)
    .sort(([a], [b]) => a.localeCompare(b, 'en'))

  return `/* eslint-disable */
// Generated by tools/generate-public-error-registry.mjs — do not edit.
export const PUBLIC_API_ERROR_CODES = ${JSON.stringify(publicCodes, null, 2)} as const
export type PublicApiErrorCode = (typeof PUBLIC_API_ERROR_CODES)[number]
export const PUBLIC_API_ERROR_CODE_PARAMS: Partial<Record<PublicApiErrorCode, readonly string[]>> = {
${paramsEntries.map(([code, meta]) => `  ${code}: ${JSON.stringify(meta.params)},`).join('\n')}
}
`
}

/** Only `codes` is generated; the other keys of errors.json stay hand-written. */
function renderLocale(model, lang, filePath) {
  const existing = JSON.parse(fs.readFileSync(filePath, 'utf8'))
  const next = { ...existing, codes: Object.fromEntries(model.messages[lang]) }
  return `${JSON.stringify(next, null, 2)}\n`
}

/**
 * @param {ReturnType<typeof buildRegistryModel>} model
 * @returns {{ path: string, content: string }[]} every generated file with its expected content
 */
export function renderGeneratedArtifacts(model) {
  return [
    { path: REGISTRY_PATH, content: renderRegistry(model) },
    { path: WEB_CODES_PATH, content: renderWebCodes(model) },
    ...['de', 'en'].map((lang) => {
      const filePath = path.join(LOCALES_ROOT, lang, 'errors.json')
      return { path: filePath, content: renderLocale(model, lang, filePath) }
    }),
  ]
}

function readNormalized(filePath) {
  // A Windows checkout may have CRLF line ends.
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8').replaceAll('\r\n', '\n') : undefined
}

/**
 * Compares in memory and writes nothing.
 * @param {{ path: string, content: string }[]} artifacts
 * @returns {string[]}
 */
export function findStaleArtifacts(artifacts) {
  return artifacts
    .filter((artifact) => readNormalized(artifact.path) !== artifact.content)
    .map(
      (artifact) =>
        `${repoPath(artifact.path)} is not up to date with ${repoPath(CATALOG_DIR)}/. Run: npm run error-codes:generate`,
    )
}

export function runRegistryGeneration() {
  const model = buildRegistryModel()
  const artifacts = renderGeneratedArtifacts(model)
  for (const artifact of artifacts) {
    fs.writeFileSync(artifact.path, artifact.content)
  }
  const metas = Object.values(model.codes)
  return {
    files: artifacts.map((artifact) => repoPath(artifact.path)),
    codeCount: metas.length,
    publicCount: metas.filter((meta) => meta.public).length,
  }
}
