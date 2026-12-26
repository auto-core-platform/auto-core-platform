import type { CostBearer, LegacyDocumentLine } from '@prisma/client';
import type {
  LegacyDocumentDetailDto,
  LegacyDocumentJobDto,
  LegacyDocumentLineDto,
  LegacyDocumentSummaryDto,
  LegacyDocumentVatBucketDto,
} from './legacy-document.dto.js';

type DocumentRow = {
  id: string;
  doc_type: LegacyDocumentSummaryDto['doc_type'];
  origin: LegacyDocumentSummaryDto['origin'];
  doc_no: string;
  doc_date: Date;
  corrected_doc_no?: string | null;
  due_date?: Date | null;
  order_no: string | null;
  customer_id: string | null;
  bill_to_customer_id?: string | null;
  vehicle_id: string | null;
  vin_snapshot: string | null;
  mileage: number | null;
  currency: string;
  net_total: { toFixed(digits: number): string };
  vat_total: { toFixed(digits: number): string };
  gross_total: { toFixed(digits: number): string };
  payload_json: unknown;
  payload_sha256?: string;
  file_ref: string | null;
  file_sha256?: string | null;
  source_system?: string;
  retain_until?: Date;
  legal_hold: boolean;
};

type PayloadRecord = Record<string, unknown>;

const asRecord = (value: unknown): PayloadRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as PayloadRecord)
    : {};

const text = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

const nullableText = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;

const day = (value: Date): string => value.toISOString().slice(0, 10);

export function toLegacySummary(row: DocumentRow): LegacyDocumentSummaryDto {
  const payload = asRecord(row.payload_json);
  return {
    id: row.id,
    doc_type: row.doc_type,
    origin: row.origin,
    doc_no: row.doc_no,
    doc_date: day(row.doc_date),
    order_no: row.order_no,
    customer_id: row.customer_id,
    vehicle_id: row.vehicle_id,
    vin_snapshot: row.vin_snapshot,
    mileage: row.mileage,
    currency: row.currency,
    net_total: row.net_total.toFixed(2),
    vat_total: row.vat_total.toFixed(2),
    gross_total: row.gross_total.toFixed(2),
    detail_level: text(payload.detail_level, 'LINES'),
    summary_text: nullableText(payload.summary_text),
    has_pdf: row.file_ref !== null,
    legal_hold: row.legal_hold,
  };
}

export function toLegacyLine(
  line: Pick<
    LegacyDocumentLine,
    | 'line_no'
    | 'line_type'
    | 'code'
    | 'description'
    | 'vat_note'
    | 'cost_bearer'
    | 'payload_json'
  >,
): LegacyDocumentLineDto {
  const payload = asRecord(line.payload_json);
  return {
    line_no: line.line_no,
    line_type: line.line_type,
    code: line.code,
    description: line.description,
    quantity: text(payload.quantity, '0.000'),
    unit: text(payload.unit),
    unit_price: text(payload.unit_price, '0.00'),
    discount_pct: text(payload.discount_pct, '0.00'),
    net: text(payload.net, '0.00'),
    vat_rate: text(payload.vat_rate, '0.00'),
    vat: text(payload.vat, '0.00'),
    gross: text(payload.gross, '0.00'),
    vat_note: line.vat_note,
    cost_bearer: line.cost_bearer,
    cost_bearer_label: nullableText(payload.cost_bearer_label),
  };
}

type JobLine = Parameters<typeof toLegacyLine>[0] & {
  job_no: string | null;
  job_text: string | null;
};

/** Groups lines by job in line order; lines without a job form one group. */
export function groupLegacyLinesByJob(
  lines: readonly JobLine[],
): LegacyDocumentJobDto[] {
  const jobs = new Map<string, LegacyDocumentJobDto>();
  for (const line of [...lines].sort((a, b) => a.line_no - b.line_no)) {
    const key = line.job_no ?? '';
    const job = jobs.get(key) ?? {
      job_no: line.job_no,
      job_text: line.job_text,
      cost_bearer: null as CostBearer | null,
      lines: [],
    };
    job.job_text ??= line.job_text;
    job.cost_bearer ??= line.cost_bearer;
    job.lines.push(toLegacyLine(line));
    jobs.set(key, job);
  }
  return [...jobs.values()];
}

export function toLegacyDetail(
  row: DocumentRow,
  lines: readonly JobLine[],
): Omit<LegacyDocumentDetailDto, 'corrected_document' | 'credited_by'> {
  const payload = asRecord(row.payload_json);
  const breakdown = Array.isArray(payload.vat_breakdown)
    ? (payload.vat_breakdown as LegacyDocumentVatBucketDto[])
    : [];
  return {
    ...toLegacySummary(row),
    bill_to_customer_id: row.bill_to_customer_id ?? null,
    corrected_doc_no: row.corrected_doc_no ?? null,
    due_date: row.due_date ? day(row.due_date) : null,
    source_system: row.source_system ?? '',
    payload_sha256: row.payload_sha256 ?? '',
    file_sha256: row.file_sha256 ?? null,
    retain_until: row.retain_until ? day(row.retain_until) : '',
    vat_breakdown: breakdown,
    jobs: groupLegacyLinesByJob(lines),
  };
}
