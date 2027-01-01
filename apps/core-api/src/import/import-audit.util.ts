import { isDeepStrictEqual } from 'node:util';

export function pickLaborAuditSnapshot(operation: {
  code: string;
  description: string;
  standard_aw: { toString(): string } | number;
  hourly_rate: { toString(): string } | number;
  internal_cost: { toString(): string } | number | null;
  category_id: string | null;
  make_brand_id?: number | null;
  fixed_price_net?: { toString(): string } | number | null;
  fitments?: Array<{
    make: string;
    model: string;
    year_from: number | null;
    year_to: number | null;
    engine_code: string | null;
  }>;
}): Record<string, unknown> {
  return {
    code: operation.code,
    description: operation.description,
    standard_aw: Number(operation.standard_aw),
    hourly_rate: Number(operation.hourly_rate),
    internal_cost:
      operation.internal_cost !== null && operation.internal_cost !== undefined
        ? Number(operation.internal_cost)
        : null,
    category_id: operation.category_id,
    fixed_price_net:
      operation.fixed_price_net == null
        ? null
        : Number(operation.fixed_price_net),
    make_brand_id: operation.make_brand_id ?? null,
    fitments: (operation.fitments ?? []).map((fitment) => ({
      make: fitment.make,
      model: fitment.model,
      year_from: fitment.year_from,
      year_to: fitment.year_to,
      engine_code: fitment.engine_code,
    })),
  };
}

export function pickCustomerAuditSnapshot(customer: {
  type: string;
  company_name: string | null;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  vat_id: string | null;
  address_street: string | null;
  address_zip: string | null;
  address_city: string | null;
  address_country: string | null;
  salutation: string | null;
  title: string | null;
  title_suffix: string | null;
  letter_salutation: string | null;
  block_level: string;
  block_reason: string | null;
  payment_terms_days: number | null;
  payment_terms_text: string | null;
  payment_mode?: string | null;
  credit_limit?: { toString(): string } | null;
}): Record<string, unknown> {
  return {
    type: customer.type,
    company_name: customer.company_name,
    first_name: customer.first_name,
    last_name: customer.last_name,
    email: customer.email,
    phone: customer.phone,
    vat_id: customer.vat_id,
    address_street: customer.address_street,
    address_zip: customer.address_zip,
    address_city: customer.address_city,
    address_country: customer.address_country,
    salutation: customer.salutation,
    title: customer.title,
    title_suffix: customer.title_suffix,
    letter_salutation: customer.letter_salutation,
    block_level: customer.block_level,
    block_reason: customer.block_reason,
    payment_terms_days: customer.payment_terms_days,
    payment_terms_text: customer.payment_terms_text,
    payment_mode: customer.payment_mode,
    credit_limit: customer.credit_limit && customer.credit_limit.toString(),
  };
}

export function buildImportAuditDiff(
  before: unknown,
  after: unknown,
): Record<string, { before: unknown; after: unknown }> | null {
  if (!before || !after) {
    return null;
  }
  const beforeRecord = before as Record<string, unknown>;
  const afterRecord = after as Record<string, unknown>;
  const diff: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of Object.keys(afterRecord)) {
    // By value: an equal list (phone numbers of a customer) is no change.
    if (!isDeepStrictEqual(beforeRecord[key], afterRecord[key])) {
      diff[key] = { before: beforeRecord[key], after: afterRecord[key] };
    }
  }
  return Object.keys(diff).length > 0 ? diff : null;
}
