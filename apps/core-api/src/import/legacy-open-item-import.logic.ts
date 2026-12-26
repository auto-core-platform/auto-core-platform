import { ImportRowAction } from '@prisma/client';
import {
  amountOutOfRangeIssue,
  cell,
  errorRow,
  invalidIssue,
  requiredIssue,
} from './canonical-csv-cell.util.js';
import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { DryRunRowResult, ImportRowIssue } from './import.types.js';
import {
  normalizeOpenItemDocType,
  parseOpenItemCents,
  parseOpenItemDay,
  parseOpenItemHold,
  toCanonicalAmount,
} from './legacy-open-item-values.js';
import {
  exceedsMoneyColumn,
  formatMoneyFromCents,
} from './migration-money.util.js';

export const OPEN_ITEM_DOC_TYPES = [
  'INVOICE',
  'CREDIT_MEMO',
  'PAYMENT',
  'REFUND',
  'REMINDER_FEE',
] as const;
export type OpenItemDocType = (typeof OPEN_ITEM_DOC_TYPES)[number];

export const OPEN_ITEM_ISSUE_CODES = {
  UNKNOWN_CUSTOMER: 'IMPORT_UNKNOWN_CUSTOMER',
  UNKNOWN_LEGAL_ENTITY: 'IMPORT_UNKNOWN_LEGAL_ENTITY',
  SNAPSHOT_DATE_MISMATCH: 'IMPORT_SNAPSHOT_DATE_MISMATCH',
  LEGAL_ENTITY_MISMATCH: 'IMPORT_LEGAL_ENTITY_MISMATCH',
  SNAPSHOT_DATE_IN_FUTURE: 'IMPORT_SNAPSHOT_DATE_IN_FUTURE',
  SNAPSHOT_OLDER_THAN_CURRENT: 'IMPORT_SNAPSHOT_OLDER_THAN_CURRENT',
  POSSIBLE_DUPLICATE: 'IMPORT_OPEN_ITEM_POSSIBLE_DUPLICATE',
  NO_DUE_DATE: 'IMPORT_OPEN_ITEM_NO_DUE_DATE',
} as const;

export type OpenItemInstalment = { due_date: string; remaining_amount: string };

/** One validated open item, as stored in the job row and written on apply. */
export type NormalizedOpenItemRow = {
  external_id: string;
  document_external_id: string | null;
  customer_external_id: string;
  customer_id: string | null;
  legal_entity_code: string;
  legal_entity_id: string | null;
  site_code: string | null;
  item_type: OpenItemDocType;
  doc_no: string;
  doc_date: string;
  due_date: string | null;
  currency: 'EUR';
  original_amount: string;
  remaining_amount: string;
  balance_as_of: string;
  instalments: OpenItemInstalment[];
  legal_hold: boolean;
  /** Set when the legal entity's current snapshot is newer than this file (apply needs confirmation). */
  current_as_of?: string;
};

export type OpenItemPlanContext = {
  customerIdByExternalId: Map<string, string>;
  /** Legal entities of the tenant, active first. */
  legalEntities: { id: string; name: string }[];
  cutoverDate?: string;
  /** Today in Europe/Vienna; a later balance_as_of is rejected. */
  today?: string;
  /** balance_as_of of the current snapshot per legal entity id. */
  currentAsOfByLegalEntity?: Map<string, string>;
};

type Cells = Record<string, string>;

function parseSigned(
  raw: string,
  field: string,
  issues: ImportRowIssue[],
): bigint | null {
  if (raw === '') {
    issues.push(requiredIssue(field));
    return null;
  }
  const cents = parseOpenItemCents(raw);
  if (cents === null) {
    issues.push(invalidIssue(field, `${field} must be a signed amount`));
  }
  if (exceedsMoneyColumn(toCanonicalAmount(raw))) {
    issues.push(amountOutOfRangeIssue(field));
  }
  return cents;
}

const asText = (value: unknown): string =>
  typeof value === 'string' ? value : '';

function parseInstalmentJson(raw: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(raw === '' ? '[]' : raw);
    return Array.isArray(parsed) ? (parsed as unknown[]) : null;
  } catch {
    return null;
  }
}

function parseInstalmentEntry(
  entry: unknown,
): { day: string; cents: bigint } | null {
  const record = (entry ?? {}) as Record<string, unknown>;
  const day = parseOpenItemDay(asText(record.due_date));
  const cents = parseOpenItemCents(asText(record.remaining_amount));
  return day === null || cents === null ? null : { day, cents };
}

function parseInstalments(
  raw: string,
  remaining: bigint | null,
  issues: ImportRowIssue[],
): OpenItemInstalment[] {
  const bad = (message: string) => {
    issues.push(invalidIssue('instalments', message));
    return [];
  };
  const parsed = parseInstalmentJson(raw);
  if (parsed === null) {
    return bad('instalments must be a JSON array');
  }
  const entries = parsed.map(parseInstalmentEntry);
  const valid = entries.filter((entry) => entry !== null);
  if (
    valid.length !== entries.length ||
    new Set(valid.map((entry) => entry.day)).size !== valid.length
  ) {
    return bad('instalments need unique due_date and remaining_amount');
  }
  const sum = valid.reduce((total, entry) => total + entry.cents, 0n);
  if (valid.length > 0 && sum !== remaining) {
    return bad('instalments must sum to remaining_amount');
  }
  return valid.map((entry) => ({
    due_date: entry.day,
    remaining_amount: formatMoneyFromCents(entry.cents),
  }));
}

function checkAmounts(
  original: bigint | null,
  remaining: bigint | null,
  issues: ImportRowIssue[],
): void {
  if (original === null || remaining === null) {
    return;
  }
  const abs = (value: bigint) => (value < 0n ? -value : value);
  const signMismatch =
    remaining !== 0n && original !== 0n && remaining < 0n !== original < 0n;
  if (signMismatch || abs(remaining) > abs(original)) {
    issues.push(
      invalidIssue(
        'remaining_amount',
        'remaining_amount needs the sign of original_amount and may not exceed it',
      ),
    );
  }
}

function checkDays(
  docDate: string | null,
  dueRaw: string,
  dueDate: string | null,
  balanceAsOf: string | null,
  ctx: OpenItemPlanContext,
  issues: ImportRowIssue[],
): void {
  if (dueRaw !== '' && dueDate === null) {
    issues.push(invalidIssue('due_date', 'due_date must be a date'));
  }
  if (docDate === null) {
    issues.push(invalidIssue('doc_date', 'doc_date must be a date'));
  }
  if (balanceAsOf === null) {
    issues.push(invalidIssue('balance_as_of', 'balance_as_of must be a date'));
    return;
  }
  if (docDate && docDate > balanceAsOf) {
    issues.push(invalidIssue('doc_date', 'doc_date is after balance_as_of'));
  }
  if (ctx.today && balanceAsOf > ctx.today) {
    issues.push({
      code: OPEN_ITEM_ISSUE_CODES.SNAPSHOT_DATE_IN_FUTURE,
      message: `balance_as_of ${balanceAsOf} is after today (${ctx.today})`,
      field: 'balance_as_of',
    });
  }
  if (ctx.cutoverDate && balanceAsOf > ctx.cutoverDate) {
    issues.push(
      invalidIssue('balance_as_of', 'balance_as_of is after the cutover date'),
    );
  }
}

function resolveLegalEntity(
  code: string,
  ctx: OpenItemPlanContext,
): string | null {
  const needle = code.toLowerCase();
  const named = ctx.legalEntities.find(
    (entity) =>
      entity.id === code || entity.name.trim().toLowerCase() === needle,
  );
  if (named) {
    return named.id;
  }
  return ctx.legalEntities.length === 1 ? ctx.legalEntities[0].id : null;
}

const REQUIRED_TEXT_FIELDS = [
  'external_id',
  'customer_external_id',
  'legal_entity_code',
  'doc_no',
];

type Getter = (field: string) => string;

function checkTextFields(get: Getter, issues: ImportRowIssue[]): void {
  for (const field of REQUIRED_TEXT_FIELDS) {
    if (get(field) === '') {
      issues.push(requiredIssue(field));
    }
  }
  const docType = normalizeOpenItemDocType(get('doc_type'));
  if (!OPEN_ITEM_DOC_TYPES.includes(docType as OpenItemDocType)) {
    issues.push(
      invalidIssue(
        'doc_type',
        `doc_type must be ${OPEN_ITEM_DOC_TYPES.join(', ')}`,
      ),
    );
  }
  if (get('currency') !== 'EUR') {
    issues.push(invalidIssue('currency', 'currency must be EUR'));
  }
  if (parseOpenItemHold(get('legal_hold')) === null) {
    issues.push(
      invalidIssue('legal_hold', 'legal_hold must be true, false, ja or nein'),
    );
  }
}

/** Customer and legal entity of the row; an unresolved one blocks the snapshot. */
function resolveReferences(
  get: Getter,
  ctx: OpenItemPlanContext,
  issues: ImportRowIssue[],
): { customerId: string | null; legalEntityId: string | null } {
  const customerId =
    ctx.customerIdByExternalId.get(get('customer_external_id')) ?? null;
  const legalEntityId = resolveLegalEntity(get('legal_entity_code'), ctx);
  if (get('customer_external_id') !== '' && customerId === null) {
    issues.push({
      code: OPEN_ITEM_ISSUE_CODES.UNKNOWN_CUSTOMER,
      message: 'customer_external_id does not resolve to an imported customer',
      field: 'customer_external_id',
    });
  }
  if (get('legal_entity_code') !== '' && legalEntityId === null) {
    issues.push({
      code: OPEN_ITEM_ISSUE_CODES.UNKNOWN_LEGAL_ENTITY,
      message: 'legal_entity_code does not match a legal entity',
      field: 'legal_entity_code',
    });
  }
  return { customerId, legalEntityId };
}

/** Validates one open_items.csv row. Null when issues were found. */
export function normalizeOpenItemRow(
  record: Cells,
  mapping: Record<string, string>,
  ctx: OpenItemPlanContext,
  issues: ImportRowIssue[],
): NormalizedOpenItemRow | null {
  const get: Getter = (field) => cell(record, mapping, field);
  checkTextFields(get, issues);
  const original = parseSigned(
    get('original_amount'),
    'original_amount',
    issues,
  );
  const remaining = parseSigned(
    get('remaining_amount'),
    'remaining_amount',
    issues,
  );
  checkAmounts(original, remaining, issues);
  const docDate = parseOpenItemDay(get('doc_date'));
  const dueDate = parseOpenItemDay(get('due_date'));
  const balanceAsOf = parseOpenItemDay(get('balance_as_of'));
  checkDays(docDate, get('due_date'), dueDate, balanceAsOf, ctx, issues);
  const instalments = parseInstalments(get('instalments'), remaining, issues);
  const { customerId, legalEntityId } = resolveReferences(get, ctx, issues);
  if (issues.length > 0 || original === null || remaining === null) {
    return null;
  }
  return {
    external_id: get('external_id'),
    document_external_id: get('document_external_id') || null,
    customer_external_id: get('customer_external_id'),
    customer_id: customerId,
    legal_entity_code: get('legal_entity_code'),
    legal_entity_id: legalEntityId,
    site_code: get('site_code') || null,
    item_type: normalizeOpenItemDocType(get('doc_type')) as OpenItemDocType,
    doc_no: get('doc_no'),
    doc_date: docDate as string,
    due_date: dueDate,
    currency: 'EUR',
    original_amount: formatMoneyFromCents(original),
    remaining_amount: formatMoneyFromCents(remaining),
    balance_as_of: balanceAsOf as string,
    instalments,
    legal_hold: parseOpenItemHold(get('legal_hold')) === true,
  };
}

/**
 * Same customer, document and amounts under another external id is probably the same item twice.
 * Partial items differ in an amount or a due date. Only a warning, so the import stays possible.
 */
function possibleDuplicateWarnings(
  seenDocuments: Map<string, number>,
  rowNo: number,
  row: NormalizedOpenItemRow,
): ImportRowIssue[] {
  const key = JSON.stringify([
    row.customer_external_id,
    row.item_type,
    row.doc_no,
    row.doc_date,
    row.due_date,
    row.original_amount,
    row.remaining_amount,
    row.instalments.map((entry) => entry.due_date).sort(),
  ]);
  const first = seenDocuments.get(key);
  if (first === undefined) {
    seenDocuments.set(key, rowNo);
    return [];
  }
  return [
    {
      code: OPEN_ITEM_ISSUE_CODES.POSSIBLE_DUPLICATE,
      message: `Possible duplicate document, see row ${first}`,
      params: { row: String(first) },
    },
  ];
}

/**
 * Plans every row of a snapshot. Each row creates a new snapshot entry (CREATE); all rows share one
 * balance_as_of and one external id space.
 */
export function planOpenItemRows(
  rows: { rowNo: number; record: Cells }[],
  mapping: Record<string, string>,
  ctx: OpenItemPlanContext,
): DryRunRowResult[] {
  const seen = new Map<string, number>();
  const seenDocuments = new Map<string, number>();
  const planned = rows.map(({ rowNo, record }) => {
    const issues: ImportRowIssue[] = [];
    const row = normalizeOpenItemRow(record, mapping, ctx, issues);
    const externalId = cell(record, mapping, 'external_id') || null;
    if (externalId !== null) {
      const first = seen.get(externalId);
      seen.set(externalId, first ?? rowNo);
      if (first !== undefined) {
        issues.push({
          code: IMPORT_ERROR_CODES.DUPLICATE_EXTERNAL_ID_IN_FILE,
          message: `Duplicate external_id in file (first seen on row ${first})`,
          field: 'external_id',
        });
      }
    }
    return { rowNo, externalId, issues, row };
  });
  const first = planned.find(({ row }) => row)?.row;
  const firstDay = first?.balance_as_of;
  return planned.map(({ rowNo, externalId, issues, row }) => {
    if (row && first && row.legal_entity_id !== first.legal_entity_id) {
      issues.push({
        code: OPEN_ITEM_ISSUE_CODES.LEGAL_ENTITY_MISMATCH,
        message:
          'All rows of one snapshot must belong to the same legal entity',
        field: 'legal_entity_code',
      });
    }
    if (row && firstDay && row.balance_as_of !== firstDay) {
      issues.push({
        code: OPEN_ITEM_ISSUE_CODES.SNAPSHOT_DATE_MISMATCH,
        message: 'balance_as_of must be the same on every row',
        field: 'balance_as_of',
      });
    }
    if (!row || issues.length > 0) {
      return errorRow(rowNo, externalId, issues);
    }
    const current = olderThanCurrent(row, ctx);
    return {
      row_no: rowNo,
      external_id: row.external_id,
      action: ImportRowAction.CREATE,
      entity_id: null,
      errors: [],
      warnings: [
        ...possibleDuplicateWarnings(seenDocuments, rowNo, row),
        ...olderSnapshotWarnings(current),
        ...noDueDateWarnings(row),
      ],
      normalized: current ? { ...row, current_as_of: current } : row,
    };
  });
}

/** A receivable without due date and instalments never counts as overdue; the date is not guessed. */
function noDueDateWarnings(row: NormalizedOpenItemRow): ImportRowIssue[] {
  const receivable = (parseOpenItemCents(row.remaining_amount) ?? 0n) > 0n;
  if (!receivable || row.due_date !== null || row.instalments.length > 0) {
    return [];
  }
  return [
    {
      code: OPEN_ITEM_ISSUE_CODES.NO_DUE_DATE,
      message: 'No due date, the invoice never counts as overdue',
      field: 'due_date',
    },
  ];
}

function olderSnapshotWarnings(current: string | null): ImportRowIssue[] {
  if (!current) {
    return [];
  }
  return [
    {
      code: OPEN_ITEM_ISSUE_CODES.SNAPSHOT_OLDER_THAN_CURRENT,
      message: `Current snapshot is as of ${current}; this file is older`,
      field: 'balance_as_of',
    },
  ];
}

/** The current snapshot's day when it is newer than the row's, else null. */
function olderThanCurrent(
  row: NormalizedOpenItemRow,
  ctx: OpenItemPlanContext,
): string | null {
  const current = row.legal_entity_id
    ? ctx.currentAsOfByLegalEntity?.get(row.legal_entity_id)
    : undefined;
  return current && row.balance_as_of < current ? current : null;
}
