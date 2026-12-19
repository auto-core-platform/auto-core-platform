import type { Customer } from '@prisma/client';
import type { SignatureConsentChoice } from '../customer-consent/customer-consent-signature-ledger.service.js';
import type { SignatureFormField } from '../signature/signature-provider.port.js';
import {
  CONTROL_FIELD_NAMES,
  type ManifestEntry,
} from '../settings/privacy-declaration/privacy-declaration-manifest.js';

/** Read-only prefill fields a template may carry (manifest kind `PREFILL`, matched by PDF field name). */
export const PREFILL_FIELD_NAMES = {
  name: 'ACP~Customer~Name',
  address: 'ACP~Customer~Address',
  email: 'ACP~Customer~Email',
} as const;

/** The ids a signed form must carry back (ADR-0049 §6.1). */
export type ExpectedControlValues = {
  requestId: string;
  templateVersionId: string;
  controllerLegalEntityId: string;
};

type CustomerPrefillSource = Pick<
  Customer,
  | 'type'
  | 'company_name'
  | 'first_name'
  | 'last_name'
  | 'email'
  | 'address_street'
  | 'address_zip'
  | 'address_city'
>;

function joinParts(parts: readonly (string | null | undefined)[]): string {
  return parts
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '')
    .join(' ');
}

export function customerDisplayName(customer: CustomerPrefillSource): string {
  const company = customer.company_name?.trim() ?? '';
  if (customer.type === 'COMPANY' && company !== '') return company;
  return joinParts([customer.first_name, customer.last_name]);
}

function customerAddress(customer: CustomerPrefillSource): string {
  const street = customer.address_street?.trim() ?? '';
  const place = joinParts([customer.address_zip, customer.address_city]);
  return [street, place].filter((part) => part !== '').join(', ');
}

/**
 * The `formFields` ACP sends: the hidden control fields and the read-only prefill the template asks for. Consent and
 * notice checkboxes are never part of it, so the customer always starts with every box empty (ADR-0049 §6.1).
 */
export function buildFormFields(
  manifest: readonly ManifestEntry[],
  control: ExpectedControlValues,
  customer: CustomerPrefillSource,
): SignatureFormField[] {
  const prefill: Record<string, string> = {
    [PREFILL_FIELD_NAMES.name]: customerDisplayName(customer),
    [PREFILL_FIELD_NAMES.address]: customerAddress(customer),
    [PREFILL_FIELD_NAMES.email]: customer.email?.trim() ?? '',
  };
  const fields: SignatureFormField[] = [
    { key: CONTROL_FIELD_NAMES[0], value: control.requestId, readonly: true },
    {
      key: CONTROL_FIELD_NAMES[1],
      value: control.templateVersionId,
      readonly: true,
    },
    {
      key: CONTROL_FIELD_NAMES[2],
      value: control.controllerLegalEntityId,
      readonly: true,
    },
  ];
  for (const entry of manifest) {
    const value = entry.kind === 'PREFILL' ? prefill[entry.pdf_field] : '';
    if (value) {
      fields.push({ key: entry.pdf_field, value, readonly: true });
    }
  }
  return fields;
}

export type SignedFormProblem =
  /** A control field is missing or names another request, version or controller. */
  | 'CONTROL_MISMATCH'
  /** A manifest checkbox is missing from the returned field set. */
  | 'FIELD_MISSING'
  /** An explicit notice checkbox is not ticked (O11 variant). */
  | 'NOTICE_NOT_CONFIRMED';

export type SignedFormReading =
  | { ok: true; choices: SignatureConsentChoice[] }
  | { ok: false; problem: SignedFormProblem };

/** A checkbox counts as ticked only for the literal `true`; everything else (`false`, empty, null) is a decline. */
function isTicked(value: string | null | undefined): boolean {
  return value?.trim().toLowerCase() === 'true';
}

/**
 * Checks a returned form against the request and the manifest (ADR-0049 §6.4 step 1) and reads the customer's
 * choices. Extra fields are ignored. Values never leave this function except as the booleans of the choices.
 */
export function readSignedForm(
  manifest: readonly ManifestEntry[],
  expected: ExpectedControlValues,
  formFields: readonly { key: string; value: string | null }[],
): SignedFormReading {
  const values = new Map(formFields.map((field) => [field.key, field.value]));
  const controlOk =
    values.get(CONTROL_FIELD_NAMES[0]) === expected.requestId &&
    values.get(CONTROL_FIELD_NAMES[1]) === expected.templateVersionId &&
    values.get(CONTROL_FIELD_NAMES[2]) === expected.controllerLegalEntityId;
  if (!controlOk) return { ok: false, problem: 'CONTROL_MISMATCH' };
  const checkboxes = manifest.filter(
    (entry) => entry.kind === 'NOTICE' || entry.kind === 'CONSENT',
  );
  if (checkboxes.some((entry) => !values.has(entry.pdf_field))) {
    return { ok: false, problem: 'FIELD_MISSING' };
  }
  const noticeUnconfirmed = manifest.some(
    (entry) =>
      entry.kind === 'NOTICE' && !isTicked(values.get(entry.pdf_field)),
  );
  if (noticeUnconfirmed) return { ok: false, problem: 'NOTICE_NOT_CONFIRMED' };
  const choices = manifest.flatMap((entry): SignatureConsentChoice[] =>
    entry.kind === 'CONSENT' && entry.purpose && entry.channel
      ? [
          {
            purpose: entry.purpose,
            channel: entry.channel,
            textSnapshot: entry.text_snapshot,
            selected: isTicked(values.get(entry.pdf_field)),
          },
        ]
      : [],
  );
  return { ok: true, choices };
}
