import type {
  TypstField,
  TypstTableRow,
} from '../pdf-typst/typst-document.types.js';
import type { InvoicePdfCopy } from './invoice-pdf-copy.js';
import type { InvoiceSnapshot } from './invoice-snapshot.js';
import type { InvoiceWarrantyClaim } from './invoice-warranty-claims.js';

const CLAIM_LABEL_KEYS = {
  GARANTIE: 'invoice.warrantyClaimLabel',
  KULANZ: 'invoice.goodwillClaimLabel',
  GEWAEHRLEISTUNG: 'invoice.statutoryClaimLabel',
} as const;

/** AUT-4228: with one claim, the manufacturer's reference stands with the document data. */
export function warrantyClaimRows(
  snapshot: InvoiceSnapshot,
  copy: InvoicePdfCopy,
): TypstField[] {
  const [claim, ...others] = snapshot.warranty_claims ?? [];
  if (!claim?.external_reference || others.length > 0) return [];
  return [
    {
      label: copy.t(CLAIM_LABEL_KEYS[claim.type]),
      value: claim.external_reference,
    },
  ];
}

function headingRow(text: string): TypstTableRow {
  return { cells: [text, '', '', ''], style: 'strong' };
}

function claimHeading(
  claim: InvoiceWarrantyClaim,
  copy: InvoicePdfCopy,
): TypstTableRow {
  const reference =
    claim.external_reference ?? copy.t('invoice.claimWithoutReference');
  return headingRow(`${copy.t(CLAIM_LABEL_KEYS[claim.type])} ${reference}`);
}

/** With several claims the lines are printed claim by claim; lines of no claim come last. */
export function rowsByWarrantyClaim(
  snapshot: InvoiceSnapshot,
  copy: InvoicePdfCopy,
  row: (item: InvoiceSnapshot['items'][number]) => TypstTableRow,
): TypstTableRow[] {
  const claims = snapshot.warranty_claims ?? [];
  if (claims.length < 2) return snapshot.items.map(row);
  const grouped = claims.flatMap((claim) => {
    const lines = snapshot.items.filter(
      (item) => item.warranty_claim_id === claim.id,
    );
    return lines.length ? [claimHeading(claim, copy), ...lines.map(row)] : [];
  });
  const others = snapshot.items.filter(
    (item) => !claims.some((claim) => claim.id === item.warranty_claim_id),
  );
  return others.length
    ? [
        ...grouped,
        headingRow(copy.t('invoice.linesWithoutClaim')),
        ...others.map(row),
      ]
    : grouped;
}
