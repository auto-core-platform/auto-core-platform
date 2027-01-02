/**
 * Which guards a changed file can break although it does not import them. Data only, used by verify-changed.mjs.
 *
 * Not listed here, because verify-changed.mjs finds them itself: tests that import a changed file, and tests that name
 * it in their text (for example `build.yaml` or `schema.prisma`). Listed are the guards that scan whole folders.
 * checks.test.mjs fails when a test that scans folders is missing here.
 */

/** Scan all backend source files. */
const API_SOURCE_GUARDS = [
  'src/audit/audit-entity-type.contract.spec.ts',
  'src/auth/scope-epoch-writers.spec.ts',
  'src/common/errors/client-safe-http-error-codes.spec.ts',
  'src/common/http/http-security.spec.ts',
  'src/common/money-rounding.guard.spec.ts',
  'src/customer/customer-phone-writes.guard.spec.ts',
  'src/finance/fiscal-closing.callers.spec.ts',
  'src/inventory/catalog-item-revision-writers.spec.ts',
  'src/inventory/stock-write-sites.guard.spec.ts',
  'src/invoices/payer/payer-rule.guard.spec.ts',
  'src/legacy-document/legacy-document-isolation.spec.ts',
  'src/permissions/legacy-role-comparisons.spec.ts',
  'src/prisma/tenant-isolation-raw-sql.spec.ts',
  'src/purchase/purchase-lock.helpers.spec.ts',
  'src/sales/helpers/invoice-number.helpers.spec.ts',
  'src/scheduler/schedule-module-for-root.guard.spec.ts',
  'src/vehicle/vehicle-customer-id-writes.guard.spec.ts',
  'src/workshop/workshop-line-version.guard.spec.ts',
  'scripts/check-no-browser.spec.ts',
  'scripts/redact-audit-log-history.spec.ts',
]

/** Scan all frontend source files. */
const WEB_SOURCE_GUARDS = [
  'scripts/money-rounding.guard.test.ts',
  'src/access/no-role-comparison.test.ts',
  'src/api/query-keys.test.ts',
  'src/components/global-search/global-search-namespaces.test.ts',
  'src/components/inventory/quantity-form.guard.test.ts',
  'src/components/page/record-page.guard.test.ts',
  'src/components/ui/date-field.guard.test.ts',
  'src/components/ui/info-hint.guard.test.ts',
  'src/components/ui/touch-floor.guard.test.ts',
  'src/features/actions/registry-parity.test.ts',
  'src/features/interaction/guards/compact-copy.test.ts',
  'src/features/interaction/guards/intent-prefetch.test.ts',
  'src/features/interaction/guards/mutation-classification.test.ts',
  'src/features/interaction/guards/status-badge.test.ts',
  'src/features/interaction/guards/transition-duration.test.ts',
  'src/features/interaction/workshop-mutation-inventory.test.ts',
  'src/features/tyre-qr/scanner-bundle.guard.test.ts',
  'src/lib/app-route-paths.test.ts',
  'src/lib/error-utils.spec.ts',
  'src/lib/i18n/unresolved-placeholders.test.ts',
  'src/lib/mobile-form-conventions.test.ts',
]

const API_ROUTE_SPECS = [
  'src/common/pipes/resource-id.pipe.spec.ts',
  'src/permissions/accounting-read-guard.aut2748.spec.ts',
  'src/permissions/decision-matrix.spec.ts',
  'src/permissions/mechanic-response-contract.spec.ts',
  'src/permissions/permission-coverage.spec.ts',
]

/** Same files as the npm script `tenant-restore:verify`. */
const TENANT_RESTORE_TESTS = [
  'tools/tenant-restore/tenant-schema.test.mjs',
  'tools/tenant-restore/restore-guards.test.mjs',
  'tools/tenant-restore/dump-validation.test.mjs',
  'tools/tenant-restore/recovery.test.mjs',
  'tools/release-rollback/check-rollback-compatibility.test.mjs',
]

/**
 * `when` matches the path in the repository. Then:
 * - `api`, `web`: tests relative to the workspace. A path that ends with / stands for all tests below it.
 * - `scripts`: npm scripts, `name` in the root or `name@workspace`.
 * - `node`: files for `node --test`.
 * - `tools`: scripts for `node`.
 * - `wholeApi`: also run related specs that load the complete API module.
 * - `contract`: also compare the generated OpenAPI file and API types.
 */
export const RULES = [
  { when: /^apps\/core-api\/src\/(?!.*\.spec\.ts$).*\.ts$/, api: API_SOURCE_GUARDS, scripts: ['error-codes:check', 'lint:prisma-tenant@core-api', 'check:esm@core-api'], node: ['.github/scripts/locale-namespace-guard.test.mjs'] },
  { when: /^apps\/core-api\/eslint(\.fast)?\.config\.mjs$/, api: ['scripts/backend-ci-eslint.spec.ts', 'scripts/eslint-architecture.spec.ts', 'scripts/eslint-fast-config.spec.ts', 'scripts/eslint-production-files.spec.ts', 'scripts/eslint-vitest-rules.spec.ts'] },
  { when: /^(apps\/core-api\/src\/common\/errors\/|tools\/(error-codes-unlisted-baseline\.json|generate-public-error-registry\.mjs)$)/, api: ['src/common/errors/client-safe-http-error-codes.spec.ts'], scripts: ['error-codes:check'] },
  { when: /^apps\/core-api\/src\/permissions\//, api: ['src/permissions/'], wholeApi: true },
  { when: /^apps\/core-api\/src\/auth\//, api: ['src/auth/'], wholeApi: true },
  { when: /^apps\/core-api\/src\/mcp\//, api: ['src/mcp/', 'src/permissions/', 'src/agent-proposal/agent-action-type-labels.spec.ts'], wholeApi: true },
  { when: /^apps\/core-api\/src\/.*\.(controller|module)\.ts$/, api: API_ROUTE_SPECS, wholeApi: true, contract: true },
  { when: /^apps\/core-api\/src\/.*(\.dto\.ts$|\/dto\/)/, api: ['src/common/validation/dto-input-limits.contract.spec.ts', 'src/common/validation/calendar-date-dtos.spec.ts', 'src/purchase/dto/purchase-input-validation.dto.spec.ts', 'src/permissions/mechanic-response-contract.spec.ts'], contract: true },
  { when: /^apps\/core-(api\/openapi|web\/src\/api\/generated)\//, contract: true },
  { when: /^apps\/core-api\/src\/prisma\//, api: ['src/prisma/'] },
  { when: /^apps\/core-api\/prisma\/(schema\.prisma|migrations\/)/, api: ['src/prisma/', 'src/audit/audit-field-policy.spec.ts', 'src/finance/finance.service.settings.spec.ts'], scripts: ['lint:prisma-tenant@core-api'], tools: ['tools/tenant-restore/verify-table-list.mjs'], node: TENANT_RESTORE_TESTS },
  { when: /^apps\/core-api\/src\/finance\//, api: ['src/finance/accounting-export/legacy-migration-export-isolation.spec.ts', 'src/finance/receivables/receivables.guard.spec.ts'] },
  { when: /^apps\/core-api\/src\/(mechanic|workshop)\//, api: ['src/mechanic/mechanic-service-size.spec.ts', 'src/workshop/workshop-service-size.spec.ts'] },
  { when: /^apps\/core-api\/src\/vehicle-stock\//, api: ['src/vehicle-stock/vehicle-stock-error-codes.spec.ts'] },
  { when: /^apps\/core-api\/src\/(search|warranty-claim)\//, api: ['src/common/i18n/vienna-date-time.spec.ts', 'src/search/search-providers.spec.ts'] },
  { when: /^apps\/core-api\/(src|scripts|test)\/.*spec\.ts$/, api: ['scripts/dead-code-hygiene.spec.ts'], scripts: ['spec-quality:check'] },
  { when: /^apps\/core-api\/scripts\//, api: ['src/auth/scope-epoch-writers.spec.ts', 'scripts/check-no-browser.spec.ts', 'scripts/check-esm-contract.spec.ts'], scripts: ['check:esm@core-api', 'test:e2e:runner@core-api'] },
  { when: /^apps\/core-api\/test\//, scripts: ['e2e-dates:check'] },
  { when: /^apps\/core-web\/src\/.*\.(ts|tsx|css)$/, web: WEB_SOURCE_GUARDS, scripts: ['i18n:check', 'api:routes:check@core-web'] },
  { when: /^apps\/core-web\/.*\.(test|spec)\.tsx?$/, web: ['scripts/vitest-projects.test.ts'], scripts: ['spec-quality:check'] },
  { when: /^apps\/core-web\/e2e\//, web: ['src/lib/app-route-paths.test.ts'], scripts: ['e2e-flake:check', 'golden-tags:check'] },
  { when: /^apps\/core-web\/eslint.*\.js$/, web: ['scripts/eslint-a11y.test.ts', 'scripts/eslint-api-error-guard.test.ts', 'scripts/eslint-intl-format.test.ts', 'scripts/eslint-testing-library.test.ts', 'scripts/eslint-tokens-ratchet.test.ts', 'scripts/eslint-e2e-flake.test.ts'] },
  { when: /^apps\/core-web\/(index\.html|public\/)/, web: ['scripts/pwa-shell.test.ts', 'src/index.mobile.test.ts'] },
  { when: /^(firebase\.json|cloudbuild\.yaml|apps\/core-web\/(index\.html|public\/offline\.html))$/, web: ['scripts/hosting-csp.test.ts'] },
  { when: /^locales\//, web: ['src/lib/i18n/de-sie-form.test.ts', 'src/lib/i18n/unresolved-placeholders.test.ts', 'src/components/ui/info-hint.guard.test.ts'], scripts: ['i18n:check', 'error-codes:check'] },
  { when: /^\.github\/(workflows|scripts)\//, api: ['scripts/backend-ci-eslint.spec.ts', 'scripts/check-playwright-docker-version.spec.ts'], scripts: ['ci-path-filter:test'], node: ['.github/scripts/aggregate-gates.test.mjs'] },
  { when: /^\.github\/CODEOWNERS$/, node: ['.github/scripts/check-codeowners-coverage.test.mjs', '.github/scripts/risk-from-paths.test.mjs'] },
  { when: /^(cloudbuild.*\.yaml|infra\/|apps\/core-api\/(Dockerfile|\.env\.example)$)/, scripts: ['cloudbuild-env:check', 'cloudbuild-env:check:test', 'check:cloudrun-env@core-api'] },
  { when: /^docs\/internal\/02-Feature-Specs\//, scripts: ['docs:specs:check'] },
  { when: /^docs\/.*\.md$/, node: ['.github/scripts/adr-links.test.mjs'] },
  { when: /^tools\/checks\//, node: ['tools/checks/checks.test.mjs', 'tools/checks/verify-changed.test.mjs'] },
  { when: /^tools\/money-rounding/, api: ['src/common/money-rounding.guard.spec.ts'], web: ['scripts/money-rounding.guard.test.ts'] },
  { when: /^tools\/i18n-check/, scripts: ['i18n:check'] },
  { when: /^package-lock\.json$/, node: ['.github/scripts/check-firebase-duplicates.test.mjs'] },
]

/** They start bash, python3 or a program with a `#!` line, which Windows cannot do. */
export const NOT_ON_WINDOWS = new Set([
  '.github/scripts/aggregate-gates.test.mjs',
  '.github/scripts/run-ui-smoke.test.mjs',
  'tools/flaky-report.test.mjs',
  'tools/tenant-restore/recovery.test.mjs',
  'tools/tenant-restore/restore-guards.test.mjs',
])

/** Allowlists may only shrink. Each compares a few files with the merge base, so they run for every change. */
export const RATCHETS = [
  'tools/check-allowlist-growth.mjs',
  'tools/check-interaction-baselines.mjs',
  'tools/check-spec-quality.mjs',
]

/** Starts a complete build. */
export const CI_ONLY = 'scripts/runtime-flags.production-build.test.ts'

/** Tests that read folders which belong to their own module, or that only write to a temporary folder. */
export const FOLDER_READERS_WITHOUT_RULE = {
  api: [
    'scripts/build-type-error-gate.spec.ts',
    'src/audit/audit-anchor.store.spec.ts',
    'src/pdf-typst/typst-renderer.spec.ts',
  ],
  web: ['scripts/e2e-shell-api-defaults.test.ts', CI_ONLY],
}

/** Changed files here are used by most of the app. Their related tests are nearly the whole suite, which CI runs. */
export const WIDELY_USED = {
  api: /^src\/(common|prisma|config|auth|permissions)\/|^src\/(app|api-root)\.module\.ts$/,
  apiTestSetup: /^(vitest\.config\.ts|test\/(vitest-setup\.ts|support\/test-env-defaults\.ts|typst-global-setup\.mjs))$/,
  web: /^src\/(components\/ui|lib|api|app|access|auth|test|features\/(actions|interaction))\//,
}
