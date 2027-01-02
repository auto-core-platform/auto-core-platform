import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ART15_CUSTOMER_LINKS } from './art15-customer-links.js';
import { CustomFieldsGdprService } from './custom-fields-gdpr.service.js';

/** `Model.field` of every customer link: a relation, a customer column, or an id whose target a type names. */
function customerLinksIn(schema: string): string[] {
  const links = new Set<string>();
  for (const [, model, body] of schema.matchAll(
    /^model (\w+) \{$(.*?)^\}$/gms,
  )) {
    for (const line of body.split('\n')) {
      const [field, type] = line.trim().split(/\s+/);
      if (
        /^String\??$/.test(type ?? '') &&
        /customer_(id|name)$|^(source_)?(entity|resource)_id$/.test(field)
      ) {
        links.add(`${model}.${field}`);
      }
      if (/^Customer\??$/.test(type ?? '')) {
        const fields = /fields: \[([^\]]+)\]/.exec(line)?.[1].split(',') ?? [];
        for (const name of fields.map((f) => f.trim())) {
          if (name !== 'tenant_id') links.add(`${model}.${name}`);
        }
      }
    }
  }
  return [...links].sort();
}

type Call = { model: string; args: { where?: unknown; select?: unknown } };

/** Columns that are read out, not filtered by: the rows are found through another column. */
const SELECTED_ONLY = new Set([
  'CustomerMerge.source_customer_id',
  'WorkshopBookingRequest.customer_name',
]);

/** True when `key` is a property at any depth; `bill_to_customer_id` does not count for `customer_id`. */
function hasKey(value: unknown, key: string): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return (
    Object.keys(value).includes(key) ||
    Object.values(value).some((child) => hasKey(child, key))
  );
}

async function runExport(rows: Record<string, unknown[]> = {}) {
  const calls: Call[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: (args: Call['args']) => {
          calls.push({ model, args });
          return Promise.resolve(rows[model] ?? []);
        },
        findFirst: (args: Call['args']) => {
          calls.push({ model, args });
          return Promise.resolve({
            id: 'cust-1',
            email: 'max@example.com',
            further_phones: [],
            default_bill_to_customer_id: 'cust-2',
          });
        },
      }),
    },
  );
  const service = new CustomFieldsGdprService(
    prisma as never,
    {
      getTenantId: () => Promise.resolve('tenant-1'),
      getAuthenticatedUser: () => ({ role: 'ADMIN', userId: 'u1' }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { pkg: await service.exportCustomerArt15Package('cust-1'), calls };
}

describe('Art. 15 export covers every customer link (AUT-4414)', () => {
  const schema = readFileSync(
    join(process.cwd(), 'prisma', 'schema.prisma'),
    'utf8',
  );

  it('lists every customer link of the schema, and nothing else', () => {
    expect(customerLinksIn(schema)).toEqual(
      Object.keys(ART15_CUSTOMER_LINKS).sort(),
    );
  });

  it('finds a new link by relation or by column name', () => {
    const added = [
      'model Gift {',
      '  giver_id String',
      '  giver    Customer @relation(fields: [tenant_id, giver_id], references: [tenant_id, id])',
      '  payer_customer_id String?',
      '  source_entity_id String?',
      '}',
    ].join('\n');

    expect(customerLinksIn(added)).toEqual([
      'Gift.giver_id',
      'Gift.payer_customer_id',
      'Gift.source_entity_id',
    ]);
  });

  it('gives a reason for every link it leaves out', () => {
    for (const link of Object.values(ART15_CUSTOMER_LINKS)) {
      if ('leftOut' in link) expect(link.leftOut.length).toBeGreaterThan(20);
    }
  });

  it('queries every exported link in the tenant and returns its section', async () => {
    const { pkg, calls } = await runExport();

    for (const [name, link] of Object.entries(ART15_CUSTOMER_LINKS)) {
      if (!('section' in link)) continue;
      const [model, field] = name.split('.');
      expect(pkg).toHaveProperty(link.section);
      // The customer row is read whole, so its own link is checked in the package.
      if (model === 'Customer') {
        expect(pkg.customer).toHaveProperty(field, 'cust-2');
        continue;
      }
      const delegate = model.charAt(0).toLowerCase() + model.slice(1);
      const queries = calls.filter((c) => c.model === delegate);
      const part = SELECTED_ONLY.has(name) ? 'select' : 'where';
      const queried = queries.some((c) => hasKey(c.args[part], field));
      expect({ name, queried }).toEqual({ name, queried: true });
    }
    for (const call of calls) {
      expect({ model: call.model, args: JSON.stringify(call.args) }).toEqual({
        model: call.model,
        args: expect.stringContaining('"tenant_id":"tenant-1"'),
      });
    }
  });

  it('names the role in an owner change of a tyre set, not the other customer (AUT-4161)', async () => {
    const set = { number: 'TS-1', label: 'Winter' };
    const { pkg } = await runExport({
      tyreSetEvent: [
        { from_customer_id: 'cust-1', tyre_set: set },
        { from_customer_id: 'cust-9', tyre_set: set },
      ],
    });

    expect(pkg.tyre_set_owner_changes).toEqual([
      { customer_role: 'PREVIOUS_OWNER', tyre_set: set },
      { customer_role: 'NEW_OWNER', tyre_set: set },
    ]);
  });

  it('names who picked up a delivery and what came back to the customer only, not to the invoice recipient (AUT-4530, AUT-4534)', async () => {
    const delivery = { delivery_number: 'LS-2026-000001' };
    const back = {
      return_date: new Date('2026-12-28T00:00:00.000Z'),
      quantity: 1,
      reason: 'Falsches Teil',
    };
    const lines = [{ returns: [] }, { returns: [back] }];
    const { pkg } = await runExport({
      salesDelivery: [
        { ...delivery, customer_id: 'cust-1', picked_up_by: 'Eva', lines },
        { ...delivery, customer_id: 'cust-9', picked_up_by: 'Eva', lines },
      ],
    });

    expect(pkg.sales_deliveries).toEqual([
      {
        ...delivery,
        customer_role: 'CUSTOMER',
        picked_up_by: 'Eva',
        returns: [back],
      },
      { ...delivery, customer_role: 'INVOICE_RECIPIENT' },
    ]);
  });

  it('gives a disposal confirmation to who agreed, not to the current owner (AUT-4168)', async () => {
    const { pkg, calls } = await runExport({
      tyreSet: [{ id: 'set-1' }],
      tyreSetDisposal: [{ state: 'CANCELLED', confirmation_outbox_id: 'm-1' }],
    });

    expect(pkg.tyre_set_disposals).toEqual([{ state: 'CANCELLED' }]);
    const mails = calls.find((c) => c.model === 'notificationOutbox');
    const where = JSON.stringify(mails?.args.where);
    expect(where).toContain('{"id":{"in":["m-1"]}}');
    expect(where).toContain(
      '"source_entity_id":{"in":["set-1"]},"event_type":{"not":"TYRE_DISPOSAL_CONFIRMATION"}',
    );
  });

  it('hides the bank details of a collective transfer, not of a single one', async () => {
    const bank = { remitter_name: 'Max', collective_count: null };
    const { pkg } = await runExport({
      payment: [
        { id: 'single', bank_transaction: bank },
        { id: 'many', bank_transaction: { ...bank, collective_count: 3 } },
      ],
    });

    expect(pkg.payments).toEqual([
      { id: 'single', bank_transaction: bank },
      { id: 'many', bank_transaction: null },
    ]);
  });
});
