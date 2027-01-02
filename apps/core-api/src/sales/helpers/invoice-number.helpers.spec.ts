import { afterEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFinanceFakeTx } from '../../finance/legal-entity-finance-settings.spec.support.js';
import {
  calendarDateInTimeZone,
  calendarYearInTimeZone,
  generateInvoiceNumber,
  parseCalendarDateInTimeZone,
} from './invoice-number.helpers.js';

const SRC_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

function collectNonSpecTsFiles(dir: string): string[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectNonSpecTsFiles(fullPath));
    } else if (
      entry.name.endsWith('.ts') &&
      !entry.name.endsWith('.spec.ts') &&
      !entry.name.endsWith('.test.ts')
    ) {
      files.push(fullPath);
    }
  }
  return files;
}

describe('generateInvoiceNumber', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function singleEntityTx(prefix = 'RE-{YYYY}-', timezone = 'Europe/Vienna') {
    return createFinanceFakeTx({
      entities: [{ id: 'le-1', timezone }],
      sites: { 'site-1': 'le-1' },
      tenantPrefix: prefix,
      entityRows: [{ legal_entity_id: 'le-1', invoice_prefix: prefix }],
    });
  }

  // AUT-1008 Scenario 1: 2027-01-01 00:30 Vienna = 2026-12-31 23:30 UTC
  it('uses Europe/Vienna year at 2027-01-01 00:30 Vienna (23:30 UTC) and returns number 1 of 2027', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-31T23:30:00.000Z') });
    const { tx, sequenceRows, tenantRow } = singleEntityTx();

    const result = await generateInvoiceNumber(tx, 'tenant-1');

    expect(result).toBe('RE-2027-0001');
    expect(sequenceRows).toEqual([
      expect.objectContaining({
        legal_entity_id: 'le-1',
        year: 2027,
        current: 1,
      }),
    ]);
    // single entity: the tenant-wide mirror stays in step (no visible change)
    expect(tenantRow.next_invoice_number).toBe(2);
  });

  it.each([
    {
      prefix: 'RE-{YYYY}-',
      current: 4513,
      expected: 'RE-2026-4513',
      year: 2026,
    },
    { prefix: 'INV-', current: 7, expected: 'INV-0007', year: 0 },
    { prefix: 'AT-{YYYY}/', current: 42, expected: 'AT-2026/0042', year: 2026 },
  ])(
    'formats prefix "$prefix" with sequence $current as "$expected"',
    async ({ prefix, current, expected, year }) => {
      vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z') });
      const { tx, sequenceRows } = singleEntityTx(prefix);
      sequenceRows.push({
        id: 'seq-0',
        tenant_id: 'tenant-1',
        legal_entity_id: 'le-1',
        year,
        current: current - 1,
      });

      const result = await generateInvoiceNumber(tx, 'tenant-1');

      expect(result).toBe(expected);
      expect(sequenceRows[0]).toEqual(
        expect.objectContaining({ year, current }),
      );
    },
  );

  it('uses the issuing site timezone when siteId is provided', async () => {
    // 2027-01-01 02:00 UTC is 2026-12-31 21:00 in America/New_York
    vi.useFakeTimers({ now: new Date('2027-01-01T02:00:00.000Z') });
    const { tx, sequenceRows } = singleEntityTx(
      'RE-{YYYY}-',
      'America/New_York',
    );

    const result = await generateInvoiceNumber(tx, 'tenant-1', {
      siteId: 'site-1',
    });

    expect(sequenceRows[0]).toEqual(expect.objectContaining({ year: 2026 }));
    expect(result).toBe('RE-2026-0001');
  });

  // AUT-3468: the counter of a circle without year knows nothing about issued numbers
  it('rejects a taken number with its own code and the next free one', async () => {
    const { tx } = createFinanceFakeTx({
      entities: [{ id: 'le-1' }],
      entityRows: [{ legal_entity_id: 'le-1', invoice_prefix: 'RE-2026-' }],
      invoiceNumbers: ['RE-2026-0001', 'RE-2026-0002'],
    });

    await expect(generateInvoiceNumber(tx, 'tenant-1')).rejects.toMatchObject({
      status: 409,
      response: {
        code: 'INVOICE_NUMBER_ALREADY_USED',
        takenNumber: 'RE-2026-0001',
        nextFreeNumber: '3',
        legalEntityId: 'le-1',
      },
    });
  });

  // AUT-1651: two legal entities of one tenant
  describe('per legal entity (AUT-1651)', () => {
    function twoEntityTx() {
      return createFinanceFakeTx({
        entities: [{ id: 'le-sales' }, { id: 'le-workshop' }],
        sites: { 'site-sales': 'le-sales', 'site-workshop': 'le-workshop' },
        entityRows: [
          { legal_entity_id: 'le-sales', invoice_prefix: 'RE-{YYYY}-' },
          { legal_entity_id: 'le-workshop', invoice_prefix: 'RE2-{YYYY}-' },
        ],
      });
    }

    it('numbers each legal entity in its own gap-free series', async () => {
      vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z') });
      const { tx } = twoEntityTx();

      const numbers = [
        await generateInvoiceNumber(tx, 'tenant-1', { siteId: 'site-sales' }),
        await generateInvoiceNumber(tx, 'tenant-1', {
          siteId: 'site-workshop',
        }),
        await generateInvoiceNumber(tx, 'tenant-1', { siteId: 'site-sales' }),
        await generateInvoiceNumber(tx, 'tenant-1', {
          siteId: 'site-workshop',
        }),
      ];

      expect(numbers).toEqual([
        'RE-2026-0001',
        'RE2-2026-0001',
        'RE-2026-0002',
        'RE2-2026-0002',
      ]);
    });

    it('prefers an explicit legal entity over the site', async () => {
      vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z') });
      const { tx } = twoEntityTx();

      const result = await generateInvoiceNumber(tx, 'tenant-1', {
        siteId: 'site-sales',
        legalEntityId: 'le-workshop',
      });

      expect(result).toBe('RE2-2026-0001');
    });

    it('creates the settings of a new entity with its own free prefix', async () => {
      vi.useFakeTimers({ now: new Date('2026-06-15T12:00:00.000Z') });
      const { tx, entityRows } = createFinanceFakeTx({
        entities: [{ id: 'le-a' }, { id: 'le-b' }],
        sites: { 'site-b': 'le-b' },
        tenantPrefix: 'INV-{YYYY}-',
      });

      await generateInvoiceNumber(tx, 'tenant-1');
      const second = await generateInvoiceNumber(tx, 'tenant-1', {
        siteId: 'site-b',
      });

      expect(entityRows.map((row) => row.invoice_prefix)).toEqual([
        'INV-{YYYY}-',
        'RE2-{YYYY}-',
      ]);
      expect(second).toBe('RE2-2026-0001');
    });
  });

  it('has no other RE- literal building invoice numbers in core-api src', () => {
    const files = collectNonSpecTsFiles(SRC_ROOT);
    const offenders: string[] = [];
    const pattern = /['"`]RE-(?:\$\{|\d{4}-)/;
    const allowedSampleFiles = new Set([
      'sales/helpers/invoice-number.helpers.ts',
      'document-branding/document-branding-preview.ts',
      'search/dto/search-query.dto.ts',
    ]);

    for (const file of files) {
      const rel = relative(SRC_ROOT, file).replaceAll('\\', '/');
      if (
        allowedSampleFiles.has(rel) ||
        rel.endsWith('.spec.support.ts') ||
        rel.startsWith('finance/accounting-export/fixtures/')
      ) {
        continue;
      }
      const content = readFileSync(file, 'utf8');
      if (pattern.test(content)) {
        offenders.push(rel);
      }
    }

    expect(offenders).toEqual([]);
  });

  it.each([
    {
      instant: '2026-12-31T23:30:00.000Z',
      timeZone: 'Europe/Vienna',
      expected: '2027-01-01',
    },
    {
      instant: '2026-07-15T22:30:00.000Z',
      timeZone: 'Europe/Vienna',
      expected: '2026-07-16',
    },
    {
      instant: '2027-01-01T02:00:00.000Z',
      timeZone: 'America/New_York',
      expected: '2026-12-31',
    },
  ])(
    'calendarDateInTimeZone resolves $instant in $timeZone to $expected',
    ({ instant, timeZone, expected }) => {
      expect(calendarDateInTimeZone(new Date(instant), timeZone)).toBe(
        expected,
      );
    },
  );

  it.each([
    {
      input: '2027-01-01',
      timeZone: 'Europe/Vienna',
      expectedIso: '2027-01-01T12:00:00.000Z',
      expectedDay: '2027-01-01',
      expectedYear: 2027,
    },
    {
      input: '2026-12-31T23:30:00.000Z',
      timeZone: 'Europe/Vienna',
      expectedIso: '2027-01-01T12:00:00.000Z',
      expectedDay: '2027-01-01',
      expectedYear: 2027,
    },
    {
      input: '2027-01-01',
      timeZone: 'America/New_York',
      expectedIso: '2027-01-01T12:00:00.000Z',
      expectedDay: '2027-01-01',
      expectedYear: 2027,
    },
    {
      input: '2027-02-30',
      timeZone: 'Europe/Vienna',
      expectedIso: null,
      expectedDay: null,
      expectedYear: null,
    },
  ])(
    'parseCalendarDateInTimeZone parses $input in $timeZone',
    ({ input, timeZone, expectedIso, expectedDay, expectedYear }) => {
      const parsed = parseCalendarDateInTimeZone(input, timeZone);
      expect(parsed?.toISOString() ?? null).toBe(expectedIso);
      if (parsed) {
        expect(calendarDateInTimeZone(parsed, timeZone)).toBe(expectedDay);
        expect(calendarYearInTimeZone(parsed, timeZone)).toBe(expectedYear);
      }
    },
  );
});
