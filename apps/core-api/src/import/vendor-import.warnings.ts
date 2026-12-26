import { IMPORT_ERROR_CODES } from './import.constants.js';
import type { ImportRowIssue } from './import.types.js';

type TwinSource = {
  name: string;
  vat_id?: string | null;
  iban?: string | null;
};

type Twin = { id: string; name: string };

/** Suppliers of the tenant and of the file, by name, VAT ID and IBAN. */
export type VendorTwinIndex = Map<string, Twin[]>;

const LEGAL_FORM =
  /\s+(gmbh( co)?( kg)?|ges ?m ?b ?h|mbh|kg|og|ohg|ag|e ?u|gbr|ug|se)$/;

/** "Teile Müller GmbH" and "teile-müller" are the same name. */
function similarNameKey(name: string): string {
  const plain = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return plain.replace(LEGAL_FORM, '') || plain;
}

function twinKeys(vendor: TwinSource) {
  return [
    {
      code: IMPORT_ERROR_CODES.VENDOR_SAME_NAME,
      field: 'name',
      value: similarNameKey(vendor.name),
    },
    {
      code: IMPORT_ERROR_CODES.VENDOR_SAME_VAT_ID,
      field: 'vat_id',
      value: vendor.vat_id,
    },
    {
      code: IMPORT_ERROR_CODES.VENDOR_SAME_IBAN,
      field: 'iban',
      value: vendor.iban,
    },
  ].filter((key) => Boolean(key.value));
}

export function indexVendorTwin(
  index: VendorTwinIndex,
  id: string,
  vendor: TwinSource,
): void {
  for (const { field, value } of twinKeys(vendor)) {
    const key = `${field}:${value}`;
    const twins = index.get(key) ?? [];
    twins.push({ id, name: vendor.name });
    index.set(key, twins);
  }
}

/** One warning per value the row shares with another supplier than the one it targets. */
export function vendorTwinWarnings(
  index: VendorTwinIndex,
  vendor: TwinSource,
  ownId: string | null,
): ImportRowIssue[] {
  return twinKeys(vendor).flatMap(({ code, field, value }) => {
    const twin = index
      .get(`${field}:${value}`)
      ?.find((entry) => entry.id !== ownId);
    return twin
      ? [
          {
            code,
            field,
            message: `Same ${field} as supplier "${twin.name}"`,
            params: { name: twin.name },
          },
        ]
      : [];
  });
}
