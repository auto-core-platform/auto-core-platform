import { type Customer, CustomerBlockLevel, type Prisma } from '@prisma/client';
import {
  readMarketingContactFlags,
  withMarketingContactFlags,
} from '../customer-marketing-flags.js';
import { toPhoneColumns } from '../customer-phones.js';
import { mergeCustomerPhones } from './customer-merge.phones.js';

/** Master data the user picks side by side; each group moves as one (AUT-2821). */
export const CUSTOMER_MERGE_FIELD_GROUPS = {
  name: [
    'type',
    'company_name',
    'salutation',
    'title',
    'title_suffix',
    'first_name',
    'last_name',
    'letter_salutation',
  ],
  email: ['email', 'contact_email_ok'],
  phone: ['phone', 'phone_digits'],
  address: ['address_street', 'address_zip', 'address_city', 'address_country'],
  vatId: ['vat_id'],
  paymentTerms: [
    'payment_terms_days',
    'payment_terms_text',
    'payment_mode',
    'credit_limit',
    'parts_discount_percent',
  ],
  language: ['preferred_language'],
} as const satisfies Record<string, readonly (keyof Customer)[]>;

export type CustomerMergeFieldGroup = keyof typeof CUSTOMER_MERGE_FIELD_GROUPS;
export type CustomerMergeSide = 'source' | 'target';
export type CustomerMergeFieldSources = Partial<
  Record<CustomerMergeFieldGroup, CustomerMergeSide>
>;

export const CUSTOMER_MERGE_GROUP_NAMES = Object.keys(
  CUSTOMER_MERGE_FIELD_GROUPS,
) as CustomerMergeFieldGroup[];

/** Country default, payment mode and the email confirmation do not make a group filled on their own. */
const NOT_CONTENT = new Set<string>([
  'address_country',
  'contact_email_ok',
  'payment_mode',
]);

function hasContent(
  customer: Customer,
  group: CustomerMergeFieldGroup,
): boolean {
  return CUSTOMER_MERGE_FIELD_GROUPS[group].some(
    (field) =>
      !NOT_CONTENT.has(field) &&
      customer[field] !== null &&
      customer[field] !== '',
  );
}

/**
 * The requested side, else the target unless only the source has a value. Who may not change payment
 * terms keeps the target's by default (AUT-2827).
 */
export function resolveFieldSources(
  source: Customer,
  target: Customer,
  requested: CustomerMergeFieldSources = {},
  { canChangePaymentTerms = true } = {},
): Record<CustomerMergeFieldGroup, CustomerMergeSide> {
  return Object.fromEntries(
    CUSTOMER_MERGE_GROUP_NAMES.map((group) => [
      group,
      requested[group] ??
        (!hasContent(target, group) &&
        hasContent(source, group) &&
        (group !== 'paymentTerms' || canChangePaymentTerms)
          ? 'source'
          : 'target'),
    ]),
  ) as Record<CustomerMergeFieldGroup, CustomerMergeSide>;
}

const BLOCK_RANK: Record<CustomerBlockLevel, number> = {
  [CustomerBlockLevel.NONE]: 0,
  [CustomerBlockLevel.INVOICING]: 1,
  [CustomerBlockLevel.ALL]: 2,
};

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Target values win; the source fills gaps. An objection or mail stop on either record stays. */
function mergeCustomFields(
  source: Customer,
  target: Customer,
): Prisma.InputJsonValue {
  const filled = Object.entries(asObject(target.custom_fields)).filter(
    ([, value]) => value !== null && value !== '',
  );
  const sourceFlags = readMarketingContactFlags(source.custom_fields);
  const targetFlags = readMarketingContactFlags(target.custom_fields);
  return withMarketingContactFlags(
    {
      ...asObject(source.custom_fields),
      ...Object.fromEntries(filled),
    },
    {
      privacyObjection:
        sourceFlags.privacyObjection || targetFlags.privacyObjection,
      mailStop: sourceFlags.mailStop || targetFlags.mailStop,
    },
  ) as Prisma.InputJsonValue;
}

function defaultBillTo(source: Customer, target: Customer): string | null {
  const ids = [
    target.default_bill_to_customer_id,
    source.default_bill_to_customer_id,
  ];
  return ids.find((id) => id && id !== source.id && id !== target.id) ?? null;
}

/** The target record after the merge; restrictions of either record survive. */
export function buildMergedCustomerData(
  source: Customer,
  target: Customer,
  sources: Record<CustomerMergeFieldGroup, CustomerMergeSide>,
): Prisma.CustomerUncheckedUpdateInput {
  const picked = Object.fromEntries(
    CUSTOMER_MERGE_GROUP_NAMES.flatMap((group) => {
      const from = sources[group] === 'source' ? source : target;
      return CUSTOMER_MERGE_FIELD_GROUPS[group].map((field) => [
        field,
        from[field],
      ]);
    }),
  ) as Prisma.CustomerUncheckedUpdateInput;
  const stricter =
    BLOCK_RANK[source.block_level] > BLOCK_RANK[target.block_level]
      ? source
      : target;
  const restricted = target.legacy_restricted_at ? target : source;
  return {
    ...picked,
    // AUT-4905: the picked side gives the preferred number, no number of either record is lost.
    ...toPhoneColumns(mergeCustomerPhones(source, target, sources.phone)),
    block_level: stricter.block_level,
    block_reason: stricter.block_reason,
    legacy_restricted_at: restricted.legacy_restricted_at,
    legacy_restricted_reason: restricted.legacy_restricted_reason,
    labor_price_group_id:
      target.labor_price_group_id ?? source.labor_price_group_id,
    parts_price_group_id:
      target.parts_price_group_id ?? source.parts_price_group_id,
    is_warranty_payer: target.is_warranty_payer || source.is_warranty_payer,
    default_bill_to_customer_id: defaultBillTo(source, target),
    requires_order_number:
      target.requires_order_number || source.requires_order_number,
    requires_approval: target.requires_approval || source.requires_approval,
    // AUT-644: losing the § 24 flag would tax the old part automatically again.
    vat_flat_rate_farmer:
      target.vat_flat_rate_farmer || source.vat_flat_rate_farmer,
    custom_fields: mergeCustomFields(source, target),
  };
}
