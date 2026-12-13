# Repository instructions

Work in this repository. Implement only the requested change.

## Frontend Patterns / UX

- Hints the user needs to act, and legal/compliance texts, go into `InfoHint` (`apps/core-web/src/components/ui/info-hint.tsx`) and are never deleted when texts are shortened.
- No ad-hoc info icons: do not import lucide `Info` outside `info-hint.tsx` (guarded by `info-hint.guard.test.ts`). `InfoHint` is placed next to a heading, never inside it, once per column header or section, not per list row.

## E2E screenshots

- Before writing or changing Playwright `testInfo.attach` screenshots in `apps/core-web/e2e`, or filling the PR body "Screenshots:" line, follow `.claude/skills/e2e-screenshots/SKILL.md`.

## Modern Web Guidance (optional)

- Optional reference for new UI building blocks and UX concepts; not mandatory for coding agents. Pinned, never `@latest`:
  `npx -y modern-web-guidance@1.0.3 search "<2-5 English words>"`, then `npx -y modern-web-guidance@1.0.3 retrieve <id>`.
- Search terms carry no framework or product names.
- Some guides need newer browser features: check iOS Safari 16 support before using a guide.
