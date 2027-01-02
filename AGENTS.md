# Repository instructions

Work in this repository. Implement only the requested change.

## Module map

- `apps/core-api/src/<domain>/`: one Nest module per domain, `*.spec.ts` next to the code (Vitest, import `describe`, `expect`, `vi` from `vitest`). E2E specs live in `apps/core-api/test`, run in Jest and need a database.
- `apps/core-api/src/common/` must not import from domains, only from `auth`, `config`, `dry-run`, `pdf-typst` and `prisma`; move shared code into `common` or pass it in. Fallow fails on new imports (existing ones and specs are exempt).
- Easy to mix up: `inventory` is parts stock, `vehicle-stock` is dealer vehicles; `purchase` holds purchase orders and incoming invoices; `public-api` is the API-key API for external systems.
- Outgoing invoices are created and issued per source document: workshop orders in `invoices` (`invoice-issue.helpers.ts`), sales orders in `sales` (`invoice-finalization.service.ts`), vehicle sales in `vehicle-stock` (`vehicle-sale-finalize.service.ts`). All three share snapshot and PDF in `invoices`; accounting export is in `finance`.
- Every HTTP route and MCP tool needs an entry in `apps/core-api/src/permissions/operation-table.*.ts`. MCP tool catalog: `apps/core-api/src/mcp/AGENTS.md`.
- `apps/core-web/src/api/`: API calls and TanStack Query hooks, one file per resource (`workshop.ts` re-exports the topic files in `workshop/`). `features/`: logic shared by several pages (action registry in `features/actions`). `pages/<area>/`: route screens. `components/<area>/`: their parts, base controls in `components/ui`.
- Also in `apps/core-web/src`: routes in `app/AppRouteTree.tsx`, the menu in `components/navigation/nav-config.ts`, permission checks in `access/`.
- `locales/{de,en}/<namespace>.json` serve the web app, and the API reads several of them too (its readers call `resolveLocalesRoot`); always change both languages.
- `tools/`: CI guards (`check-*.mjs`) with their baselines. `docs-site/`: public help, German at the root, English in `en/`.
- Decisions: index in `docs/internal/01-ADR/README.md`; feature specs in `docs/internal/02-Feature-Specs/<Area>/`.

## Local checks before pushing

Run `npm run verify:changed` before every push and fix what it reports; do not replace it with single checks of your choice. Only when the user leaves the checks to CI, skip it and say so in the PR under "Tests". It runs lint, type checks, related unit tests, the guards for the changed area and Fallow, and stops at the first failure (`-- --plan` only lists them, `-- --quick` leaves out the slow ones). Add only new or changed e2e specs; full e2e suites run in CI only. Single checks, from the repo root, with paths relative to the workspace:

- First, after `npm ci` or a change in `prisma/schema.prisma`: `npm exec --workspace=core-api -- prisma generate`
- Start heavy checks only with `npm run check -- <name> [arguments]`: it waits until their memory fits next to checks of other worktrees and prints time and peak memory (`docs/internal/05-Runbooks/local-checks.md`). `npm run check -- --help` lists them.
- One unit test file: `npm run check -- api-test src/health.controller.spec.ts` or `npm run check -- web-test src/agents-md.test.ts`
- Lint changed files: `npm run lint:fast` while working (formatting and rules without types, seconds), `npm run lint:changed` before pushing (adds the type-aware rules, 4 GB). Fix formatting with `npm exec --workspace=core-api -- prettier --write <files>`
- Types: `npm run check -- api-types-spec` (specs), `api-types` and `web-types` (never `npx tsc`, it starts TypeScript 5.9)
- Texts: `npm run i18n:check`
- One UI e2e spec: `npm run build:e2e --workspace=core-web && npm run build:pwa --workspace=core-web`, then `npm exec --workspace=core-web -- playwright test e2e/<name>.spec.ts`
- Code health: `npm run health:audit` runs the installed Fallow with the gate of "Code Health (Fallow)" in CI. A pass is remembered for the same commit and base while the working tree is clean
- Before importing across folders: `npm run health:guard -- <files>` lists the zones a file may import from. Before deleting an export: `npm exec --no -- fallow dead-code --trace <file>:<export>` lists its users

## Generated files

Never edit them or read them whole; `.ignore` hides most of them from searches (its header says how to search them). Change the source, run the command, commit the result:

- API change: `npm run openapi:generate --workspace=core-api`, then `npm run api:types:generate --workspace=core-web` (`apps/core-api/openapi/openapi.json`, `apps/core-web/src/api/generated/openapi.ts`)
- Error codes: add the code with `en`, `de`, client-safe flag and params to `apps/core-api/src/common/errors/catalog/<module>.json`, then `npm run error-codes:generate` writes all other files (registry, `public-error-codes.ts`, `codes` in `locales/*/errors.json`).
- Permissions (`apps/core-web/src/access/*.generated.*`): in `apps/core-api` run `npx tsx --tsconfig tsconfig.json scripts/generate-web-permission-fixtures.ts`

## Frontend Patterns / UX

- A page that shows one record uses `RecordPage` and its blocks (`apps/core-web/src/components/page/`), never its own header, side column or phone list: `docs/internal/03-Component-Specs/record-page.md`, guarded by `record-page.guard.test.ts`.
- Hints the user needs to act, and legal/compliance texts, go into `InfoHint` (`apps/core-web/src/components/ui/info-hint.tsx`) and are never deleted when texts are shortened.
- Disabled primary buttons say why: every disabled primary action shows its reason as one short visible line directly under the button (`DisabledReason`, `apps/core-web/src/components/ui/disabled-reason.tsx`, linked with `aria-describedby`, DE/EN, about 60 characters), never only as `title` or tooltip. No reason line while the action is enabled; one line per button, not per row. Required fields carry the marker (`REQUIRED_LABEL_CLASS` or "Label *") and `aria-required`. One required rule per field across dialogs: private customers need Vorname and Nachname, business customers Firmenname.
- Action registry parity (`features/actions/registry-parity.test.ts`, ADR-0036): every page `Button`, menu item or `AlertDialogTrigger` with `onClick` is a registered action (`RegistryActionButton` or a registered `data-action-id`), so it is also in Strg+K. A page change is a `<Link>` / `Button asChild`, not an action. Only switches that do not change data may carry `data-action-exempt="ui-state"` (reload, load more, filter, expand, wizard step, clear a drawing, open a file picker, local draft edits such as a damage marker that are only autosaved): anything that saves, sends, uploads, retries a send, deletes or books is registered. The guard accepts only the literal value `ui-state`, never together with a `data-action-id`; the review checks every new mark. Path exceptions exist only for pages without Strg+K (public, login, demo), each with a comment.
- No ad-hoc info icons: do not import lucide `Info` outside `info-hint.tsx` (guarded by `info-hint.guard.test.ts`). `InfoHint` is placed next to a heading, never inside it, once per column header or section, not per list row.

## Browser test or component test

- Playwright (`apps/core-web/e2e`) only for a flow across pages, for layout (overflow, position, viewport), or for something only a real browser shows (focus, drag, scroll, service worker, file download). First extend the existing spec of the page; one test may cover several scenarios.
- Everything else is a vitest component test, and needs no screenshot: input checks, formats, error, empty and disabled states, texts and languages, permissions of single controls, state logic, a flow inside one page or dialog with a mocked API, a new field, button or column. Do not repeat these cases in Playwright.
- New screen (a new page, dialog, drawer or tab, or a visible redesign of one): one screenshot of its normal state, in an existing spec where one fits.
- Every Playwright test you add or change attaches one named screenshot of its THEN state. One locale and one width per test: 375, unless the scenario is about another width.
- New specs follow "Writing a new spec" and "Flaky test guards" in `apps/core-web/e2e/README.md`.

## E2E screenshots

- Before writing or changing Playwright `testInfo.attach` screenshots in `apps/core-web/e2e`, or filling the PR body "Screenshots:" line, follow `.claude/skills/e2e-screenshots/SKILL.md`.

## Merging main into a PR branch (trial 2026-12-24, review 2027-01-07)

- Merge `origin/main` into a PR branch only when GitHub reports a conflict, when a required check fails because of a change already on `main`, or when the work needs something from `main`. Never as routine.
- Why: the ruleset of `main` does not require up-to-date branches and the merge queue tests each PR on top of `main`, while every merge restarts the full PR CI.

## Modern Web Guidance (optional)

- Optional reference for new UI building blocks and UX concepts; not mandatory for coding agents. Pinned, never `@latest`:
  `npx -y modern-web-guidance@1.0.3 search "<2-5 English words>"`, then `npx -y modern-web-guidance@1.0.3 retrieve <id>`.
- Search terms carry no framework or product names.
- Some guides need newer browser features: check iOS Safari 16 support before using a guide.
