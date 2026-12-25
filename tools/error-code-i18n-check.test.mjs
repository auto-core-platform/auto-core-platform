import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
import {
  buildRegistryModel,
  collectThrownCodes,
  extractCodeMessagePairs,
  findCodesMissingInCatalog,
  findStaleArtifacts,
  loadCatalog,
  readUnlistedBaseline,
  renderGeneratedArtifacts,
  scanSourceCodes,
  validateCatalogEntry,
} from './public-error-registry-lib.mjs'
import { deTranslationFailsQualityCheck } from './error-de-quality.mjs'
import { checkThrownCodesPublic } from './error-code-i18n-check.mjs'

const VALID_ENTRY = { en: 'The bay is taken.', de: 'Der Stellplatz ist belegt.', public: true }

/** Writes the files into a temporary folder, runs the callback and removes the folder. */
function withFiles(files, run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'error-catalog-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2)
      fs.writeFileSync(path.join(dir, name), text)
    }
    return run(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

describe('error-code i18n check', () => {
  it('passes on the committed catalog, registry and locale files', () => {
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
    assert.ok(thrown.has('LOANER_BOOKING_OVERLAP'))
    assert.ok(thrown.has('LOANER_NOT_PERMITTED') || thrown.size > 100)
  })
})

describe('error code catalog', () => {
  it('reads the entries of all files', () => {
    withFiles({ 'a.json': { BAY_TAKEN: VALID_ENTRY }, 'b.json': { BAY_BUSY: VALID_ENTRY }, 'README.md': '#' }, (dir) => {
      const { entries, errors } = loadCatalog(dir)
      assert.deepEqual(errors, [])
      assert.deepEqual([...entries.keys()], ['BAY_TAKEN', 'BAY_BUSY'])
    })
  })

  it('names a code that is listed in two files', () => {
    withFiles({ 'a.json': { BAY_TAKEN: VALID_ENTRY }, 'b.json': { BAY_TAKEN: VALID_ENTRY } }, (dir) => {
      const { errors } = loadCatalog(dir)
      assert.equal(errors.length, 1)
      assert.match(errors[0], /b\.json: duplicate code BAY_TAKEN \(already in .*a\.json\)/)
    })
  })

  it('names a code that is listed twice in one file, which JSON.parse hides', () => {
    const entry = JSON.stringify(VALID_ENTRY)
    withFiles({ 'a.json': `{"BAY_TAKEN": ${entry}, "BAY_TAKEN": ${entry}}` }, (dir) => {
      assert.match(loadCatalog(dir).errors.join(), /duplicate code BAY_TAKEN/)
    })
  })

  it('names a file that is not valid JSON', () => {
    withFiles({ 'a.json': '{ "BAY_TAKEN": ' }, (dir) => {
      assert.match(loadCatalog(dir).errors.join(), /a\.json: /)
    })
  })

  for (const [name, change, expected] of [
    ['missing en', { en: undefined }, /"en" text is missing or empty/],
    ['empty de', { de: '  ' }, /"de" text is missing or empty/],
    ['English de', { de: 'The bay is already taken.' }, /"de" text fails the quality check/],
    ['placeholder only in de', { de: 'Der Stellplatz {{bay}} ist belegt.' }, /interpolation mismatch: de=\[bay\] en=\[\]/],
    ['public missing', { public: undefined }, /"public" must be true or false/],
    ['misspelled field', { parms: ['bay'] }, /unknown field "parms"/],
    ['param that is no field name', { params: ['// a comment'] }, /"params" must be a list of unique field names/],
    ['param listed twice', { params: ['bay', 'bay'] }, /"params" must be a list of unique field names/],
    ['nullable param outside params', { nullableParams: ['bay'] }, /nullable param "bay" is missing in "params"/],
    ['params on an internal code', { public: false, params: ['bay'] }, /only public codes can forward params/],
  ]) {
    it(`rejects an entry with ${name}`, () => {
      const errors = validateCatalogEntry('BAY_TAKEN', { ...VALID_ENTRY, ...change })
      assert.match(errors.join('\n'), expected)
      assert.match(errors.join('\n'), /BAY_TAKEN/)
    })
  }

  it('fails with the code, the catalog folder and the entry to add when the API source has an unknown code', () => {
    const source = `throw new ConflictException({ code: 'BAY_BRAND_NEW', message: 'Bay is new.' })`
    withFiles({ 'bay.service.ts': source, 'bay.service.spec.ts': `const x = { code: 'ONLY_IN_SPEC' }` }, (sourceDir) => {
      withFiles({ 'a.json': { BAY_TAKEN: VALID_ENTRY } }, (catalogDir) => {
        assert.deepEqual([...scanSourceCodes(sourceDir).keys()], ['BAY_BRAND_NEW'])
        assert.throws(
          () => buildRegistryModel({ catalogDir, sourceDir }),
          (error) =>
            /BAY_BRAND_NEW \(.*bay\.service\.ts\) is missing/.test(error.message) &&
            error.message.includes(`${path.basename(catalogDir)}/`) &&
            /"BAY_BRAND_NEW": \{\s+"en": "Bay is new\.",\s+"de": "",\s+"public": true/.test(error.message),
        )
      })
    })
  })

  it('fails with the entry to add when the unknown code is thrown through a constant', () => {
    const files = {
      'bay.errors.ts': `export const BAY_GONE = 'BAY_GONE'`,
      'bay.service.ts': `throw new ConflictException({ code: BAY_GONE, message: 'Bay is gone.' })`,
      'lift.service.ts': `const LIFT_GONE =\n  'LIFT_GONE'\nthrow new GoneException({ message: "Lift isn't here.", code: LIFT_GONE })`,
    }
    withFiles(files, (sourceDir) => {
      withFiles({ 'a.json': { BAY_TAKEN: VALID_ENTRY } }, (catalogDir) => {
        assert.throws(
          () => buildRegistryModel({ catalogDir, sourceDir }),
          (error) =>
            /BAY_GONE \(.*bay\.service\.ts\) is missing/.test(error.message) &&
            /"BAY_GONE": \{\s+"en": "Bay is gone\.",\s+"de": "",\s+"public": true/.test(error.message) &&
            /"LIFT_GONE": \{\s+"en": "Lift isn't here\."/.test(error.message),
        )
      })
    })
  })

  it('resolves a constant in its own file before an exported one with the same name', () => {
    const files = {
      'a.ts': `export const GONE = 'BAY_GONE'`,
      'b.ts': `const GONE = 'LIFT_GONE'\nthrow new GoneException({ code: GONE })`,
    }
    withFiles(files, (sourceDir) => {
      assert.deepEqual([...collectThrownCodes(sourceDir).keys()], ['LIFT_GONE'])
    })
  })

  it('skips a baselined code only when nothing but a throw reveals it', () => {
    const [code] = readUnlistedBaseline()
    const thrown = `export const GAP = '${code}'\nthrow new GoneException({ code: GAP })`
    withFiles({ 'a.ts': thrown }, (dir) => assert.equal(scanSourceCodes(dir).has(code), false))
    withFiles({ 'a.ts': `throw new GoneException({ code: '${code}' })` }, (dir) =>
      assert.equal(scanSourceCodes(dir).has(code), true),
    )
  })

  it('points to the real catalog folder by default', () => {
    const [line] = findCodesMissingInCatalog(new Map(), new Map([['BAY_BRAND_NEW', { file: 'bay.service.ts' }]]))
    assert.match(line, /apps\/core-api\/src\/common\/errors\/catalog\//)
  })

  it('builds the registry sorted by code, without notes and with the optional lists only where they are set', () => {
    const files = {
      'b.json': { BAY_TAKEN: { ...VALID_ENTRY, params: ['bay'], nullableParams: ['bay'], note: 'AUT-1' } },
      'a.json': { CODE_LAST: { ...VALID_ENTRY, public: false }, BAY_BUSY: { ...VALID_ENTRY, structuredParams: ['field_issues'] } },
    }
    withFiles({}, (sourceDir) => {
      withFiles(files, (catalogDir) => {
        const [registry] = renderGeneratedArtifacts(buildRegistryModel({ catalogDir, sourceDir }))
        assert.deepEqual(JSON.parse(registry.content), {
          version: 1,
          codes: {
            BAY_BUSY: { public: true, params: [], structuredParams: ['field_issues'] },
            BAY_TAKEN: { public: true, params: ['bay'], nullableParams: ['bay'] },
            CODE_LAST: { public: false, params: [] },
          },
        })
        assert.deepEqual(Object.keys(JSON.parse(registry.content).codes), ['BAY_BUSY', 'BAY_TAKEN', 'CODE_LAST'])
      })
    })
  })

  it('renders the same files every time and finds a file that is not up to date', () => {
    const artifacts = renderGeneratedArtifacts(buildRegistryModel())
    assert.deepEqual(renderGeneratedArtifacts(buildRegistryModel()), artifacts)
    assert.deepEqual(findStaleArtifacts(artifacts), [])

    const [first, ...others] = artifacts
    const stale = findStaleArtifacts([{ ...first, content: `${first.content} ` }, ...others])
    assert.equal(stale.length, 1)
    assert.match(stale[0], /public-error-code-registry\.generated\.json is not up to date .*error-codes:generate/)
  })

  it('accepts CRLF line ends in a generated file', () => {
    withFiles({ 'registry.json': '{\r\n}\r\n' }, (dir) => {
      assert.deepEqual(findStaleArtifacts([{ path: path.join(dir, 'registry.json'), content: '{\n}\n' }]), [])
    })
  })
})
