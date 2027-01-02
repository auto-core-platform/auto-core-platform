import { describe, expect, it } from 'vitest';
import type { SignatureRequest } from '@prisma/client';
import { buildEstimateSignatureFolder } from './workshop-estimate-signature-payload.js';

const REQUEST = {
  id: '11111111-1111-4111-8111-111111111111',
  tenant_id: '22222222-2222-4222-8222-222222222222',
  kind: 'WORKSHOP_ESTIMATE',
  recipient_email: null,
} as SignatureRequest;

function snapshot(customer: Record<string, unknown>) {
  return {
    document: {
      title: 'Kostenvoranschlag',
      version: 3,
      // 23:30 UTC on 30 November is 00:30 on 1 December in Vienna.
      issued_at: '2026-11-30T23:30:00Z',
    },
    seller: {
      name: 'Werkstatt Muster GmbH',
      address_street: 'Hauptstraße 1',
      address_zip: '1010',
      address_city: 'Wien',
    },
    customer,
    order: { order_number: 'WO-1' },
  };
}

const build = (customer: Record<string, unknown>, request = REQUEST) =>
  buildEstimateSignatureFolder({
    request,
    snapshot: snapshot(customer),
    estimateNumber: 'KV-2026-0005',
    pdf: Buffer.from('%PDF-1.4 x'),
  });

describe('buildEstimateSignatureFolder (AUT-2733)', () => {
  it('builds one customer party, one document and a referenceId with the version', () => {
    const folder = build({ first_name: 'Erika', last_name: 'Musterfrau' });

    expect(folder.referenceId).toBe('KV-2026-0005-v3');
    expect(folder.signatoryParties).toEqual([
      { id: 'customer', name: 'Erika Musterfrau' },
    ]);
    expect(folder.documents).toHaveLength(1);
    expect(folder.documents[0].file.toString()).toContain('%PDF');
    expect(folder.date).toBe('2026-12-01');
    expect(folder.signingLocation).toBe('Wien');
    expect(folder.initiator).toEqual({
      name: 'Werkstatt Muster GmbH',
      address: 'Hauptstraße 1, 1010 Wien',
    });
  });

  it('uses the company as party and the person as signee for a business customer', () => {
    const folder = build({
      first_name: 'Erika',
      last_name: 'Musterfrau',
      company_name: 'Muster KG',
    });

    expect(folder.signatoryParties[0]).toMatchObject({
      name: 'Muster KG',
      signee: { name: 'Erika Musterfrau' },
    });
  });

  it('keeps names and addresses out of the attributes', () => {
    const folder = build(
      { first_name: 'Erika', last_name: 'Musterfrau' },
      { ...REQUEST, recipient_email: 'erika@example.at' },
    );

    const attributes = JSON.stringify(folder.attributes);
    expect(attributes).not.toContain('Erika');
    expect(attributes).not.toContain('erika@example.at');
    expect(folder.attributes?.map((a) => a.key)).toEqual([
      'acpRequestId',
      'acpKind',
      'acpTenant',
      'estimateNumber',
      'workshopOrderNumber',
    ]);
    expect(folder.signatoryParties[0].email).toBe('erika@example.at');
  });
});
