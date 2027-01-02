import { vi, type Mock } from 'vitest';
import { CustomerConsentService } from './customer-consent.service.js';

export const CONSENT_TEST_IDS = {
  tenantId: 'tenant-1',
  customerId: 'customer-1',
  controllerId: 'controller-1',
};

type ConsentServiceMockOptions = {
  /** Replaces `prisma.$transaction`. */
  transaction: Mock;
  /** Replaces `prisma.customerConsent` (default: `findFirst` resolves null). */
  customerConsent?: Record<string, Mock>;
  /** Replaces the loaded customer row. */
  customer?: Record<string, unknown>;
};

/** Service under test with the tenant, controller, customer and communication state lookups every spec needs. */
export function buildConsentServiceMocks(options: ConsentServiceMockOptions) {
  const { tenantId, customerId, controllerId } = CONSENT_TEST_IDS;
  const stateUpsert = vi.fn().mockResolvedValue({});
  const prisma = {
    customer: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.customer ?? { id: customerId }),
    },
    legalEntity: {
      findMany: vi.fn().mockResolvedValue([{ id: controllerId }]),
      findFirst: vi.fn().mockResolvedValue({ id: controllerId }),
    },
    customerConsent: options.customerConsent ?? {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    customerCommunicationState: {
      findFirst: vi.fn().mockResolvedValue({ revision: 4 }),
      upsert: stateUpsert,
    },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: options.transaction,
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(tenantId),
    getAuthenticatedUser: vi.fn().mockReturnValue(undefined),
  };
  const audit = { recordTenantMutation: vi.fn() };
  const service = new CustomerConsentService(
    prisma as never,
    {} as never,
    tenantContext as never,
    audit as never,
  );
  return { service, prisma, stateUpsert };
}
