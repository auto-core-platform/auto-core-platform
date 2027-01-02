import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Customer } from '@prisma/client';
import {
  buildMergedCustomerData,
  resolveFieldSources,
} from './customer-merge.fields.js';
import {
  CUSTOMER_MERGE_REFERENCE_MODELS,
  moveCustomerRecords,
} from './customer-merge.moves.js';

/** Every model with a relation to `Customer`, whatever its delete rule. */
function modelsReferencingCustomer(schema: string): string[] {
  const models = new Set<string>();
  let current = '';
  for (const line of schema.split('\n')) {
    const model = /^model (\w+) \{/.exec(line);
    if (model) current = model[1];
    const relation = /^\s+\w+\s+Customer\??\s+@relation\(/.test(line);
    if (relation && current !== 'Customer') models.add(current);
  }
  return [...models].sort();
}

function customer(overrides: Partial<Customer>): Customer {
  return {
    id: 'c',
    type: 'PRIVATE',
    company_name: null,
    salutation: null,
    title: null,
    title_suffix: null,
    first_name: 'Max',
    last_name: 'Mustermann',
    letter_salutation: null,
    email: null,
    contact_email_ok: false,
    phone: null,
    phone_digits: null,
    phone_kind: null,
    phone_note: null,
    further_phones: [],
    further_phone_digits: null,
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: 'AT',
    vat_id: null,
    payment_terms_days: null,
    payment_terms_text: null,
    payment_mode: null,
    credit_limit: null,
    parts_discount_percent: null,
    preferred_language: null,
    block_level: 'NONE',
    block_reason: null,
    legacy_restricted_at: null,
    legacy_restricted_reason: null,
    labor_price_group_id: null,
    default_bill_to_customer_id: null,
    custom_fields: {},
    ...overrides,
  } as Customer;
}

describe('customer merge (AUT-2821)', () => {
  it('handles every model that references a customer', () => {
    const schema = readFileSync(
      join(process.cwd(), 'prisma', 'schema.prisma'),
      'utf8',
    );
    expect(modelsReferencingCustomer(schema)).toEqual(
      [...CUSTOMER_MERGE_REFERENCE_MODELS].sort(),
    );
  });

  // These two columns have no relation, so the schema guard above cannot see them.
  it('moves both sides of a tyre set owner change (AUT-4161)', async () => {
    const eventUpdates: unknown[] = [];
    const tx = new Proxy(
      {},
      {
        get: (_target, model: string) => ({
          findFirst: () => Promise.resolve(null),
          findMany: () => Promise.resolve([]),
          deleteMany: () => Promise.resolve({ count: 0 }),
          updateMany: (args: unknown) => {
            if (model === 'tyreSetEvent') eventUpdates.push(args);
            return Promise.resolve({ count: 0 });
          },
        }),
      },
    );

    await moveCustomerRecords(
      tx as never,
      {
        tenantId: 'tenant-1',
        sourceId: 'source',
        targetId: 'target',
        fieldSources: {},
        now: new Date(),
      } as never,
    );

    expect(eventUpdates).toEqual([
      {
        where: { tenant_id: 'tenant-1', from_customer_id: 'source' },
        data: { from_customer_id: 'target' },
      },
      {
        where: { tenant_id: 'tenant-1', to_customer_id: 'source' },
        data: { to_customer_id: 'target' },
      },
    ]);
  });

  it('moves customer and invoice recipient of every delivery (AUT-4530)', async () => {
    const updates: unknown[] = [];
    const tx = new Proxy(
      {},
      {
        get: (_target, model: string) => ({
          findFirst: () => Promise.resolve(null),
          findMany: () => Promise.resolve([]),
          deleteMany: () => Promise.resolve({ count: 0 }),
          updateMany: (args: unknown) => {
            if (model === 'salesDelivery') updates.push(args);
            return Promise.resolve({ count: 0 });
          },
        }),
      },
    );

    await moveCustomerRecords(
      tx as never,
      {
        tenantId: 'tenant-1',
        sourceId: 'source',
        targetId: 'target',
        fieldSources: {},
        now: new Date(),
      } as never,
    );

    expect(updates).toEqual([
      {
        where: { tenant_id: 'tenant-1', customer_id: 'source' },
        data: { customer_id: 'target' },
      },
      {
        where: { tenant_id: 'tenant-1', recipient_customer_id: 'source' },
        data: { recipient_customer_id: 'target' },
      },
    ]);
  });

  it('moves the consenting customer of a disposal along (AUT-4168)', async () => {
    const disposalUpdates: unknown[] = [];
    const tx = new Proxy(
      {},
      {
        get: (_target, model: string) => ({
          findFirst: () => Promise.resolve(null),
          findMany: () => Promise.resolve([]),
          deleteMany: () => Promise.resolve({ count: 0 }),
          updateMany: (args: unknown) => {
            if (model === 'tyreSetDisposal') disposalUpdates.push(args);
            return Promise.resolve({ count: 0 });
          },
        }),
      },
    );

    await moveCustomerRecords(
      tx as never,
      {
        tenantId: 'tenant-1',
        sourceId: 'source',
        targetId: 'target',
        fieldSources: {},
        now: new Date(),
      } as never,
    );

    expect(disposalUpdates).toEqual([
      {
        where: { tenant_id: 'tenant-1', consent_customer_id: 'source' },
        data: { consent_customer_id: 'target' },
      },
    ]);
  });

  it('moves a reservation deposit to the target, so their sale credits it (AUT-4444)', async () => {
    const depositUpdates: unknown[] = [];
    const tx = new Proxy(
      {},
      {
        get: (_target, model: string) => ({
          findFirst: () => Promise.resolve(null),
          findMany: () => Promise.resolve([]),
          deleteMany: () => Promise.resolve({ count: 0 }),
          updateMany: (args: unknown) => {
            if (model === 'vehicleDeposit') depositUpdates.push(args);
            return Promise.resolve({ count: 0 });
          },
        }),
      },
    );

    await moveCustomerRecords(
      tx as never,
      {
        tenantId: 'tenant-1',
        sourceId: 'source',
        targetId: 'target',
        fieldSources: {},
        now: new Date(),
      } as never,
    );

    expect(depositUpdates).toEqual([
      {
        where: { tenant_id: 'tenant-1', customer_id: 'source' },
        data: { customer_id: 'target' },
      },
    ]);
  });

  it('leaves the collective invoice setting of the target alone (AUT-4526)', () => {
    const source = customer({ id: 's', counter_collective_billing: true });
    const target = customer({ id: 't', counter_collective_billing: false });

    expect(
      buildMergedCustomerData(
        source,
        target,
        resolveFieldSources(source, target),
      ),
    ).not.toHaveProperty('counter_collective_billing');
  });

  it('keeps the § 24 flag of either record (AUT-644)', () => {
    const flagged = customer({ id: 's', vat_flat_rate_farmer: true });
    const plain = customer({ id: 't', vat_flat_rate_farmer: false });

    for (const [source, target] of [
      [flagged, plain],
      [plain, flagged],
    ]) {
      expect(
        buildMergedCustomerData(
          source,
          target,
          resolveFieldSources(source, target),
        ).vat_flat_rate_farmer,
      ).toBe(true);
    }
  });

  it('keeps the target unless only the source has a value', () => {
    const sources = resolveFieldSources(
      customer({ id: 's', phone: '+43 1', email: 's@example.com' }),
      customer({ id: 't', email: 't@example.com' }),
    );
    expect(sources).toMatchObject({
      phone: 'source',
      email: 'target',
      address: 'target',
    });
  });

  it('keeps the target payment terms by default without the permission', () => {
    const source = customer({
      id: 's',
      payment_terms_days: 30,
      phone: '+43 1',
    });
    const target = customer({ id: 't' });
    const sources = (canChangePaymentTerms: boolean) =>
      resolveFieldSources(source, target, {}, { canChangePaymentTerms });
    expect(sources(false)).toMatchObject({
      paymentTerms: 'target',
      phone: 'source',
    });
    expect(sources(true)).toMatchObject({ paymentTerms: 'source' });
  });

  it('takes a requested side and keeps every restriction and objection', () => {
    const source = customer({
      id: 's',
      email: 's@example.com',
      block_level: 'ALL',
      block_reason: 'unpaid',
      default_bill_to_customer_id: 't',
      custom_fields: { privacy_objection: true, color: 'red', size: 'L' },
    });
    const target = customer({
      id: 't',
      email: 't@example.com',
      custom_fields: { color: 'blue', size: '' },
    });
    const data = buildMergedCustomerData(
      source,
      target,
      resolveFieldSources(source, target, { email: 'source' }),
    );
    expect(data).toMatchObject({
      email: 's@example.com',
      block_level: 'ALL',
      block_reason: 'unpaid',
      default_bill_to_customer_id: null,
      custom_fields: {
        color: 'blue',
        size: 'L',
        privacy_objection: true,
      },
    });
  });
});

describe('customer merge and vehicle files (AUT-3649)', () => {
  it('moves the holder of a file, so it does not look like a previous one', async () => {
    const updates: unknown[] = [];
    const tx = new Proxy(
      {},
      {
        get: (_target, model: string) => ({
          findFirst: () => Promise.resolve(null),
          findMany: () => Promise.resolve([]),
          deleteMany: () => Promise.resolve({ count: 0 }),
          updateMany: (args: unknown) => {
            if (model === 'vehicleDocument') updates.push(args);
            return Promise.resolve({ count: 0 });
          },
        }),
      },
    );

    await moveCustomerRecords(
      tx as never,
      {
        tenantId: 'tenant-1',
        sourceId: 'source',
        targetId: 'target',
        fieldSources: {},
        now: new Date(),
      } as never,
    );

    expect(updates).toEqual([
      {
        where: { tenant_id: 'tenant-1', holder_customer_id: 'source' },
        data: { holder_customer_id: 'target' },
      },
    ]);
  });
});
