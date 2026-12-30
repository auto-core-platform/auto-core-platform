# Runbook: SystemPrisma Allowlist

**Status:** Active
**Enforced by:** AUT-135 — typed wrapper in `apps/core-api/src/prisma/system-prisma.service.ts`
**ADR:** [ADR-0013: Row-Level Multi-Tenancy](../01-ADR/2026-04-15-row-level-multi-tenancy.md)

---

## Why SystemPrisma Is Narrow

`PrismaService` runs the tenant-isolation extension. `SystemPrismaService` does not — it exists for global identity tables and three jobs that cannot use request tenant context.

Calling it on a tenant model (for example `systemPrisma.customer`) silently bypasses isolation. The public type therefore exposes only allowlisted delegates. TypeScript rejects the rest; interactive `$transaction` clients are wrapped the same way at runtime.

---

## Allowed Delegates

| Delegate | Why |
|---|---|
| `tenant`, `user`, `platformAdmin` | Global identity (no `tenant_id`) |
| `tenantMember` | Membership join table for session + tenant-admin invites |
| `laborEntry` | Mechanic scheduler nightly cross-tenant close only |
| `financeSettings`, `inspectionTemplate`, `inspectionTemplateItem`, `vehicleEquipmentOption` | Platform-admin new-tenant bootstrap only; writes use the new tenant ID |
| `attendanceEvent` | HR attendance scheduler nightly close only |
| `agentPolicyRule` | Agent policy platform-default rows (`tenant_id` null) only |
| `workshopEstimateApprovalToken` | Public estimate approval link (ADR-0025 §7): one `findFirst` by the SHA-256 of the raw token before any tenant context exists. The token row names its tenant. Every later query runs through `PrismaService`. |
| `tenantApiKey` | Public API key verification only: one `findUnique` by key id before any tenant context exists (ADR-0026). The key row names its tenant. Every later query runs through `PrismaService`. |
| `landingDemoAccessRequest`, `landingDemoSignInGrant`, `publicRateLimitCounter` | AUT-547 public landing demo form (pre-tenant). Abuse counters are global. |
| `site`, `siteMembership` | AUT-547 demo user provisioning on the landing demo tenant only. |
| `notificationOutbox` | AUT-547 outbox writes in the same system transaction as demo access grants (tenant id on the row). |
| `auditLog.create` (transaction client only) | Membership role and active-state writes insert the audit row in the same transaction. The service does not expose `auditLog`. `tenant_id` is the calling user's tenant. |

Any new Prisma model is forbidden until it is added to `SYSTEM_PRISMA_MODEL_DELEGATES` **and** documented here with an explicit caller.

---

## Allowed Callers

The [implementation inventory](prisma-access-inventory.md#system-client) lists constructors and delegated uses separately. Its pre-context review item covers the public bootstrap flows. Recording a dependency does not authorize additional delegates.

| Caller | Delegates |
|---|---|
| `AuthSessionService` | `user` |
| `TenantMemberService` | `user`, `tenantMember`, `auditLog.create` (inside the membership transaction only) |
| `PlatformAdminService` | `tenant`, `financeSettings`, `inspectionTemplate`, `inspectionTemplateItem`, `vehicleEquipmentOption` (create-tenant transaction) |
| `MechanicSchedulerService` | `laborEntry` |
| `HrAttendanceSchedulerService` | `attendanceEvent`, `laborEntry`, `$executeRaw` (transaction client only, `lockEmployeeAttendance`, AUT-3003) |
| `AgentPolicyService` | `agentPolicyRule` (read platform defaults only) |
| `ApiKeyLookupService` | `tenantApiKey` (`findUnique` by id, pre-tenant key verification only; ADR-0026) |
| `PublicEstimateApprovalLookup` | `workshopEstimateApprovalToken` (`findFirst` by token hash, pre-tenant link lookup only; ADR-0025 §7) |
| `PublicOnlineBookingLookup` | `site` (`findFirst` filtered by the public slug of its online booking settings, pre-tenant lookup only; ADR-0041 §3) |
| `LandingDemoAccessService` | `landingDemoAccessRequest`, `landingDemoSignInGrant`, `publicRateLimitCounter`, `site`, `siteMembership`, `notificationOutbox`, `tenant`, `user`, `tenantMember` (AUT-547) |
| `LandingDemoAccessCleanupService` | `tenantMember`, `publicRateLimitCounter` (AUT-547 expiry job) |
| `OnlineBookingMailBrakes` | `publicRateLimitCounter` (platform-wide code mail cap per recipient, HMAC key only, no address and no tenant; purged after 24 h; ADR-0041 §4.1) |
| `NotificationOutboxWorkerService` | `tenant` (`findFirst` by id, reads `is_active` before a claim; ADR-0025) |
| `NotificationOutboxRecoveryService` | `tenant` (`findMany`: the tenant list and `is_active`, for the minute sweep; ADR-0025) |
| `NotificationOutboxRetentionService` | `tenant` (`findMany`: the tenant list, for the daily body purge; ADR-0025) |
| All core-api `@Cron` services (AUT-611) | `$queryRaw` / `$executeRaw` on the runtime pool **only** via `SystemPrismaService.withCronJobLock` for Postgres session advisory locks (not tenant data) |

Do not inject `SystemPrismaService` into feature modules (customers, workshop, inventory, …). Use `PrismaService`.
