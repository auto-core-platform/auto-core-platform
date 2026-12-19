import { BadRequestException } from '@nestjs/common';
import { GLOBAL_LIST_LIMIT_MAX } from './list-cursor.constants.js';

const INVALID_PAGINATION_CODE = 'INVALID_PAGINATION' as const;

/** Shared default page size of every list. */
export const LIST_DEFAULT_LIMIT = 50 as const;

export function invalidPaginationException(field: string): BadRequestException {
  return new BadRequestException({
    code: INVALID_PAGINATION_CODE,
    message: `${field} must be a positive integer.`,
  });
}

/** Strict positive integer; `undefined` when absent or empty, 400 INVALID_PAGINATION otherwise. */
export function parsePositiveListInt(
  raw: string | number | null | undefined,
  field: string,
): number | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw invalidPaginationException(field);
  }
  const parsed = Number.parseInt(text, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw invalidPaginationException(field);
  }
  return parsed;
}

/** Cursor-mode `limit`: default 50, values above the maximum are capped at 100, invalid values give 400. */
export function resolveListLimit(
  raw: string | number | null | undefined,
  defaultLimit: number = LIST_DEFAULT_LIMIT,
  maxLimit: number = GLOBAL_LIST_LIMIT_MAX,
): number {
  return Math.min(parsePositiveListInt(raw, 'limit') ?? defaultLimit, maxLimit);
}

/** Page-mode `page` / `pageSize`: absent stays `undefined`, anything else must be a positive integer (400 INVALID_PAGINATION). */
export function parsePageModeParams(
  page?: string,
  pageSize?: string,
): { page?: number; pageSize?: number } {
  return {
    page: parsePositiveListInt(page, 'page'),
    pageSize: parsePositiveListInt(pageSize, 'pageSize'),
  };
}

/** `limit` only exists in cursor mode; page mode rejects it instead of ignoring it. */
export function assertNoPageModeLimit(limit: unknown): void {
  if (limit !== undefined) {
    throw new BadRequestException({
      code: INVALID_PAGINATION_CODE,
      message: 'limit is only allowed in cursor mode; use pageSize.',
    });
  }
}
