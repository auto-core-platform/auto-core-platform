#!/usr/bin/env node
import {
  buildRegistryModel,
  collectThrownCodes,
  findStaleArtifacts,
  readUnlistedBaseline,
  renderGeneratedArtifacts,
} from './public-error-registry-lib.mjs'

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
  const thrown = [...collectThrownCodes().keys()].sort()
  return [
    ...checkThrownCodesPublic(model, readUnlistedBaseline(), thrown),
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
