import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const SRC = join(MODULE_DIR, '..', '..');

/** A hand-written "bill-to, else customer". The customer's `default_bill_to_customer_id` is something else. */
const COPY =
  /(?<![A-Za-z_])(bill_to_customer(_id)?|billToCustomerId)\s*\?\?(?!\s*null\b)/;

const sources = (readdirSync(SRC, { recursive: true }) as string[]).filter(
  (file) =>
    file.endsWith('.ts') &&
    !/\.spec(\.support)?\.ts$/.test(file) &&
    !join(SRC, file).startsWith(MODULE_DIR),
);

describe('who pays: one module (AUT-4641)', () => {
  it('WHEN the pattern is searched THEN it recognises a copy and leaves the customer default alone', () => {
    expect(COPY.test('order.bill_to_customer_id ?? order.customer_id')).toBe(
      true,
    );
    expect(COPY.test('order.bill_to_customer ??\n  order.customer')).toBe(true);
    expect(COPY.test('customer.default_bill_to_customer_id ?? []')).toBe(false);
    expect(COPY.test('row.bill_to_customer_id ?? null')).toBe(false);
  });

  it('WHEN the API sources are searched THEN no copy of the rule is outside invoices/payer', () => {
    expect(sources.length).toBeGreaterThan(100);
    const copies = sources.filter((file) =>
      COPY.test(readFileSync(join(SRC, file), 'utf8')),
    );
    expect(copies.map((file) => relative(SRC, join(SRC, file)))).toEqual([]);
  });
});
