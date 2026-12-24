#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import {
  buildRegistryModel,
  findStaleArtifacts,
  renderGeneratedArtifacts,
} from './public-error-registry-lib.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..')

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
        `Thrown code ${code} is not client-safe: set "public": true in its entry in apps/core-api/src/common/errors/catalog/ and run: npm run error-codes:generate`,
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

/**
 * All problems of the catalog, the thrown codes and the generated files. Writes nothing.
 * buildRegistryModel throws when the catalog itself is not valid (texts, duplicates, codes missing in the catalog).
 */
function collectErrors(model) {
  const baseline = fs.existsSync(BASELINE_PATH)
    ? loadJson(BASELINE_PATH).codes
    : []
  return [
    ...checkThrownCodesPublic(model, baseline, collectThrownCodes()),
    ...findStaleArtifacts(renderGeneratedArtifacts(model)),
  ]
}

function main() {
  let model
  try {
    model = buildRegistryModel()
  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }

  const errors = collectErrors(model)
  if (errors.length > 0) {
    console.error('error-code i18n check failed:')
    for (const line of errors) {
      console.error(`  - ${line}`)
    }
    process.exit(1)
  }

  console.log(
    `error-code i18n check passed (${Object.keys(model.codes).length} registry codes with DE/EN keys).`,
  )
}

if (process.argv[1] === import.meta.filename) {
  main()
}
