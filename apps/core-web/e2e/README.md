# Auto Core Platform — E2E Testing Guide

## Overview

The E2E suite is structured as a **Blueprint-Based Framework** that enforces the "Golden Rules"
of our UI/UX design system.  Tests don't just check feature functionality — they verify that every
module follows the same architectural patterns.

---

## Running Tests

```bash
# From apps/core-web directory
npm run test:e2e          # Build the E2E bundle, then run all E2E tests (headless)
npm run test:e2e -- --shard=1/3  # Run one of three shards (CI runs them in parallel)
npx playwright test --ui  # Interactive UI mode (run `npm run build:e2e && npm run build:pwa` first)
E2E_LIVE_BACKEND=true npm run test:e2e  # Include seed-based smoke tests against a live seeded backend
UPDATE_DOC_SCREENSHOTS=1 npm run test:e2e -- e2e/<spec>.spec.ts  # Re-capture the screenshots under docs/internal/assets (skipped without the flag)
```

The suite runs against a production bundle built by `npm run build:e2e` (mode `e2e`, with
`VITE_E2E_SKIP_AUTH=true` baked in) and served by `vite preview` on port 5174, so first page loads do not
wait on on-demand module transforms. `npx playwright test` does not rebuild the bundle: run
`npm run build:e2e` first after changing app code (`npm run test:e2e` does this for you).

`pwa-shell.spec.ts` needs the real production build (the service worker is not registered in the e2e bundle):
`npm run build:pwa` writes `dist-pwa`, served on port 5176 for the `chromium-pwa` project. `npm run test:e2e`
builds both bundles; `npx playwright test` needs `dist-e2e` and `dist-pwa` to exist.

The other exception is `login.spec.ts`. It rewrites dev-server module URLs (`/src/lib/runtime-flags.ts`) to show
the sign-in form, so it runs in the `chromium-dev-server` project against the Vite dev server on port 5175.

---

## Pull requests vs. full regression

Pull requests do not run the whole UI suite. The `Frontend UI Smoke` job in `.github/workflows/build.yaml` has three modes:

| Trigger | Mode | Tests | Shards |
|---|---|---|---|
| `pull_request` | `pr` | tests tagged `@golden-*` or `@smoke`, plus every UI spec the PR adds or changes (whole file) | 3, plus 1 per 450 s of changed spec weight (max. 8) |
| merge queue | `full` | every UI spec | 18 |
| push to `main` after a passed queue run of the same commit | `baseline` | none, it only publishes the PWA bundle size | 1 |
| other push to `main` (a merge past the queue), `workflow_dispatch` | `full` | every UI spec | 6 |
| nightly, `workflow_dispatch`, PR label `run-full-e2e` (`.github/workflows/ui-e2e-full.yaml`) | `full` | every UI spec | 8 |

The merge queue is the required full gate: nothing reaches `main` without the whole suite. Add the label
`run-full-e2e` to a PR to get the full suite before it enters the queue (for example after a change in
`e2e/utils`, a POM, or `playwright.config.ts`, which the tagged tests may not cover).

A queue run stops as soon as the API contract, the backend build or unit tests, the UI audit seed, the PDF worker image, or
the frontend build or unit tests are red (jobs `Stop Queue Run (...)` in `build.yaml`). It then ends as "cancelled": the cause is in the red job, the UI
reports may be missing, and the daily flaky report does not read it.

**Golden-path tags.** Each tag names one business path that must not break on any PR:

| Tag | Path |
|---|---|
| `@golden-auth` | login boot, roles and permissions, no-access states, team, sites and tenant administration |
| `@golden-workshop` | intake, check-in, order, board and planner, mechanic flow, part requests, pickup |
| `@golden-invoice` | invoice from an order, draft validation, finalize and issue, payments, credit notes |
| `@golden-stock` | receive, purchase-order receipt, moves, counts, transfers, picks |
| `@golden-vehicle` | vehicle purchase, stock cost and prep, reservation, sale, margin-scheme invoice, reports |
| `@smoke` | a11y route scan, sidebar, startup bundle budget, palette, and one test per Playwright project |

Tag with Playwright's tag option, never in the title: `test('title', { tag: ['@golden-stock'] }, async ...)` or
`test.describe('title', { tag: ['@smoke'] }, ...)`. `npm run golden-tags:check` (root, also in CI) fails when a
path drops below its minimum in `tools/golden-tags-baseline.json`, when a tag is misspelled, or when a Playwright
project has no tagged test. When you replace a golden test, tag the replacement in the same PR.

```bash
# From apps/core-web: what a PR runs (shard 1 of 3), and the nightly full run (shard 1 of 8), without running anything
UI_SMOKE_MODE=pr UI_SMOKE_CHANGED_SPECS="e2e/my-feature.spec.ts" node scripts/run-e2e-sharded.mjs 1 3 --list
UI_SMOKE_MODE=full node scripts/run-e2e-sharded.mjs 1 8 --list
```

**Shard weights.** `scripts/e2e-shard-weights.json` holds the measured test time per spec. Every full run in
`ui-e2e-full.yaml` publishes fresh weights as the `e2e-shard-weights` artifact (`npm run test:e2e:shard-weights`
builds them from Playwright JSON reports). Copy it into a PR when the shards drift apart. New specs use a
default weight until then.

---

## Visual regression (AUT-657, advisory)

`e2e/visual/*.visual.spec.ts` compare the core pages (login, dashboard, customer list and detail, workshop order,
vehicle, inventory, settings) and the sidebar (expanded, collapsed, mobile sheet) with committed screenshots in
`e2e/visual/__screenshots__/`. They run in their own Playwright project, `visual`: `npm run test:e2e` selects only the
four smoke projects, so the smoke shards never see them.

```bash
npm run test:visual          # compare with the baselines
npm run test:visual:update   # rewrite all baselines, also those within the tolerance (only on purpose, see below)
```

- **Deterministic by setup:** 1440x900 (390x844 for the mobile sheet), `de-AT`, Europe/Vienna, reduced motion, fixed
  clock, fonts awaited, animations off, timestamps/avatars/version banner masked. The specs use the strict test base
  (`e2e/fixtures/test.ts`): a page that sends an API request without a mock fails with `No mock for GET /api/x`, also when
  the baselines are regenerated. Mock it with realistic data (dashboard cards: `e2e/helpers/visual-dashboard.ts`), so that
  no baseline shows a load error or a skeleton.
  Tolerance is `maxDiffPixelRatio` 0.01 (anti-aliasing noise only). A page can hide another volatile region from the
  comparison by marking it with the `data-visual-mask` attribute; the suite masks every element carrying it.
- **Baselines come from Linux Chromium in the CI image** (`mcr.microsoft.com/playwright:v1.65.1-resolute`). A baseline
  written on macOS or Windows differs in text rendering and fails in CI. On a laptop run the update inside that image:
  `docker run --rm --ipc=host -v "$PWD:/work" -w /work mcr.microsoft.com/playwright:v1.65.1-resolute npm run test:visual:update --workspace=core-web`.
- **Update baselines only deliberately.** A diff you did not intend is a bug: fix the page. When the change is intended,
  run `test:visual:update` (or in CI: `gh workflow run ui-visual.yaml --ref <branch> -f update_baselines=true`, then
  download the artifact `ui-visual-baselines`), look at every changed PNG, and put the before/after screenshot in the PR description.
- **CI:** the advisory job `UI Visual Regression (advisory)` (`.github/workflows/ui-visual.yaml`) runs on changes under
  `apps/core-web/**`, `locales/**`, or the root `package.json` / `package-lock.json` / `.nvmrc` (the inputs `npm ci`
  installs the UI dependency tree from). It never blocks a merge. On a diff it uploads expected, actual and diff images as
  the `ui-visual-diff` artifact and links it in the job summary.

---

## Writing a new spec

```ts
import { expect, test, type Page } from './fixtures/test' // not '@playwright/test'
```

This is Playwright's `test` with one more rule: when the app sends an `/api/` request that has no mock, the test fails, also when
its body passed. The message names the request. So the spec fails in your PR and not now and then in the merge queue. One gap:
a request that starts after a timer, or after a longer chain of requests at the very end of a test, can slip through and be caught
in a slower run. The burn-in on your PR helps to find it. Contexts from `browser.newContext()` are checked too, unless `beforeAll`
opens them. The lint below rejects a new spec with the old import. File missing in your branch? Merge main first.

- `No mock for GET /api/x`: before `page.goto()`, call
  `page.route(AutoCorePage.apiRouteMatcher('/api/x'), (route) => route.fulfill({ json: ... }))` (`pom/AutoCorePage.ts`). It also
  matches a query; a plain `'**/api/x'` does not. For a GET that the app shell sends on every page, see "API requests without a mock".
- `No mock for POST /api/auth/scope-context`: `await mockScopeContextHandshake(page)` from `utils/scope-context-handshake.ts`.
- In a mock that handles only some methods or paths, answer the rest or call `route.fallback()`. `route.continue()` sends it to the server.
- After the body, the test waits until open requests are answered: a few milliseconds, or 1 s when a mock never answers on purpose.
- Only for a test about the missing backend: `test.use({ allowUnmockedApi: ['GET /api/x'] })`, exact method and path.

**Migrate an old spec:** change the import in the first line, mock what the message names, and run the burn-in for it (command
below). It is done when all 10 runs of every test pass and the summary lists no request without a mock. Do it when you change the spec anyway, not for many specs at once: that conflicts with other open PRs.
`strict-test.spec.ts` tests the base itself.

---

## Flaky test guards

Two guards find flaky tests before they reach the merge queue, and a daily report ranks the ones that got through. Only
the lint blocks a PR.

**1. Burn-in** (`.github/workflows/ui-burn-in.yaml`, check `UI Burn-in (advisory)`). Runs every UI spec the PR adds or changes
10 times, without retries, on a page with a 3x slower CPU. It does not start when no spec changed, and it does not see a changed
helper or POM. The job summary lists failing tests (`3/10`) with the first error; the artifacts `ui-burn-in-report-<n>` that it names have a screenshot and page snapshot of each failure.
Up to ten jobs (`UI Burn-in Part <n>`) share the ten runs, twenty for a single very long spec, so that the check takes less than
5 minutes. Only the comparison with the base commit (below) comes on top.
Together they run about 190 s of normal test time (`BUDGET_SECONDS` in `scripts/run-burn-in.mjs`), the shortest specs first. The
summary names every spec that was left out, did not finish or ran no test. Only default time limits are doubled, not limits a
spec sets itself.

- Fails 10/10: the test is broken, or it does not tolerate a slow page at all.
- Fails now and then: it acts before the page is ready, or checks something once. Wait for what the user would see, or poll.
  Do not add sleeps, retries or longer timeouts.
- The code of the test is right and only the app is slow: say so in the PR.

**Would it block?** (report only, `scripts/burn-in-decision.mjs`) When a test fails in at least 5 of its 10 runs, the job
`UI Burn-in Comparison (advisory)` runs that test 10 times on the base commit: the target branch of the PR (usually main) as it
was when the check started, without the PR. "Would block" means the test is new, or it fails there in fewer than 5 runs.
Everything else is a warning: it fails on the base commit too, it fails less often, it did not finish its 10 runs, or the
comparison broke. A renamed test counts as new. The answer is in the job summary and in `burn-in-decision.json` (artifact
`ui-burn-in-decision`, which only exists after a comparison).

**API requests without a mock.** The summary also lists, per test, every `/api/` request that no mock answered. No backend runs in
the UI tests, so the proxy answers 502, and a test that ends with `expect(errors).toEqual([])` passes or fails depending on when
that arrives. This was the largest cause of flaky tests. The list is right even if all runs passed.

- A request of the page under test: mock it in the spec, before `page.goto`. Do not filter the 502 out of `errors`.
- A GET that the app shell (sidebar, header) sends on every page: add its empty answer to the file of its domain in
  `vite-plugins/e2e-shell-api-defaults/`, sorted by path, with `:id` for an id in the path. Nothing that belongs to one page, because
  the default would hide a missing mock there.
- An error the test needs: `route.fulfill({ status: 502 })`. Mocked answers are never listed.
- Not recorded: contexts from `browser.newContext()`, unless the spec uses the strict test base.

Run it in CI for any spec, also for one that was left out:
`gh workflow run ui-burn-in.yaml --ref <branch> -f specs="e2e/my-feature.spec.ts"` (fails on an unknown name).
On your own machine, only for a few tests: `npm run build:e2e && npm run build:pwa`, then
`npx playwright test --config=playwright.burn-in.config.ts --project=chromium e2e/my-feature.spec.ts`.

**2. Lint for one-off checks** (step `Check for new flaky test patterns in UI specs` in `build.yaml`). **It blocks the PR** when
the PR adds a finding. Run it with `npm run e2e-flake:check -- --base main` in the repo root after committing. Rules (`eslint-e2e-flake.config.js`):

| Rule | Instead write |
|---|---|
| `e2e-flake/no-one-off-geometry`: `expect((await x.boundingBox())?.height)` | `await expect.poll(async () => Math.round((await x.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)`, or all checks in `expect(async () => { ... }).toPass()` |
| `e2e-flake/no-one-off-capture`: `expect(posts).toEqual(...)` right after an action, where a route handler or listener fills `posts` | `await expect.poll(() => posts).toEqual(...)`, again after every further action |
| `e2e-flake/no-one-off-branch`: `if (await row.count())` or `(await x.isVisible()) ? a : b` before the page has shown anything | `isTableRow(page, name)`, or `await expect(a.or(b).first()).toBeVisible()` first, or choose by the viewport width |
| `e2e-flake/strict-test-import`: `test` from `@playwright/test` in a spec | Import from `./fixtures/test`, see "Writing a new spec" |
| `playwright/missing-playwright-await`, `prefer-web-first-assertions`, `no-wait-for-timeout`, `no-networkidle` | `await expect(locator)...` for the state you wait for |

Helpers in `e2e/utils` for the usual causes:

| Situation | Helper |
|---|---|
| Touch target height | `expect.poll(heightOf(locator)).toBeGreaterThanOrEqual(44)` |
| Compare positions of several elements | `settledBoxes(page, { a, b })` |
| Scroll to an element that a late response can replace | `revealSettled(locator)` |
| Click, reload or `goto` away while an error tracker listens (cancelled requests count as failed) | `const requestsSettled = trackRequests(page)` at the start, `await requestsSettled()` before leaving |
| Table row on desktop, card on a phone | `if (await isTableRow(page, name))`, not `if (await row.count())`: right after opening the page neither is there yet |
| Your own `requestfailed` listener in a test that opens a second page | `cancelledByNavigation(page)`: skips what the old page still loaded. `trackErrors` has it built in |
| Several actions near the bottom of a phone page (`hasTouch: true`) | `tap()`, not `click()`: a toast that opens under a resting mouse pointer never closes and covers the next button |
| A limit on the page's own computing time | `toBeLessThan(1_000 * CPU_SLOWDOWN)` from `cpu-slowdown.ts`: exact in normal runs, 3x in the burn-in |

A row under the mouse loads its detail in advance: `mockCursorList` answers that with the row; without it mock `/api/<list>/<id>` too.
`AutoCorePage.navigate` answers the side sections of `/workshop/orders/<id>` and `/customers/<id>` as empty
(`e2e/utils/detail-page-defaults.ts`). A `page.route` mock in the spec wins; a `context.route` one registered before `navigate()` loses. `?action=create` leaves the URL as soon as the
sheet is open: call `page.waitForURL(...)` before the click, not `toHaveURL` after it.

Checks that nothing was sent (`expect(errors).toEqual([])`) are fine. The check
compares the PR with its merge base by source text, so older findings do not count against you, also when you move code, rename a
spec or split it. If you change the flagged line itself, fix it. There is no list of accepted findings and comments that disable the rules are ignored: the number can only fall.
If a rule is wrong about your code, improve the rule. `npm run e2e-flake:check` without `--base` prints what is left per rule.

The same step prints a notice with the number of new spec files and browser tests in the PR. It never fails; the rule behind it is
"Browser test or component test" in `agents.md`.

**Phone layout: do not measure 44px by hand.** `phone-layout.spec.ts` opens every page of `utils/phone-layout-routes.ts` at 375px and
fails on each visible button, link, tab, select or text field below 44px and on a page that scrolls sideways there or at 320px. It
names the page, the control, its size and the fix. It attaches the measured sizes and needs no screenshot per page.

- New page: add it to `utils/phone-layout-routes.ts` with one row of content. Do not write a phone spec for it. The
  one screenshot of a new screen (`agents.md`) belongs in the spec of its feature.
- `Button`, `Input`, `SelectTrigger`, `Textarea`, `TabsTrigger` and `ToggleGroupItem` are 44px on a phone in every state, also in
  dialogs and menus: `src/components/ui/touch-floor.guard.test.ts` keeps it that way. They need no height check anywhere.
- Still check by hand, with `expect.poll(heightOf(...))`: other controls that show up only after an action (dialog, menu, expanded
  row), widths, checkbox and radio labels, and tablet sizes.
- `phone-layout-exceptions.json` lists the known problems and the pages not visited. It may only get shorter. An entry
  cannot be renamed: when a listed control gets a new name, fix the control and remove the entry.

**3. Daily report** (`.github/workflows/flaky-report.yaml`, issue with the label `flaky-tests`). Ranks the UI tests and the Vitest
unit tests (marked `unit`, CI retries them once, `scripts/vitest-flaky-reporter.ts`) that failed and then passed on the same
commit in merge queue and full UI runs of the last 7 days, with the trend and example runs. The workflow
rewrites the issue every day and closes it when nothing is flaky; put notes in a comment. When too little could be read, the
workflow run fails and the issue stays as it is. Start with the top rows, and check
"First error": `expect(errors).toEqual([])` usually means a request without a mock. Read-only on your own machine:
`GITHUB_TOKEN=$(gh auth token) node tools/flaky-report.mjs --state /tmp/flaky-report.json --max-runs 50`.

**Make the burn-in blocking too.** First count the hits: each artifact `ui-burn-in-decision` (kept for 30 days) has one answer in
`wouldBlock`, with the PR, the tests and both counts. List them with
`gh api "repos/{owner}/{repo}/actions/artifacts?name=ui-burn-in-decision" --jq '.artifacts[].workflow_run.id'`. When they are right:

1. In `scripts/burn-in-compare.mjs`, let `decide` set `process.exitCode = 1` when `wouldBlock` is true.
2. In `ui-burn-in.yaml`, remove `(advisory)` from the name of the comparison job (the orchestrator ignores failed checks with that
   suffix) and change `ui-burn-in-workflow.test.ts` with it.
3. To let GitHub enforce it, a required check has to report on every PR, and this workflow does not start without a changed spec.
   That needs a small job that always runs and passes on the answer.

Leave `continue-on-error` of the burn-in itself: without it a single failed run would block.

---

## Test Suites

| File | Lane | Purpose |
|---|---|---|
| `core-workflows.spec.ts` | Blueprint | Golden Rules validation for every list page (mocked) |
| `inventory.spec.ts` | Smoke + Blueprint | Seed-based smoke tests + mocked boundary tests |
| `auto-save.spec.ts` | Blueprint | Debounced auto-save cycle verification (mocked) |

### Two Test Lanes

**Blueprint Validation (mocked, deterministic)**
- All API calls are intercepted via `page.route`.
- Routes are always registered *before* navigation (`mock-first-then-navigate`).
- Do not depend on database seed state — run anywhere.

**Smoke Tests (seed-based)**
- Navigate against a fully seeded environment.
- Verify basic page load and known SKU/record visibility.
- Label with `Smoke Tests (seed-based)` in the `test.describe` name.
- Opt in with `E2E_LIVE_BACKEND=true`; they are skipped by default in frontend-only CI.

---

## Architecture

### Base POM — `pom/AutoCorePage.ts`

The mandatory base class for all list-page tests.  Encapsulates the three Golden Rules:

| Rule | Method |
|---|---|
| Header Structure (title left, actions right) | `verifyHeaderConsistency(title)` |
| Data-attribute rows (`data-table-row="true"`) | `openRowDetails(searchText)` |
| Row click opens detail or navigates | `openRowDetails(searchText)` |
| Debounced auto-save cycle | `waitForAutoSave(apiPath)` |

```ts
const corePage = new AutoCorePage(page, 'Vendor');
await corePage.navigate('/vendors');
await corePage.verifyHeaderConsistency('Vendors');
await corePage.openRowDetails('Bosch Automotive');
```

### Feature POMs — `pom/WorkshopPOM.ts`

Domain-specific extensions of `AutoCorePage`.  Add a new feature POM when a module needs
interactions beyond simple list → detail navigation (e.g., task drawers, catalog search).

### Mock Factories — `utils/mock-factories.ts`

Every entity has a typed factory function that returns an object matching the OpenAPI contract.
Use overrides to customise individual fields:

```ts
const item = createMockInventoryItem({ sku: 'CUSTOM-001', name: 'Custom Part' });
```

Use `createMockListResponse(items)` to wrap items in the standard `{ data, meta }` envelope:

```ts
await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), async (route) => {
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(createMockListResponse([createMockVendor()])),
  });
});
```

---

## Golden Rules Checklist for New Modules

When you add a new list page, your E2E test MUST:

- [ ] Extend `AutoCorePage` (or a feature POM that extends it).
- [ ] Register all API mocks **before** calling `corePage.navigate()`.
- [ ] Call `corePage.verifyHeaderConsistency(pageTitle)` to enforce header layout.
- [ ] Call `corePage.openRowDetails(seedText)` to verify row interaction.
- [ ] New background request in the app shell (sidebar, header)? Add its empty answer to the file of its domain in `vite-plugins/e2e-shell-api-defaults/`, or unrelated specs fail with 502 in the merge queue.
      The list of sites and the saved views are already answered (empty). Mock them only when the test needs entries or an error.
- [ ] Use `createMockListResponse()` to wrap mock items.
- [ ] Add a factory to `mock-factories.ts` if the entity doesn't have one yet.
- [ ] Add a row to the `modules` array in `core-workflows.spec.ts`.

### Create Button Convention

The `AutoCorePage.createButton` locator matches any `<button>` or `<a>` element whose accessible
name exactly matches the `entityName` (optionally with a leading `+ `). For a `New <entity>` label,
pass the full label as `entityName`. The page button must follow the design-system convention:

```tsx
// ✅ Correct — accessible name is exactly "Vendor" or "+ Vendor" (icon is decorative)
<Button onClick={...}><Plus className="mr-2 h-4 w-4" /> Vendor</Button>

// ✅ Also correct for Link-as-Button pattern — exact label matches
// "Purchase Order" or "+ Purchase Order"
<Button asChild><Link to="/new"><Plus /> Purchase Order</Link></Button>

// ✅ Correct — sentence-case "New <entity>" label; pass the full label as entityName
// new AutoCorePage(page, 'New transfer')
<Button onClick={...}><Plus className="mr-2 h-4 w-4" /> New transfer</Button>

// ❌ Wrong — do not use "Add" or "Create" in the label
<Button>Add New Vendor</Button>
```

### Row Data Attributes

The shared `DataTable` component automatically sets `data-table-row="true"` on every `<tr>`.
Do not add raw `<tr>` rows without going through `DataTable` — the POM depends on this attribute.

For domain-specific rows outside `DataTable` (e.g., workshop task list), add the appropriate
attribute manually:

```tsx
// Workshop tasks
<div data-workshop-task-row="true" ...>
```

### Auto-Save Verification

For document-style forms (bills, invoices, orders) use the `waitForAutoSave` helper.
Call it as a *concurrent* promise: start listening for the response **before** filling the field
so the 750 ms debounce window gives enough time.

```ts
// ✅ Correct pattern
const autoSavePromise = corePage.waitForAutoSave('/api/purchase-invoices');
await input.fill('NEW-VALUE');
await autoSavePromise;

// ❌ Wrong — listener registered after debounce may miss the response
await input.fill('NEW-VALUE');
await corePage.waitForAutoSave('/api/purchase-invoices');
```

---

## Schema-First Rule

When the Prisma schema or OpenAPI contract changes:

1. Update `mock-factories.ts` to reflect new/changed fields.
2. Re-run `npm --prefix apps/core-web run api:types:generate` to refresh generated types.
3. Ensure all factory return types still match the API shape.

Mock drift (factories returning shapes the real API no longer returns) causes tests to pass
locally while hiding real UI bugs.
