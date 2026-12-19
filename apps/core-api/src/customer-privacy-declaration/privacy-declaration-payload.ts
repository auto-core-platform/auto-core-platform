import type {
  AutosignConnection,
  Customer,
  LegalEntity,
  PrivacyDeclarationTemplateVersion,
  SignatureRequest,
  Site,
} from '@prisma/client';
import { readManifest } from '../settings/privacy-declaration/privacy-declaration-manifest.js';
import type { SignatureDocumentPayload } from '../signature/signature-subject-handler.js';
import {
  buildFormFields,
  customerDisplayName,
  type ExpectedControlValues,
} from './privacy-declaration-form.js';

export const DOCUMENT_TYPE = 'ACP_PRIVACY_DECLARATION';
export const DOCUMENT_TYPE_LABEL = 'Datenschutzerklärung';

/** Everything the outbound document is built from. */
export type DeclarationSources = {
  request: SignatureRequest;
  version: PrivacyDeclarationTemplateVersion;
  customer: Customer;
  entity: LegalEntity;
  connection: AutosignConnection | null;
  site: Site | null;
};

export function controlValues(
  request: SignatureRequest,
): ExpectedControlValues {
  return {
    requestId: request.id,
    templateVersionId: request.privacy_template_version_id ?? '',
    controllerLegalEntityId: request.legal_entity_id,
  };
}

function entityAddress(entity: LegalEntity): string | undefined {
  const place = [entity.address_zip, entity.address_city]
    .filter(Boolean)
    .join(' ');
  const address = [entity.address_street, entity.address_line2, place]
    .filter((part) => part && part.trim() !== '')
    .join(', ');
  return address === '' ? undefined : address;
}

/** One party, `customer`: a private person, or the company with its contact person as signee (ADR-0049 §3.1). */
function signatoryParty(
  customer: Customer,
  recipientEmail: string | null,
): SignatureDocumentPayload['signatoryParties'][number] {
  const email = recipientEmail ?? customer.email ?? undefined;
  const name = customerDisplayName(customer);
  if (customer.type !== 'COMPANY' || !customer.company_name) {
    return { id: 'customer', name, ...(email ? { email } : {}) };
  }
  const contact = [customer.first_name, customer.last_name]
    .filter((part) => part.trim() !== '')
    .join(' ');
  return {
    id: 'customer',
    name,
    signee: {
      ...(contact ? { name: contact } : {}),
      ...(email ? { email } : {}),
    },
  };
}

/**
 * The folder ACP sends: the published template PDF with the hidden control fields and read-only prefill. No consent
 * checkbox is part of `formFields`, so the customer starts with every box empty (ADR-0049 §6.1).
 */
export function buildDeclarationPayload(
  sources: DeclarationSources,
): SignatureDocumentPayload {
  const { request, version, customer, entity, connection, site } = sources;
  return {
    referenceId: `DSE-v${version.version_number}-${request.id.slice(0, 8)}`,
    name: `${DOCUMENT_TYPE_LABEL} ${entity.name}`,
    date: request.created_at.toISOString().slice(0, 10),
    initiator: {
      name: connection?.initiator_name ?? entity.name,
      address: connection?.initiator_address ?? entityAddress(entity),
    },
    signatoryParties: [signatoryParty(customer, request.recipient_email)],
    documents: [
      {
        id: 'privacy-declaration',
        name: DOCUMENT_TYPE_LABEL,
        file: Buffer.from(version.pdf_bytes),
        formFields: buildFormFields(
          readManifest(version.field_manifest),
          controlValues(request),
          customer,
        ),
        documentType: {
          value: DOCUMENT_TYPE,
          displayValue: DOCUMENT_TYPE_LABEL,
        },
      },
    ],
    ...(site?.address_city ? { signingLocation: site.address_city } : {}),
    attributes: [
      { key: 'acpRequestId', value: request.id },
      { key: 'acpKind', value: request.kind },
    ],
  };
}
