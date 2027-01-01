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
};

/**
 * True when someone else stored another value since the edit started. A stored value that already
 * reads as the new one passes, so a repeated save after a lost answer is not refused.
 */
function isStale<K extends Field>(
  field: K,
  row: WarrantyClaimRow,
  next: WarrantyClaimValuesDto,
  base: WarrantyClaimValuesDto,
): boolean {
  if (next[field] === undefined || base[field] === undefined) return false;
  // The table pairs each field with its own value type; TypeScript loses the pairing in a lookup by key.
  const [comparable, stored] = FIELDS[field] as [
    (value: WarrantyClaimValuesDto[K]) => unknown,
    (claim: WarrantyClaimRow) => unknown,
  ];
  const current = stored(row);
  return (
    current !== comparable(base[field]) && current !== comparable(next[field])
  );
}

/** AUT-4236: a save based on an older value than the stored one is refused as a whole. */
export function assertWarrantyClaimNotStale(
  row: WarrantyClaimRow,
  dto: UpdateWarrantyClaimDto,
): void {
  const { base } = dto;
  if (!base) return;
  const fields = Object.keys(FIELDS) as Field[];
  if (!fields.some((field) => isStale(field, row, dto, base))) return;
  throw new ConflictException({
    code: WARRANTY_CLAIM_ERROR_CODES.STALE,
    message: 'The warranty claim was changed since it was loaded.',
  });
}
