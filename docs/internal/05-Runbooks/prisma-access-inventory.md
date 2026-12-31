# Prisma access inventory

Snapshot of `apps/core-api` at `75c6f518a`, 2026-12-30. Paths below are relative to that workspace. Line numbers locate the original matches. CI uses function names and multiplicities so moving lines does not require approval.

## Raw SQL

The [raw query runbook](prisma-raw-query-prohibition.md) governs changes. Each approval covers only the recorded use. The list includes legacy adapters, fixture helpers and type references. The CI allowlist covers actual method references and calls through the current bound helpers. “Bound use” gives the additional line numbers of statements or helper calls that use the binding.

```sh
rg --no-ignore -n -g '!*.spec.ts' '\$(queryRaw|executeRaw)(Unsafe)?\b' src
```

The search returned 94 matching lines in 61 files. The first table groups all lines in files that reference the API at runtime, including any associated types. The remaining matches follow the table.

**T** means the query explicitly constrains the tenant. **S** means it also includes a site predicate. A site ID or an advisory lock key describes the lock target. Neither a lock nor this inventory establishes a caller's permission. Where only T is shown, authorization for site-owned data must be established by the enclosing operation. The reviewed application statements use tagged templates or Prisma SQL fragments except for the purchase savepoint commands. A dynamic identifier is distinct from a bound value.

| File and matching lines | Method | Purpose | Scope or lock material |
|---|---|---|---|
| `src/cash-register/austria/at-register-lock.ts:16` (bound use 19) | `$queryRaw` | Try the register advisory lock | register key |
| `src/credit-notes/credit-notes.service.ts:1826` | `$queryRaw` | Lock the original invoice for crediting | T |
| `src/customer-consent/customer-consent.service.ts:766` | `$queryRaw` | Lock consent state by controller and customer | T |
| `src/customer/customer-propose-pending.ts:67` | `$executeRaw` | Serialize proposal idempotency | tenant key |
| `src/domain-event-store/domain-event-store.service.ts:20` (bound use 37) | `$executeRaw` | Order the tenant event stream | tenant key |
| `src/e-invoice/inbound/supplier-e-invoice-check.service.ts:148` (bound use 153) | `$executeRaw` | Serialize received invoices with one number per company | tenant and company key |
| `src/finance/fiscal-lock.helpers.ts:48` | `$queryRaw` | Lock fiscal settings | T |
| `src/hr/hr-attendance-lock.ts:3,21,32` (bound use 23, 33) | `$executeRaw` | Lock an employee or resolve the attendance event for locking | tenant key, T |
| `src/import/import-apply-sequence-fill.ts:19,35` | `$executeRaw` | Fill apply order for both import modes | T in both inner and outer predicates |
| `src/import/import-undo.helpers.ts:35,250,257` | `$queryRaw` | Probe row and price-list undo eligibility | T in all three EXISTS predicates |
| `src/inspection-catalog/inspection-catalog-activation-lock.ts:31,41` (bound use 42) | `$executeRaw` | Serialize inspection catalog activation | tenant and site key |
| `src/integrations/autoscan/scanner-write.service.ts:171` (bound use 175) | `$executeRaw` | Serialize scanner writes | tenant key |
| `src/inventory-count/inventory-count-overlap.ts:16` (bound use 21) | `$executeRaw` | Prevent overlapping inventory counts | tenant and site key |
| `src/inventory-count/inventory-count-posting.service.ts:253` (bound use 259) | `$queryRaw` | Lock stock rows in deterministic batches | T + S |
| `src/inventory/atp.service.ts:142,179,263` | `$executeRaw` | Reserve, release and deduct on-hand stock | T on stock and location, S on location |
| `src/inventory/catalog-item-numbers.ts:90` (bound use 95) | `$executeRaw` | Serialize catalog number allocation | tenant key |
| `src/inventory/delivery-note-duplicate.ts:34` (bound use 39) | `$executeRaw` | Prevent duplicate delivery notes | tenant key |
| `src/inventory/guarded-price-operation-locks.ts:12,55` (bound use 17, 21, 32, 33, 73) | `$executeRaw`, `$queryRaw` | Set local timeout, lock price changes and claim stale journal entries | transaction settings, tenant key, T |
| `src/inventory/inventory-valuation.service.ts:153,162,177,430` (bound use 155, 164, 179, 438) | `$executeRaw`, `$queryRaw` | Lock and update valuations in batches | tenant keys, T on valuation rows |
| `src/inventory/location-deletion.helpers.ts:148` | `$queryRaw` | Lock the active site for location writes | T + site ID |
| `src/inventory/stock-move.service.ts:56` (bound use 57) | `$queryRaw` | Lock stock for a move | T + location IDs |
| `src/invoices/invoice-creation.helpers.ts:487` | `$queryRaw` | Lock invoiced workshop tasks | T + task IDs |
| `src/invoices/invoice-ownership.resolver.ts:124,134,144` | `$queryRaw` | Lock sales, workshop and vehicle sale sources | T + S for each source |
| `src/invoices/invoice-snapshot-commit.service.ts:113` | `$queryRaw` | Lock the invoice for snapshot commit | T |
| `src/invoices/invoice-snapshot-v2.helpers.ts:247` | `$queryRaw` | Lock the legal entity branding asset | T + legal entity |
| `src/mechanic/mechanic-task-transitions.ts:346` | `$queryRaw` | Lock the task during labor completion | T |
| `src/parts-requisition/parts-requisition-lifecycle.locking.ts:15,31,46,81,97` | `$queryRaw` | Lock requisition dependencies in order | T, fixed table set for generic lock |
| `src/permissions/authorization-lock.ts:11,31` (bound use 32) | `$executeRaw` | Serialize authorization changes | tenant key |
| `src/prisma/fixtures/clean-db.ts:1190` | `$queryRaw` | Discover tables in the cleanup fixture | schema metadata |
| `src/prisma/fixtures/legacy-migration-purge-flag.ts:7` (bound use 11) | `$executeRaw` | Enable the migration purge fixture | transaction setting |
| `src/prisma/system-prisma.types.ts:87,121,154` | `$executeRaw` | Forward the transaction method | adapter, no statement here |
| `src/purchase/purchase-invoice.helpers.ts:440` (bound use 445) | `$executeRaw` | Serialize bill numbers for a vendor | tenant key |
| `src/purchase/purchase-lock.helpers.ts:49` | `$queryRaw` | Lock purchase dependencies | T, fixed table set |
| `src/purchase/purchase-order-create-savepoint.ts:19,21` (bound use 22, 26) | `$executeRawUnsafe` | Set or roll back the purchase number savepoint | transaction control, internal attempt number |
| `src/sales/delivery/sales-delivery-lock.ts:59` | `$queryRaw` | Lock the delivery of a sales order for a return | T + S |
| `src/sales/helpers/invoice-inventory.helpers.ts:345` | `$queryRaw` | Lock stock for sale invoicing | T |
| `src/settlement/settlement.service.ts:1223` | `$queryRaw` | Lock the settlement register | T + S |
| `src/site/document-retarget.helpers.ts:141` | `$queryRaw` | Lock the selected sites for retargeting | T + site IDs, fixed lock modes |
| `src/site/site-default-mark.ts:13` (bound use 18) | `$executeRaw` | Serialize first-site selection | tenant key |
| `src/stock-transfer/stock-transfer-line-validation.helpers.ts:216` | `$queryRaw` | Lock the stock transfer lines' stock rows | T |
| `src/stock-transfer/stock-transfer-site-lock.service.ts:19` | `$queryRaw` | Lock both sites of a transfer | T + site IDs |
| `src/vehicle-stock/vehicle-stock-move.service.ts:250,271` | `$queryRaw` | Lock vehicles and related sales | T, site projected on vehicle |
| `src/vehicle/listing-export/autoscout24-dms/autoscout24-dms-sync-lock.ts:9` | `$queryRaw` | Lock listing sync state | T |
| `src/warranty-claim/warranty-claim.service.ts:500,672` | `$queryRaw` | Lock a warranty claim and its line items | T |
| `src/workshop/workshop-bring-limit.ts:108` (bound use 109) | `$executeRaw` | Serialize a workshop drop-off interval | site and slot key |
| `src/workshop/workshop-catalog-line.service.ts:317` | `$queryRaw` | Lock the editable workshop order | T |
| `src/workshop/workshop-check-in-lock.helpers.ts:16,33` | `$queryRaw` | Lock the workshop order and check-in | T |
| `src/workshop/workshop-check-in-orphan-upload-cleanup.ts:74` | `$queryRaw` | Lock the media row during cleanup | T |
| `src/workshop/workshop-order-completion-lock.ts:24` (bound use 26) | `$executeRaw` | Serialize order completion | tenant key |
| `src/workshop/workshop-pick-parts.service.ts:146` | `$queryRaw` | Lock the selected picking dependencies | T, selected table identifier |
| `src/workshop/workshop-register-lock.ts:21` (bound use 29) | `$executeRaw` | Serialize register intake | tenant key |
| `src/workshop/workshop-task.helpers.ts:505,521` | `$queryRaw` | Lock tasks using order ownership or generic rows | T + S through order, T for generic lock |

### Statements on the `pg` driver

These calls bypass Prisma and its tenant extension. The CI allowlist records them as `query`. It leaves out `ctx.query(ctx.args)`, the continuation of a Prisma extension in `src/prisma/prisma-audit.extension.ts`.

```sh
rg --no-ignore -n -g '!*.spec.ts' '\.query\s*(<[^>]*>)?\(' src
```

| File and line | Purpose | Scope or lock material |
|---|---|---|
| `src/domain-event-store/domain-event-visibility.ts:144` | Read visible domain events in stream order | T. S only when the caller passes `siteIds` (member feed); service jobs read all sites of the tenant |
| `src/scheduler/cron-job-advisory-lock.ts:22` | Try the advisory lock of a scheduled job | job key |
| `src/scheduler/cron-job-advisory-lock.ts:34` | Release the advisory lock of a scheduled job | job key |

### Other matches

- `src/agent-proposal/agent-proposal.spec.support.ts:47` (test double)
- `src/finance/legal-entity-finance-settings.spec.support.ts:112` (test double)
- `src/import/import.service.spec.support.ts:132,532` (test double)
- `src/mcp/mcp-write-dry-run.contract.adapters.spec.support.ts:200,201` (test double)
- `src/mcp/mcp-write-dry-run.contract.pipeline.spec.support.ts:196,197` (test double)
- `src/mechanic/mechanic.spec.support.ts:76,77` (test double)
- `src/permissions/shadow-roles.ts:11` (type only)
- `src/site/site.service.spec.support.ts:84` (test double)
- `src/workshop/workshop-estimate.service.spec.support.ts:132,164` (test double)
- `src/workshop/workshop.spec.support.ts:211,212,257` (test double)

## System client

The [system client runbook](system-prisma-allowlist.md) governs delegate access. This index separates the 54 files with constructor injection from helpers that receive a client, provider registrations, test support and incidental references. Each file appears once. The constructor lines locate the dependencies.

```sh
rg --no-ignore -n -g '!*.spec.ts' 'SystemPrisma(Service|Client|TransactionClient)|systemPrisma' src
```

| File and representative line | Use | Purpose |
|---|---|---|
| `src/agent-policy/agent-policy-rule.spec.support.ts:38` | Test support | Test double for default policy lookup |
| `src/agent-policy/agent-policy-rule.store.ts:20` | Helper | Read platform policy defaults |
| `src/agent-policy/agent-policy.service.ts:52` | Constructor | Supply the policy store with the global client |
| `src/auth/auth-session.service.ts:184` | Constructor | Resolve sign-in, membership, tenant and active site |
| `src/auth/scope-context/scope-context-logout.service.ts:28` | Constructor | Resolve logout membership for the session scope |
| `src/auth/user-access-status.service.ts:10` | Constructor | Update access status transactionally |
| `src/auth/user-locale-preferences.service.ts:54` | Constructor | Read and save the user's language |
| `src/cash-register/austria/register-duties.service.ts:61` | Constructor | Coordinate register duty jobs |
| `src/cash-register/germany/export/german-export.job.ts:17` | Constructor | Schedule German register exports |
| `src/cash-register/payment/register-recovery.service.ts:46` | Constructor | Coordinate register recovery |
| `src/common/services/site-context.service.ts:14` | Constructor | Validate session and explicit site memberships |
| `src/common/services/user-active-tenant.ts:20` | Helper | Write the user's active tenant and site together |
| `src/customer-consent/customer-consent-retention.service.ts:22` | Constructor | Run consent retention per tenant |
| `src/customer-consent/customer-consent.module.ts:33` | Module | Register the system client for consent |
| `src/customer-consent/customer-consent.service.ts:77` | Constructor | Resolve unsubscribe tokens |
| `src/customer/notes/customer-note-retention.service.ts:18` | Constructor | Run customer note retention |
| `src/document-branding/document-branding-extraction-recovery.service.ts:22` | Constructor | Coordinate branding extraction recovery |
| `src/document-branding/document-branding-tenant-recovery-cron.ts:8` | Helper | Iterate tenants for branding recovery |
| `src/document-branding/document-branding-upload-recovery.runner.ts:24` | Constructor | Supply the upload recovery runner |
| `src/domain-event-consumer/domain-event-consumer-recovery.service.ts:19` | Constructor | Recover domain event consumers per tenant |
| `src/e-invoice/e-invoice-publication.service.ts:53` | Constructor | Coordinate publication of structured invoices |
| `src/hr/hr-attendance-scheduler.service.ts:72` | Constructor | Schedule attendance processing |
| `src/import/import-purge-worker.service.ts:35` | Constructor | Resolve the tenant for the import purge worker |
| `src/import/import-retention.service.ts:24` | Constructor | Coordinate import retention |
| `src/import/import-undo.service.ts:158` | Constructor | Process import undo jobs per tenant |
| `src/import/import-upload-retention.service.ts:17` | Constructor | Schedule import upload retention |
| `src/import/import-worker-orchestration.ts:65` | Helper | Orchestrate import workers across tenants |
| `src/import/import.service.spec.support.ts:112` | Test support | Import service test double |
| `src/import/import.service.ts:115` | Constructor | Supply the import worker orchestration |
| `src/inventory/guarded-price/guarded-price-ops-job.service.ts:101` | Constructor | Recover guarded price jobs per tenant |
| `src/landing-demo-access/landing-demo-access.cleanup.service.ts:18` | Constructor | Expire demo access and clean up limits |
| `src/landing-demo-access/landing-demo-access.service.ts:141` | Constructor | Provision demo access and sign-in grants |
| `src/landing-demo-access/landing-demo-sign-in-grant.service.ts:21` | Constructor | Redeem demo grants and check memberships |
| `src/landing-demo-access/public-rate-limit.store.ts:32` | Constructor | Maintain public rate-limit counters |
| `src/mcp/mcp-capabilities.service.spec.support.ts:149` | Test support | Test double for MCP capabilities |
| `src/mcp/mcp-capabilities.service.ts:75` | Constructor | Read user settings for MCP capabilities |
| `src/mcp/mcp-user-locale.service.ts:11` | Constructor | Resolve the MCP user's language |
| `src/mechanic/mechanic-scheduler.service.ts:25` | Constructor | Coordinate mechanic labor scheduling |
| `src/notifications/notification-outbox-recovery.service.ts:39` | Constructor | Recover outbox work per tenant |
| `src/notifications/notification-outbox-retention.service.ts:21` | Constructor | Apply outbox retention per tenant |
| `src/notifications/notification-outbox-worker.service.ts:122` | Constructor | Resolve the tenant for outbox delivery |
| `src/online-booking/online-booking-mail-brakes.ts:28` | Constructor | Limit public booking mail |
| `src/online-booking/online-booking-request-expiry.service.ts:38` | Constructor | Expire booking requests per tenant |
| `src/online-booking/online-booking-retention.service.ts:92` | Constructor | Coordinate booking retention |
| `src/online-booking/public-online-booking.lookup.ts:29` | Constructor | Resolve the public booking site and booking settings |
| `src/pdf-worker/worker-prisma.module.ts:23` | Module | Provide the worker's system client |
| `src/permissions/shadow-backfill.ts:36` | Helper | Backfill shadow roles for every tenant (script) |
| `src/platform-admin/platform-admin.service.ts:78` | Constructor | Administer platform tenants and memberships |
| `src/platform-admin/platform-tenant-onboarding.ts:28` | Helper | Load onboarding and owner data for platform administration |
| `src/prisma/prisma.module.ts:22` | Module | Provide the API's system client |
| `src/prisma/system-prisma.service.ts:45` | Infrastructure | Define the system client |
| `src/prisma/system-prisma.types.ts:109` | Infrastructure | Constrain the transaction client and delegate types |
| `src/prisma/ui-audit-seed/ui-audit-admin-employee.ts:60` | Seed | Resolve the UI audit seed user |
| `src/prisma/ui-audit-seed/ui-audit-context.ts:62` | Seed | Get the UI audit seed context |
| `src/prisma/ui-audit-seed/ui-audit-mechanic.ts:22` | Seed | Resolve the UI audit mechanic |
| `src/public-api/api-keys/api-key-lookup.service.ts:28` | Constructor | Resolve credentials for API key verification |
| `src/public-api/webhooks/webhook-delivery-runner.service.ts:21` | Constructor | Coordinate webhook delivery per tenant |
| `src/push/push-delivery.service.ts:88` | Constructor | Resolve recipient membership and sites for push delivery |
| `src/push/push-device-cleanup.service.ts:24` | Constructor | Clean up devices against membership state |
| `src/registration-intake/registration-intake-byte-purge.service.ts:16` | Constructor | Purge expired registration intake bytes |
| `src/registration-intake/registration-intake-expiry.service.ts:17` | Constructor | Expire registration intake records |
| `src/scheduler/cron-job-lock.test-helpers.ts:2` | Test support | Cron lock test double |
| `src/scheduler/run-for-each-tenant.ts:11` | Helper | Run scheduled work with each tenant's context |
| `src/scheduler/scheduled-job.service.ts:23` | Constructor | Track scheduled job execution |
| `src/signature/signature-dispatch-worker.controller.ts:18` | Comment | Comment documenting use of the scoped client |
| `src/signature/signature-evidence-retention.service.ts:49` | Constructor | Coordinate signature evidence retention |
| `src/signature/signature-reconcile.service.ts:39` | Constructor | Coordinate signature reconciliation |
| `src/signature/signature-sync.service.ts:41` | Constructor | Coordinate signature synchronization |
| `src/site/site-removal.guard.ts:19` | Helper | Check the remaining sites of a member before removal |
| `src/site/site-restore.ts:4` | Helper | Restore the last active site after a tenant switch |
| `src/stock-transfer/stock-transfer-reservation-expiry.service.ts:20` | Constructor | Expire stock transfer reservations per tenant |
| `src/tenant-member/tenant-member.invite.ts:6` | Helper | Find or link the user of an invitation |
| `src/tenant-member/tenant-member.service.ts:134` | Constructor | Manage membership and active tenant transitions |
| `src/tenant-member/tenant-member.sites.ts:5` | Helper | Replace the site memberships of a member |
| `src/vehicle/listing-export/autoscout24-dms/autoscout24-dms-deactivation-retry.service.ts:19` | Constructor | Retry listing deactivation per tenant |
| `src/workshop-command/workshop-command-session-retention.service.ts:20` | Constructor | Apply workshop command session retention |
| `src/workshop/public-estimate-approval/public-estimate-approval.lookup.ts:21` | Constructor | Resolve a public estimate approval token |
| `src/workshop/workshop-check-in-orphan-upload-cleanup.service.ts:17` | Constructor | Schedule cleanup of orphaned workshop uploads |

### Follow-up issue for the platform team · pre-context lookups

Review the minimum projection and subsequent tenant handoff for the intentional public entry points below. These bootstrap operations resolve a tenant before a session or worker context exists. No unauthorized access is asserted here.

- API key verification — `src/public-api/api-keys/api-key-lookup.service.ts:33`.
- Booking site resolution — `src/online-booking/public-online-booking.lookup.ts:32`.
- Estimate approval token — `src/workshop/public-estimate-approval/public-estimate-approval.lookup.ts:26`.
- Consent unsubscribe token — `src/customer-consent/customer-consent.service.ts:429`.

For acceptance, document the permitted input, minimal returned fields and handoff for each lookup. Verify with synthetic tenants that an invalid token or inactive owner cannot initiate a tenant operation. Review demo provisioning and sign-in separately at `src/landing-demo-access/landing-demo-access.service.ts:226` and `src/landing-demo-access/landing-demo-sign-in-grant.service.ts:28`. Verify that the configured demo tenant and the one-time grant bound the operation.
