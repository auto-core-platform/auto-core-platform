/**
 * AUT-934 / ADR-0038 §2: inventoried writers of effective access scope.
 * Keep in sync with `scope-epoch-writers.spec.ts`.
 */
export const REGISTERED_SCOPE_EPOCH_WRITER_PATHS = [
  'auth/scope-epoch-access-writes.ts',
  'landing-demo-access/landing-demo-access.cleanup.service.ts',
  'landing-demo-access/landing-demo-access.service.ts',
  // Registered only because the scan matches tenant.update; it writes online_booking_enabled, not access scope.
  'online-booking/online-booking.service.ts',
  // AUT-867 shadow-only writes (flags, authorization_version); authorization still reads the legacy role, so no epoch change.
  'permissions/shadow-backfill.ts',
  'permissions/shadow-roles.ts',
  'platform-admin/platform-admin.service.ts',
  'prisma/fixtures/clean-db.ts',
  'scripts/seed-landing-demo-tenant.ts',
  'site/legal-entity.service.ts',
  'site/site-lifecycle.service.ts',
  'site/site-membership.service.ts',
  'tenant-member/tenant-member.service.ts',
  'tenant-member/tenant-member.sites.ts',
  'tenant-role/tenant-member-role.service.ts',
] as const;
