import {
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type {
  LaborPackageItemInputDto,
  LaborPackageVersionInputDto,
} from '../dto/labor-package.dto.js';

export const LABOR_PACKAGE_ERROR_CODES = {
  CODE_TAKEN: 'LABOR_PACKAGE_CODE_TAKEN',
  VERSION_OVERLAP: 'LABOR_PACKAGE_VERSION_OVERLAP',
  ITEMS_INVALID: 'LABOR_PACKAGE_ITEMS_INVALID',
  FITMENT_INVALID: 'LABOR_PACKAGE_FITMENT_INVALID',
  NO_VALID_VERSION: 'WORKSHOP_PACKAGE_NO_VALID_VERSION',
} as const;

function invalidItems(message: string): never {
  throw new UnprocessableEntityException({
    code: LABOR_PACKAGE_ERROR_CODES.ITEMS_INVALID,
    message,
  });
}

function assertItemRefs(item: LaborPackageItemInputDto): void {
  const hasOp = Boolean(
    item.laborOperationId || item.laborOperationCode?.trim(),
  );
  const hasPart = Boolean(item.catalogItemId || item.catalogItemSku?.trim());
  if (item.type === 'LABOR' && (!hasOp || hasPart)) {
    invalidItems('A labor item needs exactly a labor operation.');
  }
  if (item.type === 'PART' && (!hasPart || hasOp)) {
    invalidItems('A part item needs exactly a catalog part.');
  }
  if (item.type === 'TEXT') {
    if (hasOp || hasPart || !item.description?.trim()) {
      invalidItems('A text item needs only a description.');
    }
    if (item.quantity !== 0 || (item.unitPrice ?? null) !== null) {
      invalidItems('A text item has quantity 0 and no price.');
    }
  } else if (!(item.quantity > 0)) {
    invalidItems('Labor and part items need a quantity above 0.');
  }
}

/** Rules every version must satisfy before it is stored. */
export function assertValidVersionInput(
  input: LaborPackageVersionInputDto,
): void {
  if (input.validTo && input.validTo < input.validFrom) {
    throw new BadRequestException({
      code: LABOR_PACKAGE_ERROR_CODES.FITMENT_INVALID,
      message: 'valid_to must not be before valid_from.',
    });
  }
  if (input.fitModel && !input.fitMake) {
    throw new BadRequestException({
      code: LABOR_PACKAGE_ERROR_CODES.FITMENT_INVALID,
      message: 'A model limit needs a make.',
    });
  }
  if (
    input.fitYearFrom != null &&
    input.fitYearTo != null &&
    input.fitYearFrom > input.fitYearTo
  ) {
    throw new BadRequestException({
      code: LABOR_PACKAGE_ERROR_CODES.FITMENT_INVALID,
      message: 'year_from must not be after year_to.',
    });
  }
  input.items.forEach(assertItemRefs);
  if (!input.items.some((item) => item.type !== 'TEXT')) {
    invalidItems('A version needs at least one labor or part item.');
  }
}
