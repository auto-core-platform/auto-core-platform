import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const sources = readdirSync(dir)
  .filter(
    (name) => /^receivables.*\.ts$/.test(name) && !name.endsWith('.spec.ts'),
  )
  .map((name) => [name, readFileSync(`${dir}${name}`, 'utf8')] as const);

describe('receivables anti-criteria', () => {
  it('reuses the AUT-1074 balance helpers and never subtracts payments or credit notes itself', () => {
    const items = sources.find(([name]) => name === 'receivables-items.ts')![1];
    expect(items).toContain("from './invoice-balance.js'");
    expect(items).toContain(
      'loadInvoiceSettlements(prisma, context.tenantId, where)',
    );
    expect(items).toContain('computeInvoiceBalance({');
    const ownBalanceMath = /total_gross\s*-|SUM\(\s*(p\.)?amount|credit_notes/i;
    for (const [, text] of sources) {
      expect(text).not.toMatch(ownBalanceMath);
    }
  });

  it('reads with typed Prisma only, no raw SQL and no lint suppression (AUT-65)', () => {
    for (const [, text] of sources) {
      expect(text).not.toMatch(
        /\$queryRaw|\$executeRaw|Prisma\.sql|eslint-disable/,
      );
    }
  });

  it('adds no schema object for receivables (no schema change)', () => {
    const schema = readFileSync(
      fileURLToPath(new URL('../../../prisma/schema.prisma', import.meta.url)),
      'utf8',
    );
    expect(schema).not.toMatch(/model\s+\w*Receivable/i);
    expect(schema).not.toMatch(/@@map\("\w*receivable/i);
  });

  it('has no feature flag guard on the controller', () => {
    const controller = sources.find(
      ([name]) => name === 'receivables.controller.ts',
    )![1];
    expect(controller).not.toMatch(/Enabled|FeatureFlag|enabled/);
  });
});
