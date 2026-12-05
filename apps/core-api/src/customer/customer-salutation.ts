import { isSingleLineText } from '../notifications/email/header-text.js';
import type { CustomerSalutation, CustomerType } from '@prisma/client';

export type SalutationLanguage = 'de' | 'en';

/** The customer fields the address block and the greeting read. */
export interface SalutationCustomer {
  type: CustomerType;
  company_name?: string | null;
  first_name: string;
  last_name: string;
  salutation?: CustomerSalutation | null;
  title?: string | null;
  title_suffix?: string | null;
  letter_salutation?: string | null;
}

const ADDRESS_FORM: Record<
  SalutationLanguage,
  Partial<Record<CustomerSalutation, string>>
> = {
  de: { MR: 'Herrn', MS: 'Frau' },
  en: { MR: 'Mr', MS: 'Ms' },
};

const GREETING_FORM: Record<
  SalutationLanguage,
  Partial<Record<CustomerSalutation, string>>
> = {
  de: { MR: 'Sehr geehrter Herr', MS: 'Sehr geehrte Frau' },
  en: { MR: 'Dear Mr', MS: 'Dear Ms' },
};

const GENERIC_GREETING: Record<SalutationLanguage, string> = {
  de: 'Sehr geehrte Damen und Herren',
  en: 'Dear Sir or Madam',
};

const clean = (value: string | null | undefined): string => value?.trim() ?? '';

const isPerson = (customer: SalutationCustomer): boolean =>
  customer.type !== 'COMPANY' && customer.salutation !== 'COMPANY';

/**
 * The recipient line of the address block: salutation, title, name and suffix. A company keeps its company
 * name; a person with none of the extra fields keeps the plain "first last".
 */
export function buildRecipientName(
  customer: SalutationCustomer,
  language: SalutationLanguage,
): string {
  if (customer.type === 'COMPANY') {
    return (
      customer.company_name ?? `${customer.first_name} ${customer.last_name}`
    );
  }
  const plain = `${customer.first_name} ${customer.last_name}`;
  const prefix = [
    customer.salutation ? ADDRESS_FORM[language][customer.salutation] : '',
    clean(customer.title),
  ]
    .filter(Boolean)
    .join(' ');
  const suffix = clean(customer.title_suffix);
  const base = prefix ? `${prefix} ${plain}` : plain;
  return suffix ? `${base}, ${suffix}` : base;
}

/**
 * The letter greeting without the trailing comma. A stored `letter_salutation` wins. Otherwise it is built
 * from the salutation and last name; companies and customers without a Herr/Frau salutation get the neutral form.
 */
export function buildLetterGreeting(
  customer: SalutationCustomer,
  language: SalutationLanguage,
): string {
  if (!isPerson(customer)) {
    return GENERIC_GREETING[language];
  }
  const override = clean(customer.letter_salutation);
  if (override) {
    return override;
  }
  const form = customer.salutation
    ? GREETING_FORM[language][customer.salutation]
    : undefined;
  const lastName = clean(customer.last_name);
  if (!isPerson(customer) || !form || !lastName) {
    return GENERIC_GREETING[language];
  }
  const title = clean(customer.title);
  if (language === 'en' && title) {
    return `Dear ${title} ${lastName}`;
  }
  return [form, title, lastName].filter(Boolean).join(' ');
}

/** The salutation fields a finalised invoice freezes. Unset fields are left out, so older snapshots keep their shape. */
export function pickSalutationSnapshot(
  customer: Pick<SalutationCustomer, 'salutation' | 'title' | 'title_suffix'>,
): {
  salutation?: CustomerSalutation;
  title?: string;
  title_suffix?: string;
} {
  return {
    ...(customer.salutation ? { salutation: customer.salutation } : {}),
    ...(customer.title ? { title: customer.title } : {}),
    ...(customer.title_suffix ? { title_suffix: customer.title_suffix } : {}),
  };
}

/**
 * The greeting for a customer email, or undefined when the customer record lacks the name fields (the template
 * then falls back to its neutral greeting).
 */
export function buildEmailGreeting(
  customer: Partial<SalutationCustomer>,
  language: SalutationLanguage,
): string | undefined {
  if (!customer.type || customer.last_name === undefined) {
    return undefined;
  }
  const greeting = buildLetterGreeting(
    {
      ...customer,
      type: customer.type,
      first_name: customer.first_name ?? '',
      last_name: customer.last_name,
    },
    language,
  );
  // A stored value with a line break or control character would make the email renderer refuse the whole message.
  return isSingleLineText(greeting) ? greeting : undefined;
}
