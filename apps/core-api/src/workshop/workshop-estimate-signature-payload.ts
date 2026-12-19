import type { SignatureRequest } from '@prisma/client';
import type { SignatureDocumentPayload } from '../signature/signature-subject-handler.js';
import type { WorkshopEstimateSnapshot } from './workshop-estimate-snapshot.js';

/** `yyyy-MM-dd` of an instant in Vienna: autosign shows it only, it is a pure date (ADR-0045). */
function viennaDate(iso: string): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Vienna',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(iso));
}

function customerName(customer: WorkshopEstimateSnapshot['customer']): {
  party: string;
  signee: string | null;
} {
  const person = `${customer.first_name} ${customer.last_name}`.trim();
  const company = customer.company_name?.trim();
  return company
    ? { party: company, signee: person === '' ? null : person }
    : { party: person, signee: null };
}

/**
 * The folder ACP sends for one estimate version (ADR-0049 §3.1): reference `KV-…-vN`, exactly one party `customer`,
 * exactly one document (the archived PDF), and attributes without personal data.
 */
export function buildEstimateSignatureFolder(input: {
  request: SignatureRequest;
  snapshot: unknown;
  estimateNumber: string;
  pdf: Buffer;
}): SignatureDocumentPayload {
  const snapshot = input.snapshot as WorkshopEstimateSnapshot;
  const { seller, document } = snapshot;
  const referenceId = `${input.estimateNumber}-v${document.version}`;
  const { party, signee } = customerName(snapshot.customer);
  const email = input.request.recipient_email ?? undefined;
  const address = [
    seller.address_street,
    `${seller.address_zip} ${seller.address_city}`.trim(),
  ]
    .filter((part) => part && part.trim() !== '')
    .join(', ');
  return {
    referenceId,
    name: `${document.title} ${input.estimateNumber} (Version ${document.version})`,
    date: viennaDate(document.issued_at),
    initiator: { name: seller.name, ...(address ? { address } : {}) },
    signatoryParties: [
      {
        id: 'customer',
        name: party,
        ...(email ? { email } : {}),
        ...(signee
          ? { signee: { name: signee, ...(email ? { email } : {}) } }
          : {}),
      },
    ],
    documents: [
      {
        id: 'estimate',
        name: `${referenceId}.pdf`,
        file: input.pdf,
        documentType: {
          value: 'ACP_ESTIMATE',
          displayValue: 'Kostenvoranschlag',
        },
      },
    ],
    ...(seller.address_city ? { signingLocation: seller.address_city } : {}),
    attributes: [
      { key: 'acpRequestId', value: input.request.id },
      { key: 'acpKind', value: input.request.kind },
      { key: 'acpTenant', value: input.request.tenant_id },
      { key: 'estimateNumber', value: input.estimateNumber },
      { key: 'workshopOrderNumber', value: snapshot.order.order_number },
    ],
  };
}
