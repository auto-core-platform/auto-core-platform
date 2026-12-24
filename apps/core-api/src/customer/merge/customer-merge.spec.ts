import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Customer } from '@prisma/client';
import {
  buildMergedCustomerData,
  resolveFieldSources,
} from './customer-merge.fields.js';
import { CUSTOMER_MERGE_REFERENCE_MODELS } from './customer-merge.moves.js';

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
    address_street: null,
    address_zip: null,
    address_city: null,
    address_country: 'AT',
    vat_id: null,
    payment_terms_days: null,
    payment_terms_text: null,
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
