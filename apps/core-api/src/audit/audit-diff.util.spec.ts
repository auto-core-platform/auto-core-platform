import { describe, expect, it } from 'vitest';
import {
  buildAuditChangeSet,
  computeAuditDiff,
  normalizeAuditValue,
} from './audit-diff.util.js';
import { REDACTED_VALUE } from './audit-redaction.util.js';

class Decimal {
  constructor(private readonly value: string) {}

  toString(): string {
    return this.value;
  }

  toJSON(): string {
    return this.value;
  }
}

class DecimalWithToFixed {
  constructor(private readonly value: string) {}

  toFixed(): string {
    return this.value;
  }

  toString(): string {
    return this.value;
  }
}

describe('audit diff utilities', () => {
  it('omits private Vehicle identity resolution state from snapshots and diffs', () => {
    const result = buildAuditChangeSet(
      {
        id: 'vehicle-1',
        vin: 'WVWZZZ1JZXW000001',
        identity_resolution_token: 'token-before',
        identity_resolution_generation: 1,
      },
      {
        id: 'vehicle-1',
        vin: 'WVWZZZ1JZXW000002',
        identity_resolution_token: 'token-after',
        identity_resolution_generation: 2,
      },
    );

    expect(result.before).toEqual({
      id: 'vehicle-1',
      vin: 'WVWZZZ1JZXW000001',
    });
    expect(result.after).toEqual({
      id: 'vehicle-1',
      vin: 'WVWZZZ1JZXW000002',
    });
    expect(result.diff).toEqual({
      vin: {
        before: 'WVWZZZ1JZXW000001',
        after: 'WVWZZZ1JZXW000002',
      },
    });
    expect(result.redactedFields).toEqual([
      'identity_resolution_generation',
      'identity_resolution_token',
    ]);
  });

  it('normalizes dates, decimal-like values, and omits undefined fields', () => {
    const normalized = normalizeAuditValue({
      createdAt: new Date('2026-05-26T10:00:00.000Z'),
      total: new Decimal('19.99'),
      nested: {
        optional: undefined,
        amount: new Decimal('5.50'),
      },
      items: [new Decimal('1.25'), undefined, new Date('2026-01-01T00:00:00.000Z')],
    });

    expect(normalized).toEqual({
      createdAt: '2026-05-26T10:00:00.000Z',
      total: '19.99',
      nested: {
        amount: '5.50',
      },
      items: ['1.25', null, '2026-01-01T00:00:00.000Z'],
    });
  });

  it('normalizes decimal-like values detected via toFixed', () => {
    const normalized = normalizeAuditValue({
      tax: new DecimalWithToFixed('7.75'),
    });

    expect(normalized).toEqual({
      tax: '7.75',
    });
  });

  it('returns empty changed fields and diff when records are unchanged', () => {
    const before = { status: 'DRAFT', quantity: 1 };
    const after = { status: 'DRAFT', quantity: 1 };

    const result = computeAuditDiff(before, after);

    expect(result.changedFields).toEqual([]);
    expect(result.diff).toEqual({});
  });

  it('computes single-field and multi-field top-level changes including null transitions', () => {
    const result = computeAuditDiff(
      {
        status: 'DRAFT',
        notes: 'old',
        assigned_to: null,
      },
      {
        status: 'CONFIRMED',
        notes: null,
        assigned_to: 'user-1',
      },
    );

    expect(result.changedFields).toEqual(['assigned_to', 'notes', 'status']);
    expect(result.diff).toEqual({
      assigned_to: { before: null, after: 'user-1' },
      notes: { before: 'old', after: null },
      status: { before: 'DRAFT', after: 'CONFIRMED' },
    });
  });

  it('redacts snapshots before computing persisted diff output', () => {
    const result = buildAuditChangeSet(
      {
        user: 'jane@example.com',
        password: 'before-secret',
        profile: {
          refreshToken: 'before-refresh',
        },
      },
      {
        user: 'jane@example.com',
        password: 'after-secret',
        profile: {
          refreshToken: 'after-refresh',
        },
        access_token: 'new-access',
      },
    );

    expect(result.before).toEqual({
      user: 'jane@example.com',
      password: REDACTED_VALUE,
      profile: {
        refreshToken: REDACTED_VALUE,
      },
    });
    expect(result.after).toEqual({
      user: 'jane@example.com',
      password: REDACTED_VALUE,
      profile: {
        refreshToken: REDACTED_VALUE,
      },
      access_token: REDACTED_VALUE,
    });
    expect(result.redactedFields).toEqual([
      'access_token',
      'password',
      'profile.refreshToken',
    ]);
    expect(result.diff).toEqual({
      access_token: { before: undefined, after: REDACTED_VALUE },
    });
    expect(result.changedFields).toEqual(['access_token']);
  });

  it('detects changes when nested objects have same key counts but different key names', () => {
    const before = {
      config: { a: undefined as unknown as string },
    };
    const after = {
      config: { b: undefined as unknown as string },
    };

    const result = computeAuditDiff(before, after);

    expect(result.changedFields).toEqual(['config']);
    expect(result.diff).toEqual({
      config: {
        before: { a: undefined },
        after: { b: undefined },
      },
    });
  });

  it('treats nested objects with same keys in different insertion orders as equal', () => {
    const before = {
      meta: { foo: '1', bar: '2' },
    };
    const after = {
      meta: { bar: '2', foo: '1' },
    };

    const result = computeAuditDiff(before, after);

    expect(result.changedFields).toEqual([]);
    expect(result.diff).toEqual({});
  });
});
