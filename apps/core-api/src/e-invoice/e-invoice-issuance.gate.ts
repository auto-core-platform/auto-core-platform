import { ConflictException, NotFoundException } from '@nestjs/common';
import type { CustomerType, Prisma } from '@prisma/client';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { decideEInvoiceRoute } from './e-invoice-decision.js';

export const E_INVOICE_PROFILE_INACTIVE_CODE = 'E_INVOICE_PROFILE_INACTIVE';
export const E_INVOICE_PROFILE_UNSUPPORTED_CODE =
  'E_INVOICE_PROFILE_UNSUPPORTED';
export const E_INVOICE_REVIEW_REQUIRED_CODE = 'E_INVOICE_REVIEW_REQUIRED';

export type EInvoiceIssuanceInput = {
  tenantId: string;
  legalEntityId: string;
  customer: {
    id: string;
    type: CustomerType;
    address_country: string | null;
  };
  /** The last day of the supply, a date-only value. */
  supplyDate: Date;
  now?: Date;
};

/**
 * Fails closed before a number is allocated on every commit path (ADR-0054 §4). No structured writer
 * exists yet, so a document that must be structured is rejected instead of falling back to PDF.
 */
export async function assertEInvoiceIssuanceAllowed(
  tx: Prisma.TransactionClient,
  input: EInvoiceIssuanceInput,
): Promise<void> {
  const { tenantId, legalEntityId, customer } = input;
  const seller = await tx.legalEntity.findFirst({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: {
      country_iso: true,
      eInvoiceSetting: { select: { entitled: true, enabled: true } },
      eInvoiceApprovals: true,
      eInvoiceRecipients: { where: { customer_id: customer.id } },
    },
  });
  if (!seller) {
    throw new NotFoundException('Legal entity not found');
  }

  const active = Boolean(
    seller.eInvoiceSetting?.entitled && seller.eInvoiceSetting.enabled,
  );
  const decision = decideEInvoiceRoute({
    sellerCountry: seller.country_iso,
    active,
    approvals: seller.eInvoiceApprovals,
    recipient: seller.eInvoiceRecipients[0] ?? null,
    buyer: customer,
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
  if (decision.route === 'STRUCTURED') {
    throw new ConflictException(
      active
        ? {
            code: E_INVOICE_PROFILE_UNSUPPORTED_CODE,
            message: `E-invoice profile ${decision.profile} is not supported yet.`,
          }
        : {
            code: E_INVOICE_PROFILE_INACTIVE_CODE,
            message: `E-invoice profile ${decision.profile} is required but not active.`,
          },
    );
  }
}
