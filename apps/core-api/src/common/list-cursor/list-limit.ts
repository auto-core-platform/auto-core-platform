import { BadRequestException } from '@nestjs/common';
import {
  LIST_LIMIT_INVALID_CODE,
  LIST_PAGE_INVALID_CODE,
} from './list-cursor.constants.js';

function listLimitInvalidException(max: number): BadRequestException {
  return new BadRequestException({
    code: LIST_LIMIT_INVALID_CODE,
    message: `limit must be a whole number from 1 to ${max}.`,
  });
}

/**
 * Reads a `limit` query value. No value gives the default; anything that is not a whole number from 1 to `max` is a
 * 400 `LIST_LIMIT_INVALID`, never a silently corrected page size (AUT-2538).
 */
export function parseListLimit(
  raw: string | number | undefined,
  options: { defaultLimit: number; max: number },
): number {
  if (raw === undefined) {
    return options.defaultLimit;
  }
  const text = String(raw).trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > options.max) {
    throw listLimitInvalidException(options.max);
  }
  return parsed;
}

/** Deepest row an offset page may reach, so a huge `page` never becomes a huge `skip`. */
const LIST_OFFSET_ROW_CEILING = 10_000;

/** Reads a 1-based `page` query value; no value is page 1, anything else but a whole number from 1 within the row ceiling is 400 `LIST_PAGE_INVALID`. */
export function parseListPage(raw: string | undefined, limit: number): number {
  if (raw === undefined) {
    return 1;
  }
  const text = raw.trim();
  const parsed = /^\d+$/.test(text) ? Number(text) : Number.NaN;
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < 1 ||
    parsed * limit > LIST_OFFSET_ROW_CEILING
  ) {
    throw new BadRequestException({
      code: LIST_PAGE_INVALID_CODE,
      message: 'page must be a whole number from 1.',
    });
  }
  return parsed;
}
