import { ConflictException, NotFoundException } from '@nestjs/common';
import { type CustomerType, InvoiceTaxMode, type Prisma } from '@prisma/client';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import {
  type EInvoiceProfile,
  einvoiceProfiles,
} from '../finance/einvoice/einvoice-profile.registry.js';
import { decideEInvoiceRoute } from './e-invoice-decision.js';
import {
  E_INVOICE_SELLER_SELECT,
  missingSellerFields,
} from './e-invoice-seller.js';

export const E_INVOICE_PROFILE_INACTIVE_CODE = 'E_INVOICE_PROFILE_INACTIVE';
export const E_INVOICE_PROFILE_UNSUPPORTED_CODE =
  'E_INVOICE_PROFILE_UNSUPPORTED';
export const E_INVOICE_SELLER_DATA_INCOMPLETE_CODE =
  'E_INVOICE_SELLER_DATA_INCOMPLETE';
export const E_INVOICE_REVIEW_REQUIRED_CODE = 'E_INVOICE_REVIEW_REQUIRED';
export const E_INVOICE_MARGIN_SCHEME_UNSUPPORTED_CODE =
  'E_INVOICE_MARGIN_SCHEME_UNSUPPORTED';
export const E_INVOICE_TRADE_IN_UNSUPPORTED_CODE =
  'E_INVOICE_TRADE_IN_UNSUPPORTED';

export type EInvoiceIssuanceInput = {
  tenantId: string;
  legalEntityId: string;
  customer: {
    id: string;
    type: CustomerType;
    address_country: string | null;
  };
  /** The draft, so that its profile override selects the rules to check. */
  invoiceId?: string;
  /** The last day of the supply, a date-only value. */
  supplyDate: Date;
  /** Of the invoice, or of the original that a credit corrects. */
  taxMode: InvoiceTaxMode;
  /** A trade-in is taken as part payment; the CII writer cannot write it yet. */
  hasTradeIn?: boolean;
  now?: Date;
};

/** A mandate wins over the draft, the draft over the recipient's preference. */
async function effectiveProfile(
  tx: Prisma.TransactionClient,
  { tenantId, invoiceId }: EInvoiceIssuanceInput,
  recipient: {
    required_profile: string | null;
    preferred_profile: string | null;
  } | null,
  fallback: string,
): Promise<string> {
  if (recipient?.required_profile) return recipient.required_profile;
  const override = invoiceId
    ? await tx.invoiceEInvoiceOverride.findFirst({
        where: { tenant_id: tenantId, invoice_id: invoiceId },
        select: { e_invoice_profile: true },
      })
    : null;
  return (
    override?.e_invoice_profile ?? recipient?.preferred_profile ?? fallback
  );
}

/** EI07: seller data that was removed after activation stops the document before numbering. */
function assertSellerComplete(
  seller: Parameters<typeof missingSellerFields>[0],
  profile: string,
): void {
  const fields = missingSellerFields(seller, [profile]);
  if (fields.length === 0) return;
  throw new ConflictException({
    code: E_INVOICE_SELLER_DATA_INCOMPLETE_CODE,
    message: `Seller data for ${profile} is incomplete: ${fields.join(', ')}.`,
  });
}

/** The registered release of an activated profile, if it may be used on the day. */
function supportedProfile(
  code: string,
  activated: readonly string[],
  today: string,
): EInvoiceProfile | undefined {
  return einvoiceProfiles.find(
    (profile) =>
      profile.profileCode === code &&
      activated.includes(code) &&
      (!profile.validFrom || today >= profile.validFrom),
  );
}

type StructuredSeller = Parameters<typeof assertSellerComplete>[0] & {
  eInvoiceSetting: { profile_codes: string[] } | null;
  eInvoiceRecipients: Array<{
    required_profile: string | null;
    preferred_profile: string | null;
  }>;
};

/** A document that must be structured: the profile to write it with, or a refusal. */
async function structuredProfile(
  tx: Prisma.TransactionClient,
  input: EInvoiceIssuanceInput,
  seller: StructuredSeller,
  required: string,
  active: boolean,
): Promise<{ profile: EInvoiceProfile }> {
  // ADR-0054 §5: blocked for good, not only until the writer is in use.
  if (input.taxMode === InvoiceTaxMode.MARGIN_SCHEME) {
    throw new ConflictException({
      code: E_INVOICE_MARGIN_SCHEME_UNSUPPORTED_CODE,
      message:
        'A margin scheme document cannot be issued as a structured e-invoice.',
    });
  }
  if (input.hasTradeIn) {
    throw new ConflictException({
      code: E_INVOICE_TRADE_IN_UNSUPPORTED_CODE,
      message: 'A sale with a trade-in cannot be issued as an e-invoice yet.',
    });
  }
  if (!active) {
    throw new ConflictException({
      code: E_INVOICE_PROFILE_INACTIVE_CODE,
      message: `E-invoice profile ${required} is required but not active.`,
    });
  }
  const code = await effectiveProfile(
    tx,
    input,
    seller.eInvoiceRecipients[0] ?? null,
    required,
  );
  assertSellerComplete(seller, code);
  const profile = supportedProfile(
    code,
    seller.eInvoiceSetting?.profile_codes ?? [],
    calendarDateInTimeZone(input.now ?? new Date(), 'Europe/Berlin'),
  );
  if (!profile) {
    throw new ConflictException({
      code: E_INVOICE_PROFILE_UNSUPPORTED_CODE,
      message: `E-invoice profile ${required} is not supported yet.`,
    });
  }
  return { profile };
}

export type EInvoiceSeller = Awaited<ReturnType<typeof loadEInvoiceSeller>>;

/** What the decision reads of the seller, with the requirements of one or several customers. */
export async function loadEInvoiceSeller(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    legalEntityId: string;
    customerFilter: string | { in: string[] };
  },
) {
  const { tenantId, legalEntityId, customerFilter } = params;
  const seller = await tx.legalEntity.findFirst({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: {
      ...E_INVOICE_SELLER_SELECT,
      country_iso: true,
      eInvoiceSetting: {
        select: { entitled: true, enabled: true, profile_codes: true },
      },
      eInvoiceApprovals: true,
      eInvoiceRecipients: { where: { customer_id: customerFilter } },
    },
  });
  if (!seller) {
    throw new NotFoundException('Legal entity not found');
  }
  return seller;
}

/** The decision for a seller that is already loaded; its first recipient row must belong to the customer. */
export async function decideEInvoiceIssuance(
  tx: Prisma.TransactionClient,
  input: EInvoiceIssuanceInput,
  seller: EInvoiceSeller,
): Promise<{ profile: EInvoiceProfile } | undefined> {
  const active = Boolean(
    seller.eInvoiceSetting?.entitled && seller.eInvoiceSetting.enabled,
  );
  const decision = decideEInvoiceRoute({
    sellerCountry: seller.country_iso,
    active,
    approvals: seller.eInvoiceApprovals,
    recipient: seller.eInvoiceRecipients[0] ?? null,
    buyer: input.customer,
    supplyDay: input.supplyDate.toISOString().slice(0, 10),
    transmissionDay: calendarDateInTimeZone(
      input.now ?? new Date(),
      'Europe/Berlin',
    ),
  });

  if (decision.route === 'REVIEW') {
    throw new ConflictException({
      code: E_INVOICE_REVIEW_REQUIRED_CODE,
      message: `E-invoicing obligation is unclear and needs review (${decision.reason}).`,
    });
  }
  return decision.route === 'STRUCTURED'
    ? structuredProfile(tx, input, seller, decision.profile, active)
    : undefined;
}

/**
 * Fails closed before a number is allocated on every commit path (ADR-0054 §4). A document that must
 * be structured and cannot be written as one is rejected instead of falling back to PDF; the profile
 * is returned when the caller has to issue it structured.
 */
export async function assertEInvoiceIssuanceAllowed(
  tx: Prisma.TransactionClient,
  input: EInvoiceIssuanceInput,
): Promise<{ profile: EInvoiceProfile } | undefined> {
  const seller = await loadEInvoiceSeller(tx, {
    tenantId: input.tenantId,
    legalEntityId: input.legalEntityId,
    customerFilter: input.customer.id,
  });
  return decideEInvoiceIssuance(tx, input, seller);
}
