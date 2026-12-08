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

type HistoryCursor = { createdAt: Date; seq: bigint };

export function encodeHistoryCursor(row: {
  createdAt: Date;
  seq: bigint;
}): string {
  return Buffer.from(
    JSON.stringify({ t: row.createdAt.toISOString(), s: row.seq.toString() }),
    'utf8',
  ).toString('base64url');
}

export function decodeHistoryCursor(raw?: string): HistoryCursor | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8'),
    ) as { t?: unknown; s?: unknown };
    if (
      typeof parsed.t === 'string' &&
      typeof parsed.s === 'string' &&
      /^\d+$/.test(parsed.s)
    ) {
      const createdAt = new Date(parsed.t);
      if (!Number.isNaN(createdAt.getTime())) {
        return { createdAt, seq: BigInt(parsed.s) };
      }
    }
  } catch {
    // falls through to the shared invalid-cursor error
  }
  throw new BadRequestException('Invalid history cursor');
}
