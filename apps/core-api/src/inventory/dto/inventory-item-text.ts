import type { TrimmedTextErrorCodes } from '../../common/decorators/trimmed-non-empty-string.decorator.js';

/** Part number and name limits (AUT-2417); the DB columns are unbounded, so the DTO is the only guard. */
export const CATALOG_ITEM_SKU_MAX_LENGTH = 64;
export const CATALOG_ITEM_NAME_MAX_LENGTH = 200;

export const CATALOG_ITEM_SKU_ERROR_CODES: TrimmedTextErrorCodes = {
  summary: 'CATALOG_ITEM_VALIDATION_FAILED',
  blank: 'CATALOG_ITEM_SKU_BLANK',
  tooLong: 'CATALOG_ITEM_SKU_TOO_LONG',
};

export const CATALOG_ITEM_NAME_ERROR_CODES: TrimmedTextErrorCodes = {
  summary: 'CATALOG_ITEM_VALIDATION_FAILED',
  blank: 'CATALOG_ITEM_NAME_BLANK',
  tooLong: 'CATALOG_ITEM_NAME_TOO_LONG',
};
