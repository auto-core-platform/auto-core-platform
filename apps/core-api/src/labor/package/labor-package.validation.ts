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
  OPERATION_NOT_FOUND: 'LABOR_PACKAGE_OPERATION_NOT_FOUND',
  PART_NOT_FOUND: 'LABOR_PACKAGE_PART_NOT_FOUND',
  FITMENT_INVALID: 'LABOR_PACKAGE_FITMENT_INVALID',
  NO_VALID_VERSION: 'WORKSHOP_PACKAGE_NO_VALID_VERSION',
} as const;

function invalidItems(message: string): never {
  throw new UnprocessableEntityException({
    code: LABOR_PACKAGE_ERROR_CODES.ITEMS_INVALID,
    message,
  });
}

function assertTextItem(item: LaborPackageItemInputDto, hasRef: boolean) {
  if (hasRef || !item.description?.trim()) {
    invalidItems('A text item needs only a description.');
  }
  if (item.quantity !== 0 || (item.unitPrice ?? null) !== null) {
    invalidItems('A text item has quantity 0 and no price.');
  }
}

const hasRef = (id: unknown, text: string | null | undefined): boolean =>
  Boolean(id) || (text ?? '').trim() !== '';

function assertItemRefs(item: LaborPackageItemInputDto): void {
  const hasOp = hasRef(item.laborOperationId, item.laborOperationCode);
  const hasPart = hasRef(item.catalogItemId, item.catalogItemSku);
  if (item.type === 'TEXT') {
    assertTextItem(item, hasOp || hasPart);
    return;
  }
  const refsOk = item.type === 'LABOR' ? hasOp && !hasPart : hasPart && !hasOp;
  if (!refsOk) {
    invalidItems(
      item.type === 'LABOR'
        ? 'A labor item needs exactly a labor operation.'
        : 'A part item needs exactly a catalog part.',
    );
  }
  if (!(item.quantity > 0)) {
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
