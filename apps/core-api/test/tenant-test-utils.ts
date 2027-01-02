import type {
  Employee,
  EmployeeRole,
  Prisma,
  TenantMemberRole,
} from '@prisma/client';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { enableLegacyMigrationPurgeFlag } from '../src/prisma/fixtures/legacy-migration-purge-flag.js';
import { TenantContextStorage } from '../src/common/services/tenant-context.storage.js';
import { PrismaTransactionContext } from '../src/prisma/prisma-transaction-context.js';
import { randomUUID } from 'node:crypto';

export const HR_TEST_ANNUAL_LEAVE_MINUTES = 12875;
export const HR_TEST_WEEK_LEAVE_MINUTES = 2850;
export const HR_TEST_THREE_DAY_LEAVE_MINUTES = 1710;
export const HR_TEST_REMAINING_AFTER_WEEK_MINUTES = 10025;
export const HR_TEST_ALLOWANCE_30_MINUTES = 15450;
export const HR_TEST_CARRYOVER_5_MINUTES = 2575;

const DEFAULT_WORKDAY_SCHEDULE = {
  is_working: true,
  start_time: '07:30',
  end_time: '17:00',
  break_minutes: 0,
} as const;

const DEFAULT_SCHEDULE_DAYS = [
  { weekday: 1, ...DEFAULT_WORKDAY_SCHEDULE },
  { weekday: 2, ...DEFAULT_WORKDAY_SCHEDULE },
  { weekday: 3, ...DEFAULT_WORKDAY_SCHEDULE },
  { weekday: 4, ...DEFAULT_WORKDAY_SCHEDULE },
  { weekday: 5, ...DEFAULT_WORKDAY_SCHEDULE },
  {
    weekday: 6,
    is_working: true,
    start_time: '08:00',
    end_time: '12:00',
    break_minutes: 0,
  },
  {
    weekday: 7,
    is_working: false,
    start_time: null,
    end_time: null,
    break_minutes: 0,
  },
] as const;

export type TestTenantResult = {
  tenantId: string;
  firebaseUid: string;
  email: string;
  role: TenantMemberRole;
};

type TestTokenFactory = {
  createTestToken: (overrides?: {
    sub?: string;
    email?: string;
    tenantId?: string;
    role?: string;
    platformRole?: string;
    iss?: string;
    auth_time?: number;
  }) => string;
};

function buildTestTenantIdentity(tenantId: string) {
  return {
    userId: 'e2e-test-user',
    email: 'e2e@test.local',
    tenantId,
    role: 'ADMIN',
  } as const;
}

export function runWithTenantContext<T>(
  tenantId: string,
  fn: () => T,
  identity?: {
    userId?: string;
    email?: string;
    role?: string;
    activeSiteId?: string | null;
  },
): T {
  const setUser = () => {
    TenantContextStorage.setUser({
      ...buildTestTenantIdentity(tenantId),
      ...identity,
    });
  };

  const activeUser = TenantContextStorage.getUser();
  if (activeUser?.tenantId === tenantId) {
    return Promise.resolve(fn()) as T;
  }

  return new Promise<T>((resolve, reject) => {
    TenantContextStorage.run(() => {
      setUser();
      Promise.resolve(fn()).then(resolve, reject);
    });
  }) as T;
}

export function createTestAuthToken(
  authService: TestTokenFactory,
  tenant: TestTenantResult,
  overrides: {
    sub?: string;
    email?: string;
    tenantId?: string;
    role?: string;
    platformRole?: string;
    iss?: string;
    auth_time?: number;
  } = {},
): string {
  return authService.createTestToken({
    sub: tenant.firebaseUid,
    email: tenant.email,
    tenantId: tenant.tenantId,
    role: tenant.role,
    ...overrides,
  });
}

/**
 * Creates a fresh user with a single active membership for the tenant and
 * returns a test bearer token for it. Used by e2e specs that need non-admin
 * callers (OWNER/SALES/TECH) without hand-rolling the user + membership rows.
 */
export async function createMemberBearer(
  prisma: PrismaService,
  authService: TestTokenFactory,
  tenant: TestTenantResult,
  role: TenantMemberRole,
): Promise<string> {
  const slug = role.toLowerCase();
  const firebaseUid = `e2e-${slug}-${tenant.tenantId}`;
  const email = `${slug}-${tenant.tenantId}@example.com`;
  await withoutTenantContext(prisma).user.create({
    data: {
      firebaseUid,
      email,
      active_tenant_id: tenant.tenantId,
      active_site_id: null,
      memberships: {
        create: { tenant_id: tenant.tenantId, role, is_active: true },
      },
    },
    select: { id: true },
  });
  return `Bearer ${createTestAuthToken(authService, {
    ...tenant,
    firebaseUid,
    email,
    role,
  })}`;
}

/** `createMemberBearer` for a member who works on `siteId` (membership and active site). */
export async function createSiteMemberBearer(
  prisma: PrismaService,
  authService: TestTokenFactory,
  tenant: TestTenantResult,
  role: TenantMemberRole,
  siteId: string,
): Promise<string> {
  const bearer = await createMemberBearer(prisma, authService, tenant, role);
  const member = await prisma.user.update({
    where: {
      firebaseUid: `e2e-${role.toLowerCase()}-${tenant.tenantId}`,
    },
    data: { active_site_id: siteId },
    select: { id: true },
  });
  await createTenantAwarePrisma(prisma, tenant.tenantId).siteMembership.create({
    data: {
      tenant_id: tenant.tenantId,
      user_id: member.id,
      site_id: siteId,
      is_active: true,
    },
  });
  return bearer;
}

export async function seedTestEmployee(
  prisma: PrismaService,
  params: {
    tenantId: string;
    name: string;
    role: EmployeeRole;
    isActive?: boolean;
    userId?: string | null;
    annualLeaveMinutes?: number;
    hiredOn?: Date;
    sortOrder?: number;
  },
): Promise<Employee> {
  const annualLeaveMinutes =
    params.annualLeaveMinutes ?? HR_TEST_ANNUAL_LEAVE_MINUTES;
  const effectiveFrom = params.hiredOn ?? new Date();

  const employee = await prisma.employee.create({
    data: {
      tenant_id: params.tenantId,
      name: params.name,
      role: params.role,
      is_active: params.isActive ?? true,
      sort_order: params.sortOrder ?? 0,
      annual_leave_minutes: annualLeaveMinutes,
      ...(params.userId !== undefined && { user_id: params.userId }),
      ...(params.hiredOn !== undefined && { hired_on: params.hiredOn }),
    },
  });

  await prisma.employeeWorkSchedule.create({
    data: {
      tenant_id: params.tenantId,
      employee_id: employee.id,
      effective_from: effectiveFrom,
      days: {
        create: DEFAULT_SCHEDULE_DAYS.map((day) => ({
          weekday: day.weekday,
          is_working: day.is_working,
          start_time: day.start_time,
          end_time: day.end_time,
          break_minutes: day.break_minutes,
        })),
      },
    },
  });

  return employee;
}

/**
 * Resolves the tenant's MAIN site id (created by createTestTenant or the
 * backfill migration). Throws if the tenant has no site.
 */
export async function resolveTestMainSiteId(
  prisma: PrismaService,
  tenantId: string,
): Promise<string> {
  const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);
  const site = await tenantPrisma.site.findFirstOrThrow({
    where: { tenant_id: tenantId, code: 'MAIN' },
    select: { id: true },
  });
  return site.id;
}

export async function seedTestTenantMember(
  prisma: PrismaService,
  params: {
    tenantId: string;
    userId: string;
    role?: TenantMemberRole;
  },
): Promise<void> {
  await withoutTenantContext(prisma).user.update({
    where: { id: params.userId },
    data: {
      // Ruling 11: writing active_tenant_id must null active_site_id in the
      // same update (or be absent) so the composite FK is never violated.
      active_tenant_id: params.tenantId,
      active_site_id: null,
      memberships: {
        create: {
          tenant_id: params.tenantId,
          role: params.role ?? 'ADMIN',
          is_active: true,
        },
      },
    },
  });
}

export async function createTestPlatformAdmin(
  prisma: PrismaService,
  options: { email?: string; firebaseUid?: string } = {},
): Promise<{ userId: string; firebaseUid: string; email: string }> {
  const unique = randomUUID();
  const firebaseUid = options.firebaseUid ?? `e2e-platform-${unique}`;
  const email = options.email ?? `e2e-platform-${unique}@example.com`;

  const user = await prisma.user.create({
    data: {
      firebaseUid,
      email,
      platformAdmin: {
        create: {
          role: 'SUPER_ADMIN',
          is_active: true,
        },
      },
    },
    select: {
      id: true,
      email: true,
    },
  });

  return {
    userId: user.id,
    firebaseUid,
    email: user.email,
  };
}

export async function cleanupTestUsers(
  prisma: PrismaService,
  userIds: string[],
): Promise<void> {
  if (userIds.length === 0) {
    return;
  }

  await prisma.platformAdmin.deleteMany({
    where: { user_id: { in: userIds } },
  });

  await Promise.all(
    userIds.map((userId) =>
      withoutTenantContext(prisma).user.update({
        where: { id: userId },
        data: {
          active_tenant_id: null,
          active_site_id: null,
          memberships: {
            deleteMany: {},
          },
        },
      }),
    ),
  );

  await prisma.user.deleteMany({
    where: { id: { in: userIds } },
  });
}

function formatTenantCreationError(slug: string, error: unknown): Error {
  let details = String(error);
  let code = 'unknown';
  let meta = 'null';

  if (error instanceof Error) {
    details = error.message;
  }
  if (error && typeof error === 'object') {
    const errorObj = error as Record<string, unknown>;
    if (
      typeof errorObj.code === 'string' ||
      typeof errorObj.code === 'number'
    ) {
      code = String(errorObj.code);
    }
    if (errorObj.meta !== undefined) {
      meta = JSON.stringify(errorObj.meta);
    }
  }
  return new Error(
    `[createTestTenant] Failed to create tenant slug='${slug}' code=${code} meta=${meta}: ${details}`,
    { cause: error },
  );
}

async function createTenantRecord(
  prisma: PrismaService,
  slug: string,
  unique: string,
): Promise<{ id: string }> {
  try {
    return await prisma.tenant.create({
      data: {
        id: randomUUID(),
        name: `E2E Tenant ${unique}`,
        slug,
        is_active: true,
      },
      select: {
        id: true,
      },
    });
  } catch (error) {
    throw formatTenantCreationError(slug, error);
  }
}

async function seedTenantMainSite(
  tenantPrisma: any,
  tenantId: string,
  userId: string,
  unique: string,
): Promise<void> {
  const legalEntity = await tenantPrisma.legalEntity.create({
    data: {
      tenant_id: tenantId,
      name: `E2E GmbH ${unique}`,
      country_iso: 'AT',
      is_active: true,
    },
  });
  const site = await tenantPrisma.site.create({
    data: {
      tenant_id: tenantId,
      legal_entity_id: legalEntity.id,
      code: 'MAIN',
      name: `E2E Site ${unique}`,
      timezone: 'Europe/Vienna',
      slot_minutes: 30,
      holiday_country_iso: 'AT',
      is_active: true,
    },
  });
  await tenantPrisma.siteMembership.create({
    data: {
      tenant_id: tenantId,
      user_id: userId,
      site_id: site.id,
      is_active: true,
    },
  });
  await tenantPrisma.workshopOpeningHour.createMany({
    data: DEFAULT_SCHEDULE_DAYS.map((day) => ({
      tenant_id: tenantId,
      site_id: site.id,
      weekday: day.weekday,
      is_closed: !day.is_working,
      open_time: day.start_time ?? '07:30',
      close_time: day.end_time ?? '17:00',
    })),
    skipDuplicates: true,
  });
  await tenantPrisma.storageLocation.createMany({
    data: [
      {
        tenant_id: tenantId,
        site_id: site.id,
        code: 'TRANSIT',
        name: 'In Transit',
        type: 'in_transit',
        is_system: true,
      },
      {
        tenant_id: tenantId,
        site_id: site.id,
        code: 'LOT',
        name: 'Vehicle Lot',
        type: 'vehicle_lot',
        is_system: false,
      },
    ],
    skipDuplicates: true,
  });
  await tenantPrisma.user.update({
    where: { id: userId },
    data: { active_site_id: site.id },
  });
}

export async function createTestTenant(
  prisma: PrismaService,
  prefix = 'e2e-tenant',
): Promise<TestTenantResult> {
  const unique = `${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
  const slug = `${prefix}-${unique}`;

  const tenant = await createTenantRecord(prisma, slug, unique);

  const firebaseUid = `e2e-user-${tenant.id}`;
  const email = `e2e-${tenant.id}@example.com`;
  const role: TenantMemberRole = 'ADMIN';

  const createdUser = await withoutTenantContext(prisma).user.create({
    data: {
      firebaseUid,
      email,
      active_tenant_id: tenant.id,
      memberships: {
        create: {
          tenant_id: tenant.id,
          role,
          is_active: true,
        },
      },
    },
    select: { id: true },
  });

  // Multi-Location foundation: one LegalEntity + one MAIN Site + membership
  // so every e2e tenant has a working site (backfill equivalent).
  const tenantPrisma = createTenantAwarePrisma(prisma, tenant.id);
  await seedTenantMainSite(tenantPrisma, tenant.id, createdUser.id, unique);

  // Import source: create a default legacy-dms source so tests can import without setup
  await tenantPrisma.importSource.create({
    data: { tenant_id: tenant.id, key: 'legacy-dms', label: 'Legacy DMS' },
  });

  return {
    tenantId: tenant.id,
    firebaseUid,
    email,
    role,
  };
}

export async function purgeTestInventoryTransactions(
  prisma: PrismaService,
  tenantId: string,
): Promise<void> {
  await runWithTenantContext(tenantId, async () => {
    await prisma.$transaction(async (tx) => {
      await enableLegacyMigrationPurgeFlag(tx);
      await tx.inventoryTransaction.deleteMany({
        where: {
          tenant_id: tenantId,
          reversal_of_transaction_id: { not: null },
        },
      });
      await tx.inventoryTransaction.deleteMany({
        where: { tenant_id: tenantId },
      });
    });
  });
}

/** audit_logs is append-only (AUT-2197): test cleanup deletes inside a transaction that sets the purge flag. */
export async function deleteAuditLogsForTest(
  prisma: PrismaService,
  tenantId?: string,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('acp.allow_purge', 'on', true)`;
    if (tenantId) {
      await tx.$executeRaw`DELETE FROM audit_logs WHERE tenant_id = ${tenantId}`;
    } else {
      await tx.$executeRaw`DELETE FROM audit_logs`;
    }
  });
}

/** Tables that tests fill with 1,000 rows or more and whose Prisma deletes are audited. */
type BulkSeededTable =
  | 'invoices'
  | 'sales_orders'
  | 'purchase_invoices'
  | 'purchase_orders'
  | 'workshop_orders'
  | 'workshop_estimates'
  | 'workshop_estimate_versions'
  | 'vehicles'
  | 'vehicle_sales'
  | 'customers'
  | 'catalog_items'
  | 'vendors'
  | 'vehicle_transport_claims'
  | 'vehicle_arrival_damages'
  | 'vehicle_arrival_checks';

/**
 * Plain SQL on purpose: an audited `deleteMany` reads every row and writes one
 * audit log per row inside a 5 s transaction. With 2,000 rows on a busy runner
 * that expires, and the cleanup drops those audit logs again anyway.
 */
export async function deleteTenantRows(
  prisma: PrismaService,
  table: BulkSeededTable,
  tenantId: string,
): Promise<void> {
  await prisma.$executeRawUnsafe(
    `DELETE FROM ${table} WHERE tenant_id = $1`,
    tenantId,
  );
}

export async function purgeTestDunningNotices(
  prisma: PrismaService,
  tenantId: string,
): Promise<void> {
  // Dunning notices are delete-protected; test cleanup removes them with the purge flag.
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('acp.allow_purge', 'on', true)`;
    await tx.$executeRaw`DELETE FROM dunning_notice_positions WHERE tenant_id = ${tenantId}`;
    await tx.$executeRaw`DELETE FROM dunning_notices WHERE tenant_id = ${tenantId}`;
    await tx.$executeRaw`DELETE FROM dunning_approvals WHERE tenant_id = ${tenantId}`;
    await tx.$executeRaw`DELETE FROM dunning_notice_sequences WHERE tenant_id = ${tenantId}`;
  });
}

export async function cleanupTestTenantGraph(
  prisma: PrismaService,
  tenantId: string,
): Promise<void> {
  const tenantPrisma = createTenantAwarePrisma(prisma, tenantId);

  await tenantPrisma.webhookDelivery.deleteMany({});
  await purgeTestDunningNotices(prisma, tenantId);
  await runWithTenantContext(tenantId, async () => {
    await prisma.$transaction(async (tx) => {
      await enableLegacyMigrationPurgeFlag(tx);
      await tx.inventoryCountEntry.deleteMany({
        where: { tenant_id: tenantId },
      });
      await tx.inventoryCountLine.deleteMany({
        where: { tenant_id: tenantId },
      });
      await tx.inventoryCount.deleteMany({ where: { tenant_id: tenantId } });
      await tx.inventoryCountSequence.deleteMany({
        where: { tenant_id: tenantId },
      });
    });
  });
  await tenantPrisma.putawayLine.deleteMany({});
  await tenantPrisma.scannerReceiptReversal.deleteMany({});
  await tenantPrisma.scannerReceipt.deleteMany({});
  await tenantPrisma.webhookEndpoint.deleteMany({});
  await tenantPrisma.scannerRequestLog.deleteMany({});
  await tenantPrisma.scannerStorageMapping.deleteMany({});
  await tenantPrisma.scannerUserLink.deleteMany({});
  await tenantPrisma.scannerInstallation.deleteMany({});
  await tenantPrisma.scannerIntegration.deleteMany({});
  await tenantPrisma.tyreWheelReading.deleteMany({});
  await tenantPrisma.tyreMeasurement.deleteMany({});
  await tenantPrisma.vehicleDocument.deleteMany({});
  await tenantPrisma.tyreStorageMedia.deleteMany({});
  await tenantPrisma.vehicleParty.deleteMany({});
  await tenantPrisma.vehicleNotice.deleteMany({});
  await tenantPrisma.pickerlContactLog.deleteMany({});
  await tenantPrisma.customerDunningBlock.deleteMany({});
  await tenantPrisma.customerMerge.deleteMany({});
  await tenantPrisma.invoiceDunningState.deleteMany({});
  await tenantPrisma.staffTask.deleteMany({});
  await tenantPrisma.customerNote.deleteMany({});
  await tenantPrisma.vehicleInspectionRecord.deleteMany({});
  await tenantPrisma.inspectionExchangeEvent.deleteMany({});
  await tenantPrisma.externalInspectionResult.deleteMany({});
  await tenantPrisma.inspectionExchangeImport.deleteMany({});
  await tenantPrisma.inspectionReportIdentity.deleteMany({});
  await tenantPrisma.inspectionMeasurement.deleteMany({});
  await tenantPrisma.inspectionMeasurementImport.deleteMany({});
  await tenantPrisma.inspectionMeasurementIdentity.deleteMany({});
  await tenantPrisma.inspectionDeviceEvidence.deleteMany({});
  await tenantPrisma.inspectionDeviceSource.deleteMany({});
  await tenantPrisma.inspectionSourceConnection.deleteMany({});
  await tenantPrisma.inspectionFindingReference.deleteMany({});
  await tenantPrisma.inspectorEvidenceRevision.deleteMany({});
  await tenantPrisma.inspectionSupportEvent.deleteMany({});
  await tenantPrisma.inspectionCatalogueImport.deleteMany({});
  await tenantPrisma.tenantInspectionCatalogueActivation.deleteMany({});
  await tenantPrisma.inspectionCatalogueEntry.deleteMany({});
  await tenantPrisma.inspectionCatalogueVersion.deleteMany({});
  await tenantPrisma.vehicleLedgerEntry.deleteMany({});
  await tenantPrisma.creditNoteItem.deleteMany({});
  // They point at credit notes, invoice lines, invoices and delivery lines.
  await tenantPrisma.invoiceDeliveryLine.deleteMany({});
  await tenantPrisma.creditNote.deleteMany({});
  await tenantPrisma.creditNoteSequence.deleteMany({});
  await tenantPrisma.invoiceItem.deleteMany({});
  await tenantPrisma.vehicleDeposit.deleteMany({});
  await tenantPrisma.invoiceDownPayment.deleteMany({});
  await tenantPrisma.invoiceDelivery.deleteMany({});
  await tenantPrisma.invoiceWriteOff.deleteMany({});
  await tenantPrisma.payment.deleteMany({});
  await tenantPrisma.customerAdvance.deleteMany({});
  await tenantPrisma.bankIgnoreRule.deleteMany({});
  await deleteTenantRows(prisma, 'invoices', tenantId);
  await tenantPrisma.invoiceSequence.deleteMany({});
  // Deliveries point at order lines, stock bookings, customers and users.
  await tenantPrisma.salesDeliveryStockBooking.deleteMany({});
  await tenantPrisma.salesDeliveryReturn.deleteMany({});
  await tenantPrisma.salesDeliveryLine.deleteMany({});
  await tenantPrisma.salesDelivery.deleteMany({});
  await tenantPrisma.salesDeliverySequence.deleteMany({});
  await tenantPrisma.salesOrderItem.deleteMany({});
  await deleteTenantRows(prisma, 'sales_orders', tenantId);
  await tenantPrisma.vehicleSaleLine.deleteMany({});
  await tenantPrisma.vehicleNovaEntry.deleteMany({});
  await tenantPrisma.vehicleSale.deleteMany({});
  await tenantPrisma.vehiclePurchasePayment.deleteMany({});
  await tenantPrisma.vehiclePurchase.deleteMany({});
  // Reversal rows point at the booking they undo.
  await tenantPrisma.inventoryRevaluation.deleteMany({
    where: { reverses_id: { not: null } },
  });
  await tenantPrisma.inventoryRevaluation.deleteMany({});
  await tenantPrisma.purchaseInvoicePayment.deleteMany({});
  await tenantPrisma.supplierReturnCredit.deleteMany({});
  await tenantPrisma.supplierReturnLine.deleteMany({});
  await tenantPrisma.supplierReturn.deleteMany({});
  await tenantPrisma.supplierReturnRule.deleteMany({});
  await tenantPrisma.supplierReturnSequence.deleteMany({});
  await tenantPrisma.vendorCreditNote.deleteMany({});
  await tenantPrisma.purchaseInvoiceLine.deleteMany({});
  await deleteTenantRows(prisma, 'purchase_invoices', tenantId);
  await purgeTestInventoryTransactions(prisma, tenantId);
  await tenantPrisma.stockTransferCommand.deleteMany({});
  await tenantPrisma.stockTransferLine.deleteMany({});
  await tenantPrisma.stockTransfer.deleteMany({});
  await tenantPrisma.partsReservation.deleteMany({});
  await tenantPrisma.partsRequisitionLine.deleteMany({});
  await tenantPrisma.partsRequisition.deleteMany({});
  await tenantPrisma.catalogItemDefaultLocation.deleteMany({});
  await tenantPrisma.inventoryStock.deleteMany({});
  await tenantPrisma.inventoryValuation.deleteMany({});
  await tenantPrisma.purchaseReceiptLine.deleteMany({});
  await tenantPrisma.purchaseReceipt.deleteMany({});
  await tenantPrisma.purchaseOrderItem.deleteMany({});
  await deleteTenantRows(prisma, 'purchase_orders', tenantId);
  await tenantPrisma.workshopMedia.deleteMany({});
  await tenantPrisma.workshopRepairOrder.deleteMany({});
  await tenantPrisma.workshopCheckInAddendum.deleteMany({});
  await tenantPrisma.workshopCheckIn.deleteMany({});
  await tenantPrisma.workshopInspectionItem.deleteMany({});
  await tenantPrisma.workshopInspection.deleteMany({});
  await tenantPrisma.warrantyClaimDocument.deleteMany({});
  await tenantPrisma.warrantyClaimLine.deleteMany({});
  await tenantPrisma.workshopTaskLineItem.deleteMany({});
  await tenantPrisma.laborEntry.deleteMany({});
  await tenantPrisma.workshopSafetyDefect.deleteMany({});
  await tenantPrisma.workshopVoiceNoteDraft.deleteMany({});
  await tenantPrisma.voiceNoteRateLimit.deleteMany({});
  await tenantPrisma.workshopTask.deleteMany({});
  await tenantPrisma.warrantyClaim.deleteMany({});
  await tenantPrisma.warrantyApprovalRequest.deleteMany({});
  await tenantPrisma.loanerProtocolSignature.deleteMany({});
  await tenantPrisma.loanerTermsVersion.deleteMany({});
  await tenantPrisma.repairOrderTermsVersion.deleteMany({});
  await tenantPrisma.loanerBooking.deleteMany({});
  await tenantPrisma.loanerVehicle.deleteMany({});
  await tenantPrisma.workshopEstimateApproval.deleteMany({});
  await tenantPrisma.customerConsent.deleteMany({
    where: { signature_request_id: { not: null } },
  });
  await tenantPrisma.customerPrivacyNoticeReceipt.deleteMany({});
  await tenantPrisma.signatureRequestEvent.deleteMany({});
  await tenantPrisma.signatureRequest.deleteMany({});
  await tenantPrisma.autosignConnection.deleteMany({});
  await tenantPrisma.privacyDeclarationTemplateVersion.deleteMany({});
  await tenantPrisma.privacyDeclarationTemplate.deleteMany({});
  await tenantPrisma.workshopEstimateOverrun.deleteMany({});
  await tenantPrisma.workshopEstimateBrandAssetReference.deleteMany({});
  await tenantPrisma.workshopEstimateApprovalToken.deleteMany({});
  await tenantPrisma.workshopEstimateVersion.deleteMany({});
  await tenantPrisma.workshopEstimate.deleteMany({});
  await tenantPrisma.workshopEstimateSequence.deleteMany({});
  await prisma.$executeRawUnsafe(
    `DELETE FROM notification_outbox WHERE tenant_id = $1`,
    tenantId,
  );
  // Tyre events point at workshop orders through a composite foreign key whose
  // ON DELETE SET NULL cannot null tenant_id, so they must go first.
  await tenantPrisma.tyreSetOutboundAssignment.deleteMany({});
  await tenantPrisma.tyreSetPreparation.deleteMany({});
  await tenantPrisma.tyreSetDisposal.deleteMany({});
  await tenantPrisma.tyreSetDocument.deleteMany({});
  await tenantPrisma.tyreSetEvent.deleteMany({});
  await tenantPrisma.tyreSet.deleteMany({});
  // AUT-4603: claims and checks name the repair order and the carrier.
  await deleteTenantRows(prisma, 'vehicle_transport_claims', tenantId);
  await deleteTenantRows(prisma, 'vehicle_arrival_damages', tenantId);
  await deleteTenantRows(prisma, 'vehicle_arrival_checks', tenantId);
  await deleteTenantRows(prisma, 'workshop_orders', tenantId);
  await tenantPrisma.httpIdempotencyKey.deleteMany({});
  await tenantPrisma.workshopBookingRequestIdempotency.deleteMany({});
  await tenantPrisma.workshopBookingRequest.deleteMany({});
  await tenantPrisma.workshopAltchaChallenge.deleteMany({});
  await tenantPrisma.bay.deleteMany({});
  await tenantPrisma.workshopKpiTarget.deleteMany({});
  await tenantPrisma.workshopOnlineBookingSettings.deleteMany({});
  await tenantPrisma.workshopAppointmentType.deleteMany({});
  await tenantPrisma.inspectionTemplateItem.deleteMany({});
  await tenantPrisma.inspectionTemplate.deleteMany({});
  await tenantPrisma.attendanceCorrectionRequest.deleteMany({});
  await tenantPrisma.attendanceEvent.deleteMany({});
  await tenantPrisma.leaveRequest.deleteMany({});
  await tenantPrisma.employeeLeaveBalance.deleteMany({});
  await tenantPrisma.employeeWorkScheduleDay.deleteMany({});
  await tenantPrisma.employeeWorkSchedule.deleteMany({});
  await tenantPrisma.employeeProductivity.deleteMany({});
  await tenantPrisma.employee.deleteMany({});
  await tenantPrisma.laborFitment.deleteMany({});
  await tenantPrisma.laborOperation.deleteMany({});
  await tenantPrisma.laborCategory.deleteMany({});
  await tenantPrisma.tyreStorageSettings.deleteMany({});

  await runWithTenantContext(tenantId, async () => {
    await prisma.$transaction(async (tx) => {
      await enableLegacyMigrationPurgeFlag(tx);
      await tx.legacyDocumentLine.deleteMany({
        where: { tenant_id: tenantId },
      });
      await tx.legacyDocument.deleteMany({
        where: { tenant_id: tenantId },
      });
      await tx.importJob.updateMany({
        where: { tenant_id: tenantId },
        data: { migration_run_id: null },
      });
      await tx.migrationRun.deleteMany({
        where: { tenant_id: tenantId },
      });
    });
  });

  await tenantPrisma.importJobRow.deleteMany({});
  await tenantPrisma.externalIdMapping.deleteMany({});
  await tenantPrisma.importJob.deleteMany({});
  await tenantPrisma.importMappingProfile.deleteMany({});
  await tenantPrisma.agentPolicyRule.deleteMany({});
  await tenantPrisma.customerConsent.deleteMany({});
  await tenantPrisma.customerConsentUnsubscribeToken.deleteMany({});
  await tenantPrisma.customerCommunicationState.deleteMany({});
  await tenantPrisma.customerContactPoint.deleteMany({});
  await tenantPrisma.vehicleEquipmentSelection.deleteMany({});
  await tenantPrisma.vehicleEquipmentFreeTextItem.deleteMany({});
  await tenantPrisma.vehicleMedia.deleteMany({});
  await tenantPrisma.vehicleTestDrive.deleteMany({});
  await deleteTenantRows(prisma, 'vehicles', tenantId);
  await tenantPrisma.vehicleEquipmentOption.deleteMany({});
  await tenantPrisma.catalogOemConcernMake.deleteMany({});
  await tenantPrisma.catalogOemConcern.deleteMany({});
  await tenantPrisma.vehicleMakeAlias.deleteMany({});
  await tenantPrisma.catalogProviderSettings.deleteMany({});
  await tenantPrisma.partsPriceRule.deleteMany({});
  await tenantPrisma.partsPriceListItem.deleteMany({});
  await tenantPrisma.partsPriceList.deleteMany({});
  await tenantPrisma.warrantyBrandSetting.deleteMany({});
  await tenantPrisma.costBearerPayer.deleteMany({});
  await tenantPrisma.vehicleOrderDocument.deleteMany({});
  await tenantPrisma.vehicleOrderCustomerChange.deleteMany({});
  await tenantPrisma.vehicleOrderDateChange.deleteMany({});
  await tenantPrisma.vehicleOrderOption.deleteMany({});
  await tenantPrisma.vehicleOrder.deleteMany({});
  await deleteTenantRows(prisma, 'customers', tenantId);
  await tenantPrisma.laborPriceGroupRate.deleteMany({});
  await tenantPrisma.laborPriceGroup.deleteMany({});
  await tenantPrisma.inventoryPriceOperation.deleteMany({});
  await tenantPrisma.vendorArticle.deleteMany({});
  await deleteTenantRows(prisma, 'catalog_items', tenantId);
  await tenantPrisma.partsGroup.deleteMany({});
  await tenantPrisma.partsPriceGroup.deleteMany({});
  await tenantPrisma.revenueGroup.deleteMany({});
  await tenantPrisma.vendorOrderSetting.deleteMany({});
  await tenantPrisma.orderFileFormat.deleteMany({});
  await deleteTenantRows(prisma, 'vendors', tenantId);
  await tenantPrisma.storageLocation.deleteMany({});
  await tenantPrisma.brand.deleteMany({});
  await tenantPrisma.workshopHoliday.deleteMany({});
  await tenantPrisma.workshopOpeningHour.deleteMany({});
  await tenantPrisma.domainEvent.deleteMany({});
  await tenantPrisma.siteMembership.deleteMany({});
  await tenantPrisma.site.deleteMany({});
  await tenantPrisma.accountingExport.deleteMany({});
  await tenantPrisma.accountingManualBooking.deleteMany({});
  await tenantPrisma.legalEntityAccountingProfile.deleteMany({});
  await tenantPrisma.legalEntity.deleteMany({});
  await tenantPrisma.financeSettings.deleteMany({});

  const memberships = await tenantPrisma.tenantMember.findMany({
    select: { user_id: true },
  });
  const userIds = [
    ...new Set(memberships.map((membership) => membership.user_id)),
  ];
  await tenantPrisma.endedSessionLineage.deleteMany({});
  await tenantPrisma.tenantMember.deleteMany({});
  await tenantPrisma.tenantRole.deleteMany({});
  await cleanupTestUsers(prisma, userIds);

  await prisma.$executeRawUnsafe(
    `DELETE FROM agent_policy_rules WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM decision_shadow_logs WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM agent_proposals WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM agent_action_logs WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM mcp_write_command_receipts WHERE tenant_id = $1`,
    tenantId,
  );
  await deleteAuditLogsForTest(prisma, tenantId);
  await prisma.$executeRawUnsafe(
    `DELETE FROM tenant_api_keys WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM workshop_estimate_sequences WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM purchase_order_sequences WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM purchase_invoice_sequences WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM tyre_set_sequences WHERE tenant_id = $1`,
    tenantId,
  );
  for (const table of [
    'push_devices',
    'push_preferences',
    'push_role_defaults',
  ]) {
    await prisma.$executeRawUnsafe(
      `DELETE FROM ${table} WHERE tenant_id = $1`,
      tenantId,
    );
  }
  await prisma.$executeRawUnsafe(
    `DELETE FROM import_sources WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.$executeRawUnsafe(
    `DELETE FROM domain_event_consumer_progress WHERE tenant_id = $1`,
    tenantId,
  );
  await prisma.tenant.deleteMany({ where: { id: tenantId } });
}

function wrapDelegateWithTenantContext<T extends object>(
  delegate: T,
  tenantId: string,
): T {
  return new Proxy(delegate, {
    get(target, prop, receiver) {
      const member = Reflect.get(target, prop, receiver);
      if (typeof member !== 'function') {
        return member;
      }

      return (...args: unknown[]) =>
        runWithTenantContext(tenantId, async () => {
          const result = Reflect.apply(
            member as (...args: unknown[]) => unknown,
            target,
            args,
          );
          return await Promise.resolve(result);
        });
    },
  });
}

/** The client behind each tenant-aware proxy. */
const tenantAwareBases = new WeakMap<object, object>();

/**
 * The same client outside any tenant context, for writes to global models (users with their
 * memberships). The tenant guard refuses those inside a tenant context, as it should.
 */
export function withoutTenantContext<T extends object>(prisma: T): T {
  const base = (tenantAwareBases.get(prisma) ?? prisma) as T;
  return new Proxy(base, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      return value && typeof value === 'object'
        ? wrapDelegateWithoutTenantContext(value)
        : value;
    },
  });
}

function wrapDelegateWithoutTenantContext<T extends object>(delegate: T): T {
  return new Proxy(delegate, {
    get(target, prop, receiver) {
      const member = Reflect.get(target, prop, receiver) as unknown;
      if (typeof member !== 'function') return member;
      return (...args: unknown[]) =>
        TenantContextStorage.run(
          async () => (await Reflect.apply(member, target, args)) as unknown,
        );
    },
  });
}

function extractBasePrismaClient<T extends object>(prisma: T): T {
  if (!prisma || typeof prisma !== 'object') {
    return prisma;
  }
  if ('client' in prisma) {
    const wrapped = prisma as { client?: unknown };
    if (wrapped.client && typeof wrapped.client === 'object') {
      return wrapped.client as T;
    }
  }
  return prisma;
}

function wrapTransactionCallback(
  callback: (tx: unknown) => unknown,
  tenantId: string,
) {
  return async (tx: unknown) =>
    runWithTenantContext(tenantId, async () =>
      PrismaTransactionContext.run(
        tx as Prisma.TransactionClient,
        async () => await callback(tx),
      ),
    );
}

function createTransactionProxy(
  value: (...args: unknown[]) => unknown,
  target: object,
  tenantId: string,
) {
  return (first: unknown, ...rest: unknown[]) => {
    if (typeof first === 'function') {
      const callback = first as (tx: unknown) => unknown;
      return Reflect.apply(value, target, [
        wrapTransactionCallback(callback, tenantId),
        ...rest,
      ]);
    }
    return runWithTenantContext(tenantId, () =>
      Reflect.apply(value, target, [first, ...rest]),
    );
  };
}

function createFunctionProxy(
  value: (...args: unknown[]) => unknown,
  target: object,
  tenantId: string,
) {
  return (...args: unknown[]) =>
    runWithTenantContext(tenantId, async () => {
      const result = Reflect.apply(value, target, args);
      return await Promise.resolve(result);
    });
}

function resolveFunctionMember(
  value: (...args: unknown[]) => unknown,
  prop: string | symbol,
  target: object,
  tenantId: string,
) {
  if (prop === '$transaction') {
    return createTransactionProxy(value, target, tenantId);
  }
  return createFunctionProxy(value, target, tenantId);
}

function resolveTenantMember(
  target: object,
  prop: string | symbol,
  receiver: unknown,
  tenantId: string,
) {
  const value = Reflect.get(target, prop, receiver);

  if (typeof value === 'function') {
    return resolveFunctionMember(
      value as (...args: unknown[]) => unknown,
      prop,
      target,
      tenantId,
    );
  }

  if (value && typeof value === 'object') {
    // Users are global and may be created with their memberships.
    if (prop === 'user') return wrapDelegateWithoutTenantContext(value);
    return wrapDelegateWithTenantContext(value as object, tenantId);
  }

  return value;
}

export function createTenantAwarePrisma<T extends object>(
  prisma: T,
  tenantId: string,
): T {
  const base = extractBasePrismaClient(prisma);

  const proxy = new Proxy(base, {
    get(target, prop, receiver) {
      return resolveTenantMember(target, prop, receiver, tenantId);
    },
  });
  tenantAwareBases.set(proxy, base);
  return proxy;
}
