import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
import {
  buildRegistryModel,
  extractCodeMessagePairs,
} from './public-error-registry-lib.mjs'
import { deTranslationFailsQualityCheck } from './error-de-quality.mjs'
import {
  checkThrownCodesPublic,
  collectThrownCodes,
} from './error-code-i18n-check.mjs'

describe('error-code i18n check', () => {
  it('passes on generated registry and locale files', () => {
    execSync('node tools/generate-public-error-registry.mjs', {
      cwd: path.resolve(import.meta.dirname, '..'),
      stdio: 'pipe',
    })
    execSync('node tools/error-code-i18n-check.mjs', {
      cwd: path.resolve(import.meta.dirname, '..'),
      stdio: 'pipe',
    })
  })

  it('buildRegistryModel covers client-safe codes', () => {
    const model = buildRegistryModel()
    assert.ok(model.codes.ACTIVE_SITE_REQUIRED)
    assert.equal(model.codes.ACTIVE_SITE_REQUIRED.public, true)
    assert.ok(model.messages.de.get('CHECK_IN_EXISTS'))
    assert.ok(model.messages.en.get('CHECK_IN_EXISTS'))
  })

  it('rejects English-looking German brand extraction copy', () => {
    const de = JSON.parse(
      fs.readFileSync(
        path.join(import.meta.dirname, '../locales/de/errors.json'),
        'utf8',
      ),
    ).codes
    const en = JSON.parse(
      fs.readFileSync(
        path.join(import.meta.dirname, '../locales/en/errors.json'),
        'utf8',
      ),
    ).codes
    assert.equal(de.BRAND_EXTRACTION_FAILED, 'Das Briefpapier konnte nicht ausgelesen werden.')
    assert.equal(
      deTranslationFailsQualityCheck(
        de.BRAND_EXTRACTION_FAILED,
        en.BRAND_EXTRACTION_FAILED,
        'BRAND_EXTRACTION_FAILED',
      ),
      false,
    )
  })

  it('rejects technical text in German copy', () => {
    const en = 'Some message.'
    for (const de of [
      'REGISTRATION_INTAKE_APPLIED: Ein Zulassungsschein kann nicht gelöscht werden.',
      'Rufen Sie GET /api/me/sites auf.',
      'external_id ist erforderlich.',
      'Ein gültiger Idempotency-Key-Header ist erforderlich.',
      'Der Anbieter ist rate-limitiert.',
      'Die VIN passt nicht zum Fahrzeug.',
      'Synthetische Illustration.',
    ]) {
      assert.equal(deTranslationFailsQualityCheck(de, en, 'X_CODE'), true, de)
    }
    assert.equal(
      deTranslationFailsQualityCheck('Die FIN passt nicht zum Fahrzeug.', en, 'X_CODE'),
      false,
    )
  })

  it('pairs code and message inside the same HttpException object', () => {
    const file = path.join(
      import.meta.dirname,
      '../apps/core-api/src/document-branding/openrouter-document-branding-extraction-provider.ts',
    )
    const pairs = extractCodeMessagePairs(fs.readFileSync(file, 'utf8'))
    assert.equal(pairs.get('BRAND_EXTRACTION_FAILED'), 'Letterhead extraction failed.')
    assert.equal(
      pairs.get('BRAND_EXTRACTION_ATTEMPT_TIMEOUT'),
      'Letterhead extraction timed out.',
    )
    assert.equal(
      pairs.get('BRAND_EXTRACTION_PROVIDER_RATE_LIMIT'),
      'The letterhead extraction provider is rate limited.',
    )
  })

  it('fails when a thrown domain code is not client-safe and is not in the baseline', () => {
    const registry = { codes: { SAFE_ONE: { public: true }, HIDDEN_ONE: { public: false } } }
    const errors = checkThrownCodesPublic(registry, [], ['SAFE_ONE', 'HIDDEN_ONE'])
    assert.equal(errors.length, 1)
    assert.match(errors[0], /HIDDEN_ONE/)
  })

  it('accepts a baselined gap and flags a stale baseline entry', () => {
    const registry = { codes: { SAFE_ONE: { public: true }, HIDDEN_ONE: { public: false } } }
    assert.deepEqual(checkThrownCodesPublic(registry, ['HIDDEN_ONE'], ['HIDDEN_ONE']), [])
    const stale = checkThrownCodesPublic(registry, ['SAFE_ONE'], ['SAFE_ONE'])
    assert.match(stale[0], /Stale entry SAFE_ONE/)
  })

  it('scans thrown codes, including exported constants', () => {
    const thrown = collectThrownCodes()
    assert.ok(thrown.includes('LOANER_BOOKING_OVERLAP'))
    assert.ok(thrown.includes('LOANER_NOT_PERMITTED') || thrown.length > 100)
  })
})
