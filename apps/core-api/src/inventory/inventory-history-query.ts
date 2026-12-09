import { BadRequestException } from '@nestjs/common';

export const DEFAULT_HISTORY_LIMIT = 20;
export const MAX_HISTORY_LIMIT = 100;

export function resolveHistoryLimit(raw?: string): number {
  if (raw === undefined || raw === '') return DEFAULT_HISTORY_LIMIT;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_HISTORY_LIMIT) {
    throw new BadRequestException(
      `limit must be an integer between 1 and ${MAX_HISTORY_LIMIT}`,
    );
  }
  return parsed;
}
