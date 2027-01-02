import { describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import {
  assertNoCreditNoteOffsetParams,
  buildCreditNoteListWhere,
  creditNoteListFilterContext,
  resolveCreditNoteCursorLimit,
  resolveCreditNoteCursorSort,
} from './credit-note-list-cursor.js';

describe('credit note list cursor helpers', () => {
  it.each([
    [undefined, undefined, 'createdAt', 'desc'],
    ['createdAt', 'asc', 'createdAt', 'asc'],
    ['date', undefined, 'date', 'desc'],
  ])(
    'WHEN sort is (%s, %s) THEN the cursor sort is %s %s',
    (sortField, sortDirection, field, direction) => {
      expect(
        resolveCreditNoteCursorSort(
          sortField,
          sortDirection as 'asc' | 'desc' | undefined,
        ),
      ).toMatchObject({ field, direction });
    },
  );

  it('WHEN the sort is not migrated THEN it is rejected and stays offset', () => {
    expect(() => resolveCreditNoteCursorSort('credit_number')).toThrow();
    expect(() => resolveCreditNoteCursorSort('constructor')).toThrow();
  });

  it('WHEN page is sent in cursor mode THEN it is forbidden', () => {
    expect(() => assertNoCreditNoteOffsetParams({ page: '2' })).toThrow();
    expect(() => assertNoCreditNoteOffsetParams({})).not.toThrow();
  });

  it('WHEN a limit is sent THEN it defaults to 50 and rejects invalid values and caps at 100', () => {
    expect(resolveCreditNoteCursorLimit(undefined)).toBe(50);
    expect(() => resolveCreditNoteCursorLimit('0')).toThrow();
    expect(resolveCreditNoteCursorLimit('500')).toBe(100);
  });

  it('WHEN the search has two terms THEN each must hit the customer name, scoped to the tenant', () => {
    const where = buildCreditNoteListWhere('t1', 's1', {
      search: 'max muster',
    });
    const invoice = (where.OR as Prisma.CreditNoteWhereInput[]).find(
      (c) => c.original_invoice,
    )?.original_invoice as Prisma.InvoiceWhereInput;
    expect(invoice.tenant_id).toBe('t1');
    const customer = (invoice.OR as Prisma.InvoiceWhereInput[])[1]
      .customer as Prisma.CustomerWhereInput;
    expect(customer.tenant_id).toBe('t1');
    expect(customer.AND).toHaveLength(2);
  });

  it('WHEN filters are set THEN the where keeps tenant and site and the hash binds search and invoice', () => {
    expect(
      buildCreditNoteListWhere('t1', 's1', {
        search: ' gut ',
        originalInvoiceId: 'inv-1',
      }),
    ).toEqual({
      tenant_id: 't1',
      site_id: 's1',
      original_invoice_id: 'inv-1',
      OR: [
        { credit_number: { contains: 'gut', mode: 'insensitive' } },
        { reason: { contains: 'gut', mode: 'insensitive' } },
        {
          original_invoice: {
            tenant_id: 't1',
            OR: [
              { invoice_number: { contains: 'gut', mode: 'insensitive' } },
              {
                customer: {
                  tenant_id: 't1',
                  AND: [
                    {
                      OR: [
                        {
                          first_name: { contains: 'gut', mode: 'insensitive' },
                        },
                        { last_name: { contains: 'gut', mode: 'insensitive' } },
                        {
                          company_name: {
                            contains: 'gut',
                            mode: 'insensitive',
                          },
                        },
                        { search_key: { contains: 'gut' } },
                      ],
                    },
                  ],
                },
              },
            ],
          },
        },
      ],
    });
    expect(buildCreditNoteListWhere('t1', 's1', {})).toEqual({
      tenant_id: 't1',
      site_id: 's1',
    });
    expect(
      creditNoteListFilterContext({ search: ' gut ', originalInvoiceId: 'x' }),
    ).toEqual({ search: 'gut', originalInvoiceId: 'x', status: '' });
  });

  it('WHEN a status is set THEN the where and the cursor hash are bound to it, tenant and site stay', () => {
    expect(buildCreditNoteListWhere('t1', 's1', { status: 'DRAFT' })).toEqual({
      tenant_id: 't1',
      site_id: 's1',
      status: 'DRAFT',
    });
    expect(creditNoteListFilterContext({ status: 'VOID' })).toEqual({
      search: '',
      originalInvoiceId: '',
      status: 'VOID',
    });
  });
});
