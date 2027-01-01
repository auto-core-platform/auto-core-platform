---
title: "ADR-0060: Read-Only SQL Reports With Kysely"
date: "2027-01-01"
status: proposed
deciders: "Pending owner review"
linear-project: ""
linear-milestone: ""
tags:
  - adr
  - database
  - prisma
  - multi-tenancy
  - reporting
---

# ADR-0060: Read-Only SQL Reports With Kysely

## Status

**Proposed.** One report uses it: parts turnover in the workshop KPI report.

## Context

ADR-0013 and AUT-65 ban SQL outside Prisma, because raw SQL skips the tenant filter. The parts turnover report needs `SUM(quantity * cost_basis)` and running totals per bin. Prisma can do neither, so the API loaded every booking of the site since day one and added them up in Node. That grows with every booking, whatever range is asked for, and blocks other requests while it runs.

Measured with 100,000 bookings of one site (synthetic data, local PostgreSQL 16, median of 5 runs, parts turnover block only):

| Range | Before: time / Node CPU | After: time / Node CPU |
| --- | --- | --- |
| 1 month | 1955 / 1786 ms | 258 / 123 ms |
| 1 year | 2696 / 2392 ms | 357 / 172 ms |

Most of the gain comes from SQL. Reusing the date formatter in `siteDay` alone, without SQL, brings the time down to 1125 and 1985 ms. Kysely adds typed columns and a query tree in which the tenant filter can be forced.

## Decision

1. **Kysely only builds the query, Prisma runs it.** `ReadDbService.rows` (`apps/core-api/src/prisma/read-db/`) is the only way to run one. Kysely has no connection. So the shared pool, its timeouts, the release of connections, exact `Decimal` values and UTC dates are the same as for every other Prisma query.
2. **Selects only.** The guard has a list of allowed parts of a query. Writes, also inside `WITH`, row locks and everything else not on the list are refused.
3. **The tenant filter is added, not checked.** Every table after `FROM` or `JOIN`, at any depth, becomes `(select <listed columns> from t where tenant_id = $n)`. The tenant comes from the tenant context. Without one the query fails. Only tables and columns in `read-db.types.ts` can be read, and the type demands a `tenant_id`.
4. **The site filter is not automatic.** Each query writes it, and the caller checks the right to the site, as with Prisma. So CI fails for every new file that uses the read layer until a reviewer adds it to a list.
5. **Only a few fixed `sql` templates are allowed**, for example `a * b`. Each is a single expression, so it cannot call a function, name a table or add one after a comma. Functions come from a short list.
6. **`PrismaService` picks the connection, as for the other queries of the report.** Inside a transaction of `DryRunStorage` all of them run on that transaction and see its uncommitted rows. This is a real case: when a weekly report PDF needs approval, the approval creates the report inside such a transaction.
7. **Business rules stay in TypeScript.** SQL returns sums, and the first and last booking per part and kind of booking. Which booking counts as an issue or a receipt is decided in `part-last-movement.ts`. Starts of site days come from `localDateStartUtc` as values, so SQL knows no time zone. One thing exists twice: the search for the TRANSFER_OUT that belongs to a TRANSFER_IN.
8. **Version 0.29.x** of `kysely`, no helper packages and no code generator.

## When to use it

All of these must be true:

- It is a report that only reads.
- Prisma cannot express it, or a good Prisma version was measured and is still too slow.
- It gets a file `*.read-sql.ts`, entries in `approvedReadDbFiles` in `tenant-isolation-raw-sql.spec.ts` and in the [access inventory](../05-Runbooks/prisma-access-inventory.md).
- A database test with two tenants proves the isolation, and a comparison with the old calculation proves the figures.

Never use it for writes: the audit log, live updates and tenant checks of Prisma do not see them.

## Stop rule

This is a trial with one report. Do not move a second one before a review of this ADR says so. If no second report needs it by 2027-07-01, or if a Kysely update breaks the guard and the repair is not small, write the four queries as `Prisma.sql` templates under the raw query runbook and remove the package.

## Consequences

- The report no longer slows down with the number of bookings in Node. PostgreSQL still reads the whole ledger of the site.
- The parts of the block come from several queries, not from one snapshot. A booking saved in between can be in one figure and not yet in another until the next load.
- One report asks for up to six connections at once (before: three) of the ten in the pool, each for a much shorter time. With a much larger ledger, run the queries one after another.
- Kysely is below 1.0. The guard uses its query tree, so each update needs the specs of `read-db` and `test/parts-turnover.e2e-spec.ts`.

## Alternatives

- **Plain Prisma with `groupBy` by cost:** could give the sums, but not the running stock per day. That part stays in Node. Not measured.
- **`Prisma.sql` without Kysely:** the same SQL and less code for one report; no reason to expect another speed, but not measured. Every query must remember each tenant filter. Kysely is chosen for the forced filter, which only pays off if more reports follow.
- **Kysely with its own driver on the shared pool:** a second set of date and number parsers, and wrong or blocked reads inside a transaction.
