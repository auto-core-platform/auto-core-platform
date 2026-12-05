# Repository instructions

Work in this repository. Implement only the requested change.

## Frontend Patterns / UX

- Hints the user needs to act, and legal/compliance texts, go into `InfoHint` (`apps/core-web/src/components/ui/info-hint.tsx`) and are never deleted when texts are shortened.
- No ad-hoc info icons: do not import lucide `Info` outside `info-hint.tsx` (guarded by `info-hint.guard.test.ts`). `InfoHint` is placed next to a heading, never inside it, once per column header or section, not per list row.
