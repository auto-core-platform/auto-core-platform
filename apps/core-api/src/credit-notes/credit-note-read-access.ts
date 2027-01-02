import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

/**
 * Roles that may read credit notes (list, detail, PDF, invoice credit-note list).
 * Writes use `CREDIT_NOTE_WRITE_ROLES` (AUT-1352).
 */
export const CREDIT_NOTE_READ_ROLES: ReadonlySet<string> = new Set([
  'OWNER',
  'ADMIN',
  'SALES',
  'ACCOUNTING',
]);

/** Role half of the read gate; the cursor list and count run it inside the scope-context snapshot. */
export function assertCreditNoteReadRole(
  tenantContext: TenantContextService,
): void {
  if (
    !CREDIT_NOTE_READ_ROLES.has(
      tenantContext.getAuthenticatedUser()?.role ?? '',
    ) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException('Tenant credit note read access is required.');
  }
}

/**
 * Single read gate for every credit-note read route. Role first, then the site check, so a
 * TECH/DEMO caller is refused even when the note's site would otherwise be visible.
 */
export async function assertCreditNoteReadAccess(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  siteId: string,
): Promise<void> {
  assertCreditNoteReadRole(tenantContext);
  await assertSiteReadAccess(prisma, tenantContext, tenantId, siteId);
}

/** Roles that may create, edit, finalize, void and generate the PDF of a credit note (AUT-1352). */
export const CREDIT_NOTE_WRITE_ROLES: ReadonlySet<string> = new Set([
  'OWNER',
  'ADMIN',
  'ACCOUNTING',
]);

/** Role half of the write gate; SALES, TECH and DEMO stay read-only or locked out. */
export function assertCreditNoteWriteRole(
  tenantContext: TenantContextService,
): void {
  if (
    !CREDIT_NOTE_WRITE_ROLES.has(
      tenantContext.getAuthenticatedUser()?.role ?? '',
    )
  ) {
    throw new ForbiddenException('Credit note write access is required.');
  }
}
