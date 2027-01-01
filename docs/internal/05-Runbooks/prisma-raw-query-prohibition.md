# Runbook: Prisma Raw Query Prohibition

**Status:** Active  
**Enforced by:** AUT-65 — ESLint rule in `apps/core-api/eslint.config.mjs`  
**ADR:** [ADR-0013: Row-Level Multi-Tenancy](../01-ADR/2026-04-15-row-level-multi-tenancy.md)

---

## Why Raw Queries Are Banned

The application enforces row-level multi-tenancy through a Prisma Client Extension (`createTenantIsolationExtension`). Every Prisma operation — `findMany`, `create`, `update`, `delete`, `count`, etc. — automatically has `tenant_id` injected into the query by the extension.

**Raw query methods completely bypass this extension:**

| Banned method | Why |
|---|---|
| `prisma.$queryRaw()` | Executes arbitrary SQL — no tenant_id injection |
| `prisma.$queryRawUnsafe()` | Same, plus SQL injection risk |
| `prisma.$executeRaw()` | Executes arbitrary SQL — no tenant_id injection |
| `prisma.$executeRawUnsafe()` | Same, plus SQL injection risk |

A developer using any of these methods could accidentally read or write data belonging to a **different tenant** without any error or warning.

---

## What to Do Instead

### For data reads — use typed Prisma operations

```typescript
// ❌ Banned
const items = await prisma.$queryRaw<CatalogItem[]>`
  SELECT * FROM catalog_items WHERE sku = ${sku}
`;

// ✅ Correct — tenant_id is injected automatically
const items = await prisma.catalogItem.findMany({
  where: { sku },
});
```

### For data mutations — use typed Prisma operations

```typescript
// ❌ Banned
await prisma.$executeRaw`
  UPDATE invoices SET status = 'FINALIZED' WHERE id = ${id}
`;

// ✅ Correct — tenant_id scoping is guaranteed
await prisma.invoice.updateMany({
  where: { id, status: InvoiceStatus.DRAFT },
  data: { status: InvoiceStatus.FINALIZED },
});
```

### For DDL (schema changes) — use migrations

Raw SQL for **DDL operations** (ALTER TABLE, CREATE INDEX, etc.) is allowed **only** in Prisma migration files (`prisma/migrations/**/migration.sql`). These run outside the application context and are tenant-agnostic by design.

The ESLint rule does **not** apply to `prisma/migrations/`.

---

## ESLint Enforcement

The following selectors are banned via `no-restricted-syntax` in `apps/core-api/eslint.config.mjs`:

- `MemberExpression[property.name='$queryRaw']`
- `MemberExpression[property.name='$queryRawUnsafe']`
- `MemberExpression[property.name='$executeRaw']`
- `MemberExpression[property.name='$executeRawUnsafe']`

ESLint permits tagged templates on `tx` only for the six advisory lock functions listed in the two file overrides below the default rule. Each override retains the unsafe method bans and the other syntax restrictions. The raw SQL audit checks the file, enclosing function, method and count independently.

---

## Escape Hatch: Cross-Tenant Admin Queries

There are legitimate scenarios requiring cross-tenant access, such as:

- Billing reports across all tenants
- Support tooling (reading a specific record regardless of tenant)
- Data migration scripts

The **approved escape hatch** is a privileged internal service that instantiates a **plain `new PrismaClient()`** without the isolation extension applied:

```typescript
// privileged-admin.service.ts
// This service must undergo separate architectural review before use.
// It MUST NOT be used from any public-facing API endpoint.
const rawClient = new PrismaClient();
const allTenants = await rawClient.tenant.findMany();
```

**Rules for the escape hatch:**
1. Only usable from an internal/admin service explicitly reviewed and approved
2. Must NEVER be accessible from public API endpoints or request-scoped code
3. Must be documented and its usage logged
4. Not in scope for AUT-65 — requires a separate architectural review (see ADR-0013)

---

## Approved Exception: Tenant-Scoped Read-Probe Existence Checks (AUT-846)

A literal `prisma.$queryRaw` call is allowed in `src/` for a **read-only existence probe that the typed Prisma API cannot express**, i.e. a per-key `EXISTS` with early exit over a batch of ids. Typed alternatives (`findMany`, `groupBy`, `distinct`) either issue one query per key (N+1) or scan every matching row of the largest job. Precedent: `apps/core-api/src/import/import-undo.helpers.ts` (`findUndoableJobIds`, cited by AUT-846).

The exception holds **only** while all three conditions are met:

1. **Tagged template only.** The query is a `Prisma.sql` tagged-template `$queryRaw` (`Prisma.sql` plus `Prisma.join` for id lists is fine). Never `$queryRawUnsafe` / `$executeRawUnsafe`, and never SQL assembled by string concatenation or template interpolation outside `Prisma.sql`.
2. **Bound tenant filter.** `tenant_id` is filtered with the tenant id as a **bound parameter** in every predicate that reads a tenant-scoped table (for AUT-846: `import_job_rows` and `catalog_price_histories`). A predicate missing that filter is a blocker, not a note.
3. **Visible, single-line suppression naming the ticket.** Each call site is preceded by exactly one line of the form
   `// eslint-disable-next-line no-restricted-syntax -- <TICKET>: <why the typed Prisma API is not enough>; tenant_id bound in both predicates, ids via Prisma.join.`
   The same pattern is already used for set-based writes at `apps/core-api/src/import/import-apply-sequence-fill.ts` (AUT-623).

Evasions of the gate are not an exception: computed member access (`client['$queryRaw']`), re-export shims, or a wrapper function that hides the literal call defeats the `no-restricted-syntax` selector and is a definition-of-done violation.

This category covers **reads only**. It is not an alternative to the cross-tenant escape hatch above, and it does not license raw mutations — those keep the existing set-based-write precedent.

---

## Approved exception: read-only reports with Kysely (ADR-0060)

[ADR-0060](../01-ADR/2027-01-01-read-only-sql-reports-with-kysely.md) says when a report may use SQL and when to stop. Today only the parts turnover report does.

- Write the queries in a file `*.read-sql.ts` next to the report and run them with `ReadDbService.rows`. No other file may import `kysely`.
- `ReadDbService` adds `tenant_id` from the tenant context to every table. **Write the site filter yourself.**
- A new table or column goes into `src/prisma/read-db/read-db.types.ts`. Use the database names and check `@map` in the schema.
- When the guard refuses a function or a `sql` template, first look for a Kysely method. Extend the lists in `tenant-read-guard.ts` only with functions that have no side effects and run no SQL text, and with templates that are a single expression.
- `rows` is the only approved use of `$queryRawUnsafe` for application data. Its SQL text comes from the Kysely compiler after the guard, and values are parameters.
- Every new file that builds or runs such a query needs an entry in `approvedReadDbFiles` in `tenant-isolation-raw-sql.spec.ts` and in the access inventory, a database test with two tenants and a comparison with the old result.

---

## Approved exception for transaction advisory locks

Use the functions in `src/prisma/locks/advisory-lock.ts` on the caller's open transaction. They bind every key and access no tables. The domain owns the key format, tenant and site scope, and acquisition order. Preserve the hash function and key space when changing a caller so concurrent versions still contend for the same lock.

`lockAttendanceOfEvent` in `src/hr/hr-attendance-lock.ts` resolves the employee and locks it in one tenant-filtered statement. Keep its key identical to `lockEmployeeAttendance`. Cron jobs use separate session locks on a dedicated connection.

## CI Pipeline

The [access inventory](prisma-access-inventory.md#raw-sql) records the current sites, including inherited bracket bindings and the purchase savepoint adapter. Existing entries are limited to those uses. The binding style does not establish a precedent for new calls.

`apps/core-api/src/prisma/tenant-isolation-raw-sql.spec.ts` checks the TypeScript syntax tree against `approvedRawSql` by source file, nearest enclosing named function or method, operation and count. It covers direct and literal bracket access, destructuring, calls through the current named binding helpers, and `query` calls on a `pg` pool or client. It includes fixture helpers in the inventory. The separate tenant check still runs on application sources.

For a new exception, document the reason, the owning ticket, the scope of each table read or write and the value bindings here. Obtain explicit review of the exception and the corresponding test entry in the same PR. Remove obsolete entries when deleting a call. A matching inventory does not validate the SQL text, trace arbitrary aliases or establish site authorization.

The ESLint check runs in the **Backend Lint** job of `.github/workflows/build.yaml` (`npm run lint`), and `lint:prisma-tenant` in the **Backend Typecheck, Build and Guards** job. Both are inputs to the **Backend Build and Test** required check. `npm run lint` runs ESLint **without** `--fix`, so committed violations fail the job instead of being rewritten only in CI.

Any PR that introduces a banned raw query method under `apps/core-api/src` will fail that backend job. Seed, test, and script files may remain exempt from `no-restricted-syntax`; application code in `src/` must stay banned.

To run locally (same command as CI):

```bash
npm --prefix apps/core-api run lint
```
