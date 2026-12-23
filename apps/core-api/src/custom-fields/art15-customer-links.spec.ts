import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ART15_CUSTOMER_LINKS } from './art15-customer-links.js';
import { CustomFieldsGdprService } from './custom-fields-gdpr.service.js';

/** `Model.field` of every customer link: a relation to Customer, or a `…customer_id` / `…customer_name` column. */
function customerLinksIn(schema: string): string[] {
  const links = new Set<string>();
  for (const [, model, body] of schema.matchAll(
    /^model (\w+) \{$(.*?)^\}$/gms,
  )) {
    for (const line of body.split('\n')) {
      const [field, type] = line.trim().split(/\s+/);
      if (/^String\??$/.test(type ?? '') && /customer_(id|name)$/.test(field)) {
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

type Call = { model: string; args: unknown };

async function runExport() {
  const calls: Call[] = [];
  const prisma = new Proxy(
    {},
    {
      get: (_target, model: string) => ({
        findMany: (args: unknown) => {
          calls.push({ model, args });
          return Promise.resolve([]);
        },
        findFirst: (args: unknown) => {
          calls.push({ model, args });
          return Promise.resolve({
            id: 'cust-1',
            email: 'max@example.com',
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
      '}',
    ].join('\n');

    expect(customerLinksIn(added)).toEqual([
      'Gift.giver_id',
      'Gift.payer_customer_id',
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
      expect({
        name,
        queried: JSON.stringify(queries).includes(field),
      }).toEqual({ name, queried: true });
    }
    for (const call of calls) {
      expect({ model: call.model, args: JSON.stringify(call.args) }).toEqual({
        model: call.model,
        args: expect.stringContaining('"tenant_id":"tenant-1"'),
      });
    }
  });
});
