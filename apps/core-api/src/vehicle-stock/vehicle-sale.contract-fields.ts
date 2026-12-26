import { UnprocessableEntityException } from '@nestjs/common';
import type { CustomerType } from '@prisma/client';
import type { VehicleSaleContractDto } from './dto/vehicle-sale-contract.dto.js';

export const GEWAEHRLEISTUNG_EXCLUSION_REQUIRES_BUSINESS =
  'GEWAEHRLEISTUNG_EXCLUSION_REQUIRES_BUSINESS';

const TEXT_FIELDS = [
  'known_defects',
  'shortening_reason',
  'handover_items',
  'payment_method_note',
  'payment_terms_note',
  'oral_promises',
] as const;

type ContractData = {
  [K in (typeof TEXT_FIELDS)[number]]?: string | null;
} & {
  warranty_excluded?: boolean;
  eu_warranty_notice_shown?: boolean;
  previous_owner_count?: number | null;
};

/** The contract columns a request changes; blank texts are stored as null. */
export function contractFieldData(dto: VehicleSaleContractDto): ContractData {
  const data: ContractData = {};
  for (const field of TEXT_FIELDS) {
    if (dto[field] !== undefined) data[field] = dto[field]?.trim() || null;
  }
  if (dto.eu_warranty_notice_shown !== undefined) {
    data.eu_warranty_notice_shown = dto.eu_warranty_notice_shown;
  }
  if (dto.previous_owner_count !== undefined) {
    data.previous_owner_count = dto.previous_owner_count;
  }
  return data;
}

/**
 * The Gewährleistung can only be excluded towards a business buying as a business. Asking for it
 * otherwise is refused; a stored exclusion is dropped once the buyer no longer qualifies.
 */
export function warrantyExclusionData(input: {
  requested: boolean | undefined;
  stored: boolean;
  buyerType: CustomerType | undefined;
  buyerIsConsumer: boolean;
}): { warranty_excluded?: boolean } {
  const allowed = input.buyerType === 'COMPANY' && !input.buyerIsConsumer;
  if (input.requested && !allowed) {
    throw new UnprocessableEntityException({
      code: GEWAEHRLEISTUNG_EXCLUSION_REQUIRES_BUSINESS,
      message:
        'Die Gewährleistung kann nur bei Firmenkunden ausgeschlossen werden.',
    });
  }
  const next = allowed && (input.requested ?? input.stored);
  return next === input.stored ? {} : { warranty_excluded: next };
}
