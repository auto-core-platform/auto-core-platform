import { DisplayLanguage, Prisma } from '@prisma/client';
import type {
  buildCustomerSnapshot,
  buildSellerSnapshot,
} from '../../../invoices/invoice-snapshot-v2.helpers.js';
import type { InvoiceSnapshotV2Branding } from '../../../invoices/invoice-snapshot-v2.js';
import { addDays } from '../../receivables/receivables-bucket.js';
import type { ProposalNotice } from '../proposal/dunning-proposal.build.js';
import type { DunningLevelConfig } from '../proposal/dunning-proposal.load.js';

/** Notices approved before AUT-1084 (schema 1) kept only this; they print without a letterhead. */
export type DunningBrandingReference = {
  profile_id: string | null;
  profile_revision: number;
  logo_asset_id: string | null;
};

/**
 * Everything the letter shows, frozen at approval. No interest (not in the MVP) and no tax fields: fees are not
 * taxable. Amounts are decimal strings in EUR; `total` = outstanding + fee.
 */
export type DunningNoticeSnapshot = {
  schema_version: 1 | 2;
  notice_number: string;
  notice_date: string;
  new_deadline: string;
  level: number;
  language: DisplayLanguage;
  text: string;
  customer: ReturnType<typeof buildCustomerSnapshot>;
  seller: ReturnType<typeof buildSellerSnapshot>;
  /** Frozen at approval, so a later re-render prints the same letterhead. */
  branding: InvoiceSnapshotV2Branding | DunningBrandingReference;
  positions: Array<{
    invoice_id: string;
    invoice_number: string | null;
    invoice_date: string;
    due_date: string;
    level: number;
    outstanding: string;
    fee: string | null;
  }>;
  outstanding_total: string;
  fee: string | null;
  total: string;
};

const money = (value: Prisma.Decimal): string => value.toFixed(2);
const optionalFee = (value: Prisma.Decimal): string | null =>
  value.gt(0) ? money(value) : null;

export function buildNoticeSnapshot(input: {
  noticeNumber: string;
  noticeDay: string;
  notice: ProposalNotice;
  level: DunningLevelConfig;
  language: DisplayLanguage;
  customer: DunningNoticeSnapshot['customer'];
  seller: DunningNoticeSnapshot['seller'];
  branding: InvoiceSnapshotV2Branding;
}): DunningNoticeSnapshot {
  const { notice, level, language } = input;
  return {
    schema_version: 2,
    notice_number: input.noticeNumber,
    notice_date: input.noticeDay,
    new_deadline: addDays(input.noticeDay, level.payment_deadline_days),
    level: notice.level,
    language,
    text: language === DisplayLanguage.en ? level.text_en : level.text_de,
    customer: input.customer,
    seller: input.seller,
    branding: input.branding,
    positions: notice.positions.map((position) => ({
      invoice_id: position.invoiceId,
      invoice_number: position.invoiceNumber,
      invoice_date: position.invoiceDay,
      due_date: position.dueDay,
      level: position.level,
      outstanding: money(position.outstanding),
      fee: optionalFee(position.fee),
    })),
    outstanding_total: money(notice.outstandingTotal),
    fee: optionalFee(notice.feeTotal),
    total: money(notice.outstandingTotal.plus(notice.feeTotal)),
  };
}
