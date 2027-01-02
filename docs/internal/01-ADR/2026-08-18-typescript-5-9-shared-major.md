---
title: "ADR-0017: Shared TypeScript 7 Compiler With TS 6 Tooling Shim"
date: "2026-08-18"
status: accepted
deciders: "Engineering Team"
linear-project: "https://linear.app/auto-core-platform/project/maintenance-cd2557464590"
linear-milestone: "P2 — Consistency and DX"
tags:
  - adr
  - typescript
  - dx
  - tooling
---

# ADR-0017: Shared TypeScript 7 Compiler With TS 6 Tooling Shim

## Status

**Accepted** — 2026-08-18 (original 5.9 pin)  
**Amended** — 2026-08-25 (TypeScript 7 side-by-side migration)  
**Amended** — 2026-12-30 (compiler updated to TypeScript 7.1)  
**Amended** — 2027-01-01 (native lint backend for local checks only)

## Context

`apps/core-api` and `apps/core-web` previously pinned TypeScript **5.9** so OpenAPI-generated types, IDE services, ESLint parsers, and Nest tooling agreed on one compiler major.

TypeScript **7.0** ships a native Go compiler (`tsc` 7.x) but removes the programmatic compiler API that `typescript-eslint`, `ts-node`, and Nest bootstrap scripts still require. A naive Dependabot bump to `typescript@7` therefore breaks lint, OpenAPI generation, and CI.

Microsoft’s recommended interim approach is to run **TypeScript 7 for compilation** and keep a **TypeScript 6 API shim** for ecosystem tools until TS 7.1 exposes a stable programmatic API ([announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0)).

TypeScript **7.1** (2026-12-17) ships a new programmatic API under separate entry points (`typescript/sync`, `typescript/async`, `typescript/ast`). It does not replace the TS 6 API that our tools import from `typescript`, and `typescript-eslint` 8.79 (`typescript <6.1.0`) and `ts-jest` 29.4 (`<7`) still require it. `typescript-eslint` supports 7.1 only through an experimental backend and needs TS 6 installed next to it. The shim therefore stays.

## Decision Drivers

* One compiler major for `tsc` type-checking and emit in both apps.
* `typescript-eslint@8.x` peer range remains `>=4.8.4 <6.1.0` — must resolve `typescript` to the TS 6 shim.
* Nest/OpenAPI scripts need `emitDecoratorMetadata`; `tsx` alone is insufficient — keep `ts-node` on the TS 6 shim for those entrypoints.
* Simpler utility scripts can use `tsx` (no programmatic API).

## Decision

Adopt Microsoft’s side-by-side layout at the workspace root:

| Package | npm alias | Role |
|---------|-----------|------|
| `@typescript/native` | `npm:typescript@~7.1.2` | **Primary compiler** — the build and type check scripts call its `bin/tsc` |
| `typescript` | `npm:@typescript/typescript6@^6.0.2` | **Tooling shim** — satisfies `typescript-eslint`, `ts-node`, `ts-jest` peers; exposes `tsc6` |

**Build commands**

* `apps/core-api`: `tsc -p tsconfig.build.json` (TS 7)
* `apps/core-web`: `npm run typecheck && vite build`; `typecheck` is `tsc -b --checkers 1` (TS 7). One checker takes as long as the default four and needs about a third less memory; `incremental` stays off, because a changed locale file does not recheck the `t()` calls.

**Script runners**

* Prisma seed: `tsx prisma/seed.ts` (AUT-679 dropped `ts-node`); OpenAPI runs from the `tsc` build.
* Standalone scripts (lint, GCS, seeds helpers): `tsx`

**TS 7 config hygiene**

* Remove deprecated `baseUrl` from `tsconfig` paths (TS 7); paths remain relative to the config file.

**TS 7.1 update (2026-12-30)**

* Neither app needed a code or config change. 7.1 is stricter about type parameters in distributive conditional types and has new DOM types; both apps have 0 errors.
* `apps/core-api` emits the same JavaScript as with 7.0.2, including decorator metadata.
* Number of checkers for `apps/core-web`: with the `t()` signatures from PR #4210, `--checkers 1` stays the best value. One, two and four checkers take about the same time (28–30 s) and need 2.2, 2.7 and 3.1 GB.

**Native lint backend, local only (2027-01-01, AUT-4946)**

* `npm run check -- api-lint`, `npm run lint:changed` and `npm run verify:changed` run the type-aware backend rules with the experimental TypeScript 7 backend of `typescript-eslint` 8.79 (`TYPESCRIPT_ESLINT_EXPERIMENTAL_BACKEND=tsgo`). It is set in one place, `tools/checks/check-catalog.mjs`; how to switch it off is in the [runbook](../05-Runbooks/local-checks.md#lint).
* CI and the npm scripts of the workspaces keep the classic backend: it is the reference, and the experimental one may change in any release, including a patch.
* Both backends reported the same findings for all 7,655 linted backend files and for sample files that break each of the 23 type-aware rules. Only the order of types or properties inside two message texts differed. No rule of this repository uses type information itself, and the frontend lint has no type-aware rules.
* Compare both backends again with every update of `typescript-eslint` or `@typescript/native`.
* The TS 6 shim stays: the native backend needs it as well.

Do **not** merge raw Dependabot major bumps of `typescript` to 7.x without this shim layout.

**Architectural Components Affected:**

* Root `package.json` devDependencies and `overrides`
* `apps/core-api` / `apps/core-web` build scripts
* `cloudbuild*.yaml` migration helpers (`tsx`)
* ESLint in both apps (unchanged config; uses TS 6 shim via peer resolution; local type-aware lint also uses `@typescript/native`)

**Interface Changes:**

* None at runtime.

## Consequences

### Positive

- TS 7 native compiler speed and language semantics for `tsc` builds in both apps.
- ESLint and Jest (since AUT-4971 only the backend E2E specs) keep working via the TS 6 shim without forking parser config.
- OpenAPI generation and Prisma seeding remain stable on `ts-node`.

### Negative

- Two TypeScript packages in the tree until the tools support the new TS 7 API.
- `nest build` is replaced by direct `tsc` emit — Nest CLI watch/dev still bundles its own TS 5.9 for scaffolding only.
- Agents and docs must distinguish `tsc` (7) vs `tsc6` (6 shim).

### Neutral

- Patch/minor updates within `~7.1.2` and `^6.0.2` ranges remain allowed.
- Revisit when `typescript-eslint` works without TS 6 (tracked: [typescript-eslint#13496](https://github.com/typescript-eslint/typescript-eslint/issues/13496)) and `ts-jest` accepts TS 7.

## Alternatives Considered

| Option | Pros | Cons |
|--------|------|------|
| TS 7 compile + TS 6 shim (chosen) | Official migration path; lint/tests keep working | Dual package until the tools use the TS 7 API |
| Pin both apps to TS 5.9 | Smallest change | Misses TS 7; Nest/eslint already diverged from 5.9 |
| Force `typescript@7` everywhere | Single dependency | Breaks eslint, ts-node, ts-jest (PR #393) |

## Implementation Strategy

### Blast Radius

**Impact Scope**: Dev tooling only.

**Affected Components**:

- Root lockfile and overrides
- Build scripts in `apps/core-api`, `apps/core-web`
- `cloudbuild.yaml`, `cloudbuild.staging.yaml`
- ADR-0017 (this document), `agents.md`

**Risk Mitigation**:

- Run full PR Build Check workflow locally: lint, `tsc` build, unit tests, OpenAPI contract.
- Keep Dependabot `ignore` on `typescript` semver-major until the tools support TS 7.

### Reversibility

**Reversibility Level**: High — restore prior `package.json` / lockfile pins.

## Pragmatic Enforcer Analysis

- **Necessity**: High — TS 7 is the supported compile target; naive bumps break CI.
- **Complexity**: Medium — alias layout + script runner split.
- **Recommendation**: Approve side-by-side now; collapse to single `typescript@7` when eslint/ts-node support lands.

## References

- [TypeScript 7.0 announcement — side-by-side with TS 6](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0)
- [TypeScript 7.1 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-1/)
- PR #393 (closed — naive TS 7 bump)
- `typescript-eslint` TS 7 tracking: [#10940](https://github.com/typescript-eslint/typescript-eslint/issues/10940) (closed), [#13457](https://github.com/typescript-eslint/typescript-eslint/issues/13457) (7.1, closed), [#13496](https://github.com/typescript-eslint/typescript-eslint/issues/13496) (removing the TS 6 dependency)

---

## Linear Tracking

| Field | Value |
|-------|-------|
| Project | [Maintenance](https://linear.app/auto-core-platform/project/maintenance-cd2557464590) |
| Milestone | P2 — Consistency and DX |
| Issues | AUT-141 |
