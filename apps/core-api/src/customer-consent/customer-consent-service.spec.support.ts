import { CustomerConsentService } from './customer-consent.service.js';

export const CONSENT_TEST_IDS = {
  tenantId: 'tenant-1',
  customerId: 'customer-1',
  controllerId: 'controller-1',
};

type ConsentServiceMockOptions = {
  /** Replaces `prisma.$transaction`. */
  transaction: jest.Mock;
  /** Replaces `prisma.customerConsent` (default: `findFirst` resolves null). */
  customerConsent?: Record<string, jest.Mock>;
  /** Replaces the loaded customer row. */
  customer?: Record<string, unknown>;
};

/** Service under test with the tenant, controller, customer and communication state lookups every spec needs. */
export function buildConsentServiceMocks(options: ConsentServiceMockOptions) {
  const { tenantId, customerId, controllerId } = CONSENT_TEST_IDS;
  const stateUpsert = jest.fn().mockResolvedValue({});
  const prisma = {
    customer: {
      findFirst: jest
        .fn()
        .mockResolvedValue(options.customer ?? { id: customerId }),
    },
    legalEntity: {
      findMany: jest.fn().mockResolvedValue([{ id: controllerId }]),
      findFirst: jest.fn().mockResolvedValue({ id: controllerId }),
    },
    customerConsent: options.customerConsent ?? {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    customerCommunicationState: {
      findFirst: jest.fn().mockResolvedValue({ revision: 4 }),
      upsert: stateUpsert,
    },
    auditLog: { findMany: jest.fn().mockResolvedValue([]) },
    $transaction: options.transaction,
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue(tenantId),
    getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
  };
  const audit = { recordTenantMutation: jest.fn() };
  const service = new CustomerConsentService(
    prisma as never,
    {} as never,
    tenantContext as never,
    audit as never,
  );
  return { service, prisma, stateUpsert };
}
