import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FRONTEND_ONLY_LOCALE_NAMESPACES } from './ci-path-filter.mjs'
import { findLocaleNamespaceReads, readSources } from './locale-namespace-guard-lib.mjs'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const coreApi = readSources(
  ['src', 'test', 'scripts', 'prisma'].map((directory) => path.join(REPO_ROOT, 'apps/core-api', directory)),
)

test('core-api reads no locale namespace that ci-path-filter.mjs treats as frontend-only', () => {
  const findings = findLocaleNamespaceReads(coreApi, FRONTEND_ONLY_LOCALE_NAMESPACES).map(
    ({ file, line, reason }) => `${path.relative(REPO_ROOT, file)}:${line} ${reason}`,
  )
  assert.deepEqual(
    findings,
    [],
    'Remove the namespace from FRONTEND_ONLY_LOCALE_NAMESPACES in .github/scripts/ci-path-filter.mjs, ' +
      'otherwise a change to that locale file skips the backend jobs that read it.',
  )
})

test('the guard still sees the real core-api readers', () => {
  // One per reading pattern: literal file name, `${NAMESPACE}.json`, parameter `${namespace}.json`, `locales/${file}`.
  for (const [namespace, reader] of [
    ['pdf', 'src/common/i18n/pdf-i18n.ts'],
    ['integrations', 'src/common/i18n/integrations-i18n.ts'],
    ['workshop', 'src/tyre-measurement/tyre-translations.spec.ts'],
    ['errors', 'test/vehicle-stock-permissions.e2e-spec.ts'],
  ]) {
    const files = findLocaleNamespaceReads(coreApi, [namespace]).map(({ file }) => file)
    assert.ok(files.includes(path.join(REPO_ROOT, 'apps/core-api', reader)), `${reader} reads ${namespace}.json`)
  }
})

function readsOf(files) {
  const sources = new Map(Object.entries(files).map(([name, text]) => [path.resolve('/repo', name), text]))
  return findLocaleNamespaceReads(sources, ['common', 'sales']).map(({ file, line }) => `${path.relative('/repo', file)}:${line}`)
}

const HELPER = "export function readLocale(lang, namespace) {\n  return read(resolve(repoRoot, 'locales', lang, `${namespace}.json`))\n}"

for (const [name, files, expected] of [
  ['a path literal', { 'a.ts': "read('../../locales/de/common.json')" }, ['a.ts:1']],
  ['a JSON import', { 'a.ts': "import common from '../../locales/de/common.json' with { type: 'json' }" }, ['a.ts:1']],
  ['a template path', { 'a.ts': 'read(new URL(`../locales/${lang}/sales.json`, import.meta.url))' }, ['a.ts:1']],
  ['path segments', { 'a.ts': "read(join(process.cwd(), '../../locales', lang, 'sales.json'))" }, ['a.ts:1']],
  ['the locales root helper', { 'a.ts': "const root = resolveLocalesRoot(here)\nread(resolve(root, 'de', 'common.json'))" }, ['a.ts:2']],
  ['a NAMESPACE constant', { 'a.ts': "const NAMESPACE = 'common'\nread(resolve(resolveLocalesRoot(here), lang, `${NAMESPACE}.json`))" }, ['a.ts:2']],
  ['string concatenation', { 'a.ts': "const ns = 'sales' as const\nread('locales/de/' + ns + '.json')" }, ['a.ts:2']],
  ['an array of file names', { 'a.ts': "for (const file of ['de/errors.json', 'de/sales.json']) read(`../locales/${file}`)" }, ['a.ts:1']],
  ['an array of namespaces', { 'a.ts': "for (const ns of ['errors', 'common']) read(`locales/de/${ns}.json`)" }, ['a.ts:1']],
  ['an i18next load path', { 'a.ts': "init({\n  ns: ['common'],\n  backend: { loadPath: 'locales/{{lng}}/{{ns}}.json' },\n})" }, ['a.ts:2']],
  ['a parameter in the same file', { 'a.ts': `${HELPER}\nreadLocale('de', 'sales')` }, ['a.ts:4']],
  ['a helper in another file', { 'h/read.ts': HELPER, 'a.ts': "import { readLocale } from './h/read.js'\nreadLocale('de', 'sales')" }, ['a.ts:2']],
  ['a file name passed to a helper', { 'h.ts': "export const localeFile = (name) => read(join('locales/de', name))", 'a.ts': "import { localeFile } from './h.js'\nlocaleFile('common.json')" }, ['a.ts:2']],
  ['an imported list', { 'ns.ts': "export const BUNDLES = ['errors', 'common'] as const", 'a.ts': "import { BUNDLES } from './ns.js'\nBUNDLES.map((ns) => read(`locales/de/${ns}.json`))" }, ['ns.ts:1']],
  ['a directory listing', { 'a.ts': "const root = resolveLocalesRoot(here)\nreaddirSync(join(root, 'de'))" }, ['a.ts:2']],
]) {
  test(`finds ${name}`, () => {
    assert.deepEqual(readsOf(files), expected)
  })
}

for (const [name, files] of [
  ['the same words without a locale file', { 'a.ts': "const permissions = ['sales', 'common']\nimport x from './common/sales.js'" }],
  ['the same words next to another namespace', { 'a.ts': "const area = 'sales'\nread('locales/de/errors.json')" }],
  ['comments', { 'a.ts': "// same wording as locales/de/sales.json\n/** common.json */\nread('locales/de/errors.json')" }],
  ['other JSON files', { 'a.ts': "read('locales/de/errors.json')\nread('fixtures/sales.json')", 'b.ts': "read(join(fixtures, 'sales.json'))" }],
  ['longer names', { 'a.ts': "read('locales/de/presales.json')\nread('locales/de/common.json.bak')" }],
  ['a listing of another directory', { 'a.ts': "const root = existsSync('locales') ? '.' : '..'\nreaddirSync(join(root, 'src'))" }],
  ['a copy of the whole directory', { 'a.mjs': "cpSync(resolve(appRoot, '../../locales'), output, { recursive: true })" }],
]) {
  test(`ignores ${name}`, () => {
    assert.deepEqual(readsOf(files), [])
  })
}
