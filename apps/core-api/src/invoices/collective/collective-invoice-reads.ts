import type {
  LegalEntity,
  LegalEntityAccountingProfile,
  Prisma,
} from '@prisma/client';
import { loadTenantDefaultLocale } from '../../common/i18n/customer-document-language.js';
import type { DisplayLanguage } from '../../common/i18n/display-language.js';
import {
  type EInvoiceSeller,
  loadEInvoiceSeller,
} from '../../e-invoice/e-invoice-issuance.gate.js';
import {
  type FiscalLock,
  loadFiscalLock,
} from '../../finance/fiscal-lock.helpers.js';
import type { InvoiceSnapshotV2Branding } from '../invoice-snapshot-v2.js';
import {
  loadAccountingProfile,
  loadActiveSeller,
  resolveBrandingSnapshot,
} from '../invoice-snapshot-v2.helpers.js';

/** What the checks read of one company. Each value is loaded at its first use and then kept. */
export interface CollectiveReads {
  fiscalLock: () => Promise<FiscalLock | null>;
  seller: () => Promise<LegalEntity>;
  profile: () => Promise<LegalEntityAccountingProfile>;
  branding: () => Promise<InvoiceSnapshotV2Branding>;
  tenantLocale: () => Promise<DisplayLanguage>;
  /** Only with the requirements of this customer. */
  eInvoiceSeller: (customerId: string) => Promise<EInvoiceSeller>;
}

function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  return () => (value ??= load());
}

/** Never share these between a preview and an issue: the issue must read under its own locks. */
export function collectiveReads(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    legalEntityId: string;
    customerIds: string[];
    resolvedAt: Date;
    lockLogo: boolean;
  },
): CollectiveReads {
  const { tenantId, legalEntityId, customerIds, resolvedAt, lockLogo } = params;
  const eInvoiceSeller = once(() =>
    loadEInvoiceSeller(tx, {
      tenantId,
      legalEntityId,
      customerFilter: { in: customerIds },
    }),
  );
  return {
    fiscalLock: once(() => loadFiscalLock(tx, tenantId, legalEntityId)),
    seller: once(() => loadActiveSeller(tx, tenantId, legalEntityId)),
    profile: once(() => loadAccountingProfile(tx, tenantId, legalEntityId)),
    branding: once(() =>
      resolveBrandingSnapshot(tx, tenantId, legalEntityId, resolvedAt, {
        lockLogo,
      }),
    ),
    tenantLocale: once(() => loadTenantDefaultLocale(tx, tenantId)),
    eInvoiceSeller: async (customerId) => {
      const seller = await eInvoiceSeller();
      return {
        ...seller,
        eInvoiceRecipients: seller.eInvoiceRecipients.filter(
          (row) => row.customer_id === customerId,
        ),
      };
    },
  };
}
