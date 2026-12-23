# Repository instructions

Work in this repository. Implement only the requested change.

## Frontend Patterns / UX

- Hints the user needs to act, and legal/compliance texts, go into `InfoHint` (`apps/core-web/src/components/ui/info-hint.tsx`) and are never deleted when texts are shortened.
- Disabled primary buttons say why: every disabled primary action shows its reason as one short visible line directly under the button (`DisabledReason`, `apps/core-web/src/components/ui/disabled-reason.tsx`, linked with `aria-describedby`, DE/EN, about 60 characters), never only as `title` or tooltip. No reason line while the action is enabled; one line per button, not per row. Required fields carry the marker (`REQUIRED_LABEL_CLASS` or "Label *") and `aria-required`. One required rule per field across dialogs: private customers need Vorname and Nachname, business customers Firmenname.
- Action registry parity (`features/actions/registry-parity.test.ts`, ADR-0036): every page `Button`, menu item or `AlertDialogTrigger` with `onClick` is a registered action (`RegistryActionButton` or a registered `data-action-id`), so it is also in Strg+K. A page change is a `<Link>` / `Button asChild`, not an action. Only switches that do not change data may carry `data-action-exempt="ui-state"` (reload, load more, filter, expand, wizard step, clear a drawing, open a file picker, local draft edits such as a damage marker that are only autosaved): anything that saves, sends, uploads, retries a send, deletes or books is registered. The guard accepts only the literal value `ui-state`, never together with a `data-action-id`; the review checks every new mark. Path exceptions exist only for pages without Strg+K (public, login, demo), each with a comment.
- No ad-hoc info icons: do not import lucide `Info` outside `info-hint.tsx` (guarded by `info-hint.guard.test.ts`). `InfoHint` is placed next to a heading, never inside it, once per column header or section, not per list row.

## Browser test or component test

- Playwright (`apps/core-web/e2e`) only for a flow across pages, or for something only a real browser can show: layout, scrolling, focus, drag and drop, file or camera input, offline, reload.
- Input checks, number and date formats, error and empty texts, DE/EN texts, permissions of single controls and state logic: vitest component test next to the component, with one case per variant. Do not repeat these cases in Playwright.
- First extend the existing spec of the same page (search `apps/core-web/e2e` for its route). Add a spec file only when no spec covers the page or flow.
- One width per test. Use a second width only when the layout itself is the subject; do not loop a whole spec over widths or languages.
- A screenshot for the review is no reason for a new spec or an extra test: attach it in a test that already reaches the state.
- New specs follow "Writing a new spec" and "Flaky test guards" in `apps/core-web/e2e/README.md`.

## E2E screenshots

- Before writing or changing Playwright `testInfo.attach` screenshots in `apps/core-web/e2e`, or filling the PR body "Screenshots:" line, follow `.claude/skills/e2e-screenshots/SKILL.md`.

## Modern Web Guidance (optional)

- Optional reference for new UI building blocks and UX concepts; not mandatory for coding agents. Pinned, never `@latest`:
  `npx -y modern-web-guidance@1.0.3 search "<2-5 English words>"`, then `npx -y modern-web-guidance@1.0.3 retrieve <id>`.
- Search terms carry no framework or product names.
- Some guides need newer browser features: check iOS Safari 16 support before using a guide.
