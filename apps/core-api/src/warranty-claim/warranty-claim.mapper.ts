import { Prisma } from '@prisma/client';
import type {
  CostBearer,
  InvoiceStatus,
  WarrantyClaim,
  WarrantyClaimLine,
  WarrantyClaimStatus,
  WarrantyClaimType,
  WorkshopLineItemType,
} from '@prisma/client';

type ClaimInvoiceRow = {
  id: string;
  invoice_number: string | null;
  draft_number: string;
  status: InvoiceStatus;
};

export type WarrantyClaimRow = WarrantyClaim & {
  lines: WarrantyClaimLine[];
  /** AUT-4228: loaded on the order's claim reads only. */
  invoice_items?: Array<{ invoice: ClaimInvoiceRow }>;
};

export type WarrantyClaimLineResponse = {
  id: string;
  workshopTaskLineItemId: string;
  lineType: WorkshopLineItemType;
  itemNo: string;
  description: string;
  quantity: string;
  unitPrice: string;
  netAmount: string;
};

export type WarrantyClaimResponse = {
  id: string;
  workshopOrderId: string;
  type: WarrantyClaimType;
  status: WarrantyClaimStatus;
  complaint: string | null;
  causeCorrection: string | null;
  claimedAmountNet: string | null;
  linesNetAmount: string;
  data: Record<string, string>;
  causingPartLineItemId: string | null;
  mainLabourLineItemId: string | null;
  approvedAmountNet: string | null;
  differenceBearer: CostBearer | null;
  externalReference: string | null;
  decisionDate: string | null;
  decisionNote: string | null;
  submitByDate: string | null;
  followUpDate: string | null;
  decisionOutcome: WarrantyClaimStatus | null;
  submittedAt: string | null;
  closedAt: string | null;
  pdfGenerationError: string | null;
  refiledFromClaimId: string | null;
  createdAt: string;
  updatedAt: string;
  lines: WarrantyClaimLineResponse[];
  invoices?: WarrantyClaimInvoiceResponse[];
};

export type WarrantyClaimInvoiceResponse = {
  id: string;
  /** The invoice number, or the draft number until it is issued. */
  number: string;
  status: InvoiceStatus;
};

/** The invoices whose lines carry the claim, each once. */
function claimInvoices(
  items: NonNullable<WarrantyClaimRow['invoice_items']>,
): WarrantyClaimInvoiceResponse[] {
  const byId = new Map(items.map(({ invoice }) => [invoice.id, invoice]));
  return [...byId.values()].map((invoice) => ({
    id: invoice.id,
    number: invoice.invoice_number ?? invoice.draft_number,
    status: invoice.status,
  }));
}

function toIsoDay(value: Date): string {
  return value.toISOString().slice(0, 10);
}

/**
 * Plain, JSON-safe view of a claim. Money and quantities are fixed-decimal strings and
 * dates are ISO strings, so the same object serves the API response and the audit snapshot.
 */
export function toWarrantyClaimResponse(
  row: WarrantyClaimRow,
): WarrantyClaimResponse {
  const linesNetAmount = row.lines.reduce(
    (sum, line) => sum.plus(line.net_amount),
    new Prisma.Decimal(0),
  );

  return {
    ...(row.invoice_items
      ? { invoices: claimInvoices(row.invoice_items) }
      : {}),
    id: row.id,
    workshopOrderId: row.workshop_order_id,
    type: row.type,
    status: row.status,
    complaint: row.complaint,
    causeCorrection: row.cause_correction,
    claimedAmountNet: row.claimed_amount_net?.toFixed(2) ?? null,
    linesNetAmount: linesNetAmount.toFixed(2),
    data: (row.claim_data ?? {}) as Record<string, string>,
    causingPartLineItemId: row.causing_part_line_item_id ?? null,
    mainLabourLineItemId: row.main_labour_line_item_id ?? null,
    approvedAmountNet: row.approved_amount_net?.toFixed(2) ?? null,
    differenceBearer: row.difference_bearer ?? null,
    externalReference: row.external_reference,
    decisionDate: row.decision_date ? toIsoDay(row.decision_date) : null,
    decisionNote: row.decision_note,
    submitByDate: row.submit_by_date ? toIsoDay(row.submit_by_date) : null,
    followUpDate: row.follow_up_date ? toIsoDay(row.follow_up_date) : null,
    decisionOutcome: row.decision_outcome ?? null,
    submittedAt: row.submitted_at?.toISOString() ?? null,
    closedAt: row.closed_at?.toISOString() ?? null,
    pdfGenerationError: row.pdf_generation_error ?? null,
    refiledFromClaimId: row.refiled_from_claim_id ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    lines: row.lines.map((line) => ({
      id: line.id,
      workshopTaskLineItemId: line.workshop_task_line_item_id,
      lineType: line.line_type,
      itemNo: line.item_no,
      description: line.description,
      quantity: line.quantity.toFixed(3),
      unitPrice: line.unit_price.toFixed(2),
      netAmount: line.net_amount.toFixed(2),
    })),
  };
}
