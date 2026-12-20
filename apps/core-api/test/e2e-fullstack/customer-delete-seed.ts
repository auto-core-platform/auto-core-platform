import type { PrismaService } from '../../src/prisma/prisma.service.js';
import {
  E2E_FULLSTACK_DELETE_OPEN_FIRST,
  E2E_FULLSTACK_DELETE_OPEN_LAST,
  E2E_FULLSTACK_DELETE_PROOF_FIRST,
  E2E_FULLSTACK_DELETE_PROOF_LAST,
} from './constants.js';

/** AUT-2817: one customer with an open privacy request, one with a signed one. */
export async function seedCustomerDeleteFixtures(
  prisma: PrismaService,
  options: { tenantId: string; siteId: string; legalEntityId: string },
): Promise<{ openCustomerId: string; proofCustomerId: string }> {
  const { tenantId, siteId, legalEntityId } = options;
  const connection = await prisma.autosignConnection.create({
    data: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      base_url: 'https://autosign.example.com',
      api_user_id: 'acp',
      api_key_envelope: 'envelope:test',
      enabled: true,
      avv_confirmed_at: new Date(),
    },
  });
  const template = await prisma.privacyDeclarationTemplate.create({
    data: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      customer_type: 'PRIVATE',
    },
  });
  const version = await prisma.privacyDeclarationTemplateVersion.create({
    data: {
      tenant_id: tenantId,
      template_id: template.id,
      version_number: 1,
      notice_text_version: '2026-12',
      consent_text_version: '2026-12',
      pdf_file_name: 'dse.pdf',
      pdf_size_bytes: 4,
      pdf_sha256: 'a'.repeat(64),
      pdf_bytes: Buffer.from('%PDF'),
    },
  });
  const createCustomer = (first: string, last: string) =>
    prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: first,
        last_name: last,
        type: 'PRIVATE',
        address_street: 'Testgasse 3',
        address_zip: '1030',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
  const createRequest = async (
    customerId: string,
    extra: { status: 'PREPARING' | 'SIGNED'; signed_at?: Date },
  ) => {
    const id = crypto.randomUUID();
    await prisma.signatureRequest.create({
      data: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        connection_id: connection.id,
        kind: 'CUSTOMER_PRIVACY_DECLARATION',
        privacy_template_version_id: version.id,
        customer_id: customerId,
        channel: 'TABLET',
        external_folder_id: id,
        document_sha256: 'a'.repeat(64),
        ...extra,
      },
    });
    return id;
  };

  const open = await createCustomer(
    E2E_FULLSTACK_DELETE_OPEN_FIRST,
    E2E_FULLSTACK_DELETE_OPEN_LAST,
  );
  const openRequestId = await createRequest(open.id, { status: 'PREPARING' });
  await prisma.signatureRequestEvent.create({
    data: {
      tenant_id: tenantId,
      signature_request_id: openRequestId,
      type: 'CREATED',
      to_status: 'PREPARING',
      observation_key: `created-${openRequestId}`,
    },
  });
  const proof = await createCustomer(
    E2E_FULLSTACK_DELETE_PROOF_FIRST,
    E2E_FULLSTACK_DELETE_PROOF_LAST,
  );
  await createRequest(proof.id, { status: 'SIGNED', signed_at: new Date() });
  return { openCustomerId: open.id, proofCustomerId: proof.id };
}
