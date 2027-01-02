import { ConflictException } from '@nestjs/common';
import type {
  UpdateWarrantyClaimDto,
  WarrantyClaimValuesDto,
} from './dto/warranty-claim.dto.js';
import type { WarrantyClaimRow } from './warranty-claim.mapper.js';
import {
  WARRANTY_CLAIM_ERROR_CODES,
  normalizeWarrantyClaimText,
} from './warranty-claim.rules.js';
import { sortedClaimData } from './warranty-claim.update.js';

type Field = keyof WarrantyClaimValuesDto;

/** Gives two values the same text when the claim would store the same thing for them. */
function text(value: string | null | undefined): string | null {
  return normalizeWarrantyClaimText(value ?? null);
}

function amount(value: number | null | undefined): string | null {
  return value === null || value === undefined ? null : value.toFixed(2);
}

function ids(value: readonly string[] | undefined): string {
  return [...new Set(value ?? [])].sort().join();
}

/** For each field: the comparable form of a sent value, and of the stored one. */
const FIELDS: {
  [K in Field]-?: [
    (value: WarrantyClaimValuesDto[K]) => unknown,
    (row: WarrantyClaimRow) => unknown,
  ];
} = {
  type: [(value) => value, (row) => row.type],
  complaint: [text, (row) => text(row.complaint)],
  causeCorrection: [text, (row) => text(row.cause_correction)],
  claimedAmountNet: [
    amount,
    (row) => row.claimed_amount_net?.toFixed(2) ?? null,
  ],
  lineItemIds: [
    ids,
    (row) => ids(row.lines.map((line) => line.workshop_task_line_item_id)),
  ],
  data: [sortedClaimData, (row) => sortedClaimData(row.claim_data)],
  causingPartLineItemId: [
    (value) => value ?? null,
    (row) => row.causing_part_line_item_id ?? null,
  ],
  mainLabourLineItemId: [
    (value) => value ?? null,
    (row) => row.main_labour_line_item_id ?? null,
  ],
  approvedAmountNet: [
    amount,
    (row) => row.approved_amount_net?.toFixed(2) ?? null,
  ],
  differenceBearer: [
    (value) => value ?? null,
    (row) => row.difference_bearer ?? null,
  ],
  externalReference: [text, (row) => text(row.external_reference)],
  decisionDate: [
    (value) => value ?? null,
    (row) => row.decision_date?.toISOString().slice(0, 10) ?? null,
  ],
  decisionNote: [text, (row) => text(row.decision_note)],
  submitByDate: [
    (value) => value ?? null,
    (row) => row.submit_by_date?.toISOString().slice(0, 10) ?? null,
  ],
  followUpDate: [
    (value) => value ?? null,
    (row) => row.follow_up_date?.toISOString().slice(0, 10) ?? null,
  ],
};

/**
 * True when someone else stored another value since the edit started. A stored value that already
 * reads as the new one passes, so a repeated save after a lost answer is not refused. A value that
 * is not written counts only for a status change, which is decided on what the advisor saw.
 */
function isStale<K extends Field>(
  field: K,
  row: WarrantyClaimRow,
  next: WarrantyClaimValuesDto,
  base: WarrantyClaimValuesDto,
  changesStatus: boolean,
): boolean {
  if (base[field] === undefined) return false;
  const written = next[field] !== undefined;
  if (!written && !changesStatus) return false;
  // The table pairs each field with its own value type; TypeScript loses the pairing in a lookup by key.
  const [comparable, stored] = FIELDS[field] as [
    (value: WarrantyClaimValuesDto[K]) => unknown,
    (claim: WarrantyClaimRow) => unknown,
  ];
  const current = stored(row);
  if (current === comparable(base[field])) return false;
  return !written || current !== comparable(next[field]);
}

/** AUT-4236: a save based on an older value than the stored one is refused as a whole. */
export function assertWarrantyClaimNotStale(
  row: WarrantyClaimRow,
  dto: UpdateWarrantyClaimDto,
): void {
  const { base } = dto;
  if (!base) return;
  // Somebody else moved the claim on: what was editable then may be locked now.
  const moved =
    base.status !== undefined &&
    base.status !== row.status &&
    dto.status !== row.status;
  const changesStatus = dto.status !== undefined && dto.status !== row.status;
  const fields = Object.keys(FIELDS) as Field[];
  const overtaken = fields.some((field) =>
    isStale(field, row, dto, base, changesStatus),
  );
  if (!moved && !overtaken) return;
  throw new ConflictException({
    code: WARRANTY_CLAIM_ERROR_CODES.STALE,
    message: 'The warranty claim was changed since it was loaded.',
  });
}
