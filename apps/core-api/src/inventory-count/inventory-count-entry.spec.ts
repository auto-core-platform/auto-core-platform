import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  parseAndAssertCountedAt,
  recordCountEntry,
} from './inventory-count-entry.js';

describe('parseAndAssertCountedAt (AUT-3156)', () => {
  const openedAt = new Date('2026-12-21T08:00:00.000Z');
  const now = new Date('2026-12-21T14:00:00.000Z');

  it('returns undefined when countedAt is omitted', () => {
    expect(parseAndAssertCountedAt(undefined, openedAt, now)).toBeUndefined();
  });

  it('accepts a timestamp between openedAt and now', () => {
    const parsed = parseAndAssertCountedAt(
      '2026-12-21T10:00:00.000Z',
      openedAt,
      now,
    );
    expect(parsed?.toISOString()).toBe('2026-12-21T10:00:00.000Z');
  });

  it('rejects a timestamp before openedAt with INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE', () => {
    expect(() =>
      parseAndAssertCountedAt('2026-12-21T07:59:59.000Z', openedAt, now),
    ).toThrow(BadRequestException);
    try {
      parseAndAssertCountedAt('2026-12-21T07:59:59.000Z', openedAt, now);
    } catch (error) {
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE',
      });
    }
  });

  it('rejects a timestamp in the future with INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE', () => {
    try {
      parseAndAssertCountedAt('2026-12-21T14:00:01.000Z', openedAt, now);
      throw new Error('expected BadRequestException');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'INVENTORY_COUNT_COUNTED_AT_OUT_OF_RANGE',
      });
    }
  });
});

describe('recordCountEntry with countedAt (AUT-3156)', () => {
  it('queries ledger head at countedAt scoped to tenant_id and stores counted_at', async () => {
    const aggregateCalls: unknown[] = [];
    const createCalls: unknown[] = [];
    const tx = {
      inventoryCountLine: {
        findFirstOrThrow: () =>
          Promise.resolve({ catalog_item: { unit: 'PCS' } }),
        update: () => Promise.resolve({}),
      },
      inventoryTransaction: {
        aggregate: (args: unknown) => {
          aggregateCalls.push(args);
          return Promise.resolve({ _max: { seq: 10n } });
        },
      },
      inventoryCountEntry: {
        create: (args: unknown) => {
          createCalls.push(args);
          return Promise.resolve({});
        },
      },
    };
    const countedAt = new Date('2026-12-21T10:00:00.000Z');
    await recordCountEntry(
      tx as never,
      { tenantId: 't-1', siteId: 's-1' },
      {
        lineId: 'line-1',
        quantity: new Prisma.Decimal(48),
        userId: 'u-1',
        installationId: null,
        countedAt,
      },
    );

    expect(aggregateCalls[0]).toEqual({
      _max: { seq: true },
      where: {
        tenant_id: 't-1',
        site_id: 's-1',
        createdAt: { lte: countedAt },
      },
    });
    expect(createCalls[0]).toEqual({
      data: {
        tenant_id: 't-1',
        line_id: 'line-1',
        quantity: new Prisma.Decimal(48),
        counted_at: countedAt,
        counted_by_user_id: 'u-1',
        installation_id: null,
        ledger_seq_at_count: 10n,
      },
    });
  });
});
