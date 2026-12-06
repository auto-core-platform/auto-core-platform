#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { collectLeafKeys, interpolationVariables } from './i18n-check-lib.mjs'
import { deTranslationFailsQualityCheck } from './error-de-quality.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')
const REGISTRY_PATH = path.join(
  REPO_ROOT,
  'apps/core-api/src/common/errors/public-error-code-registry.generated.json',
)

function loadJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

const CORE_API_SRC = path.join(REPO_ROOT, 'apps/core-api/src')
const BASELINE_PATH = path.join(
  REPO_ROOT,
  'tools/error-codes-unlisted-baseline.json',
)
const THROWN_EXCEPTION =
  /new\s+(?:BadRequest|Unauthorized|Forbidden|NotFound|Conflict|UnprocessableEntity|Http|Gone|PayloadTooLarge|ServiceUnavailable|NotAcceptable)Exception\(\s*\{([^}]{0,600})/g

function listSourceFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      listSourceFiles(full, out)
    } else if (
      entry.name.endsWith('.ts') &&
      !/\.(spec|test|e2e-spec)\.ts$/.test(entry.name)
    ) {
      out.push(full)
    }
  }
  return out
}

/** Domain codes passed as `code:` (literal or exported constant) to a Nest HTTP exception in apps/core-api/src. */
export function collectThrownCodes() {
  const files = listSourceFiles(CORE_API_SRC)
  const sources = files.map((file) => fs.readFileSync(file, 'utf8'))
  const constants = new Map()
  for (const src of sources) {
    for (const m of src.matchAll(
      /export const ([A-Z][A-Z0-9_]+)\s*=\s*'([A-Z][A-Z0-9_]+)'/g,
    )) {
      constants.set(m[1], m[2])
    }
  }
  const thrown = new Set()
  for (const src of sources) {
    for (const m of src.matchAll(THROWN_EXCEPTION)) {
      const c = m[1].match(
        /\bcode:\s*(?:'([A-Z][A-Z0-9_]+)'|([A-Z][A-Z0-9_]+)\b)/,
      )
      const code = c ? (c[1] ?? constants.get(c[2])) : undefined
      if (code) thrown.add(code)
    }
  }
  return [...thrown].sort()
}

/**
 * A thrown domain code that is not a public wire code reaches clients as HTTP_<status> (AUT-1101, AUT-1995).
 * The baseline lists today's gaps; it may only shrink.
 */
export function checkThrownCodesPublic(registry, baseline, thrown) {
  const errors = []
  const baselineSet = new Set(baseline)
  const unlisted = thrown.filter((code) => !registry.codes?.[code]?.public)
  for (const code of unlisted) {
    if (!baselineSet.has(code)) {
      errors.push(
        `Thrown code ${code} is not client-safe: add it to CLIENT_SAFE_HTTP_ERROR_CODES (client-safe-http-error-codes.ts) and run error-codes:generate`,
      )
    }
  }
  const unlistedSet = new Set(unlisted)
  for (const code of baseline) {
    if (!unlistedSet.has(code)) {
      errors.push(
        `Stale entry ${code} in tools/error-codes-unlisted-baseline.json: remove it (the baseline only shrinks)`,
      )
    }
  }
  return errors
}

function main() {
  if (!fs.existsSync(REGISTRY_PATH)) {
    console.error(
      'Missing registry. Run: npm run error-codes:generate',
    )
    process.exit(1)
  }

  const registry = loadJson(REGISTRY_PATH)
  const de = loadJson(path.join(REPO_ROOT, 'locales/de/errors.json'))
  const en = loadJson(path.join(REPO_ROOT, 'locales/en/errors.json'))

  const errors = []
  const registryCodes = Object.keys(registry.codes ?? {}).sort()

  for (const code of registryCodes) {
    const deText = de.codes?.[code]
    const enText = en.codes?.[code]
    if (typeof deText !== 'string' || deText.trim().length === 0) {
      errors.push(`Missing DE translation for code ${code}`)
    }
    if (typeof enText !== 'string' || enText.trim().length === 0) {
      errors.push(`Missing EN translation for code ${code}`)
    }
    if (deText && enText) {
      if (deTranslationFailsQualityCheck(deText, enText, code)) {
        errors.push(
          `DE translation quality check failed for ${code}`,
        )
      }
      const deVars = interpolationVariables(deText)
      const enVars = interpolationVariables(enText)
      if (deVars.join(',') !== enVars.join(',')) {
        errors.push(
          `Interpolation mismatch for ${code}: de=[${deVars}] en=[${enVars}]`,
        )
      }
    }
  }

  const baseline = fs.existsSync(BASELINE_PATH)
    ? loadJson(BASELINE_PATH).codes
    : []
  errors.push(
    ...checkThrownCodesPublic(registry, baseline, collectThrownCodes()),
  )

  const deOnly = Object.keys(de.codes ?? {}).filter((c) => !registry.codes[c])
  const enOnly = Object.keys(en.codes ?? {}).filter((c) => !registry.codes[c])
  for (const orphan of deOnly) {
    errors.push(`Orphan DE errors.codes.${orphan} (not in registry)`)
  }
  for (const orphan of enOnly) {
    errors.push(`Orphan EN errors.codes.${orphan} (not in registry)`)
  }

  const deLeaf = new Set(collectLeafKeys(de.codes ?? {}))
  const enLeaf = new Set(collectLeafKeys(en.codes ?? {}))
  for (const key of deLeaf) {
    if (!enLeaf.has(key)) {
      errors.push(`DE errors.codes.${key} missing in EN`)
    }
  }
  for (const key of enLeaf) {
    if (!deLeaf.has(key)) {
      errors.push(`EN errors.codes.${key} missing in DE`)
    }
  }

  if (errors.length > 0) {
    console.error('error-code i18n check failed:')
    for (const line of errors) {
      console.error(`  - ${line}`)
    }
    process.exit(1)
  }

  console.log(
    `error-code i18n check passed (${registryCodes.length} registry codes with DE/EN keys).`,
  )
}

if (process.argv[1] === import.meta.filename) {
  main()
}
