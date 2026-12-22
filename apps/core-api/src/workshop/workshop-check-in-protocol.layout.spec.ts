import { escapeHtml as escape } from '../common/pdf/pdf-layout.js';
import {
  buildWorkshopCheckInProtocolHtml,
  type WorkshopCheckInProtocolDocument,
} from './workshop-check-in-protocol.layout.js';

function protocolDocument(
  overrides: Partial<WorkshopCheckInProtocolDocument> = {},
): WorkshopCheckInProtocolDocument {
  return {
    orderNumber: 'WO-1',
    documentLocale: 'de',
    commitmentsRecorded: true,
    embedded: { photoDataUrls: {}, signatureDataUrl: 'data:image/png;base64,' },
    facts: {
      time_zone: 'Europe/Vienna',
      company: null,
      customer: null,
      vehicle: {
        make: 'Skoda',
        model: 'Octavia',
        year: 2020,
        plate: null,
        vin: null,
      },
      customer_request: 'Bremsen <quietschen>',
      pickup_promised_at: null,
      callback_phone: '+43 1 234',
      approval_limit_cents: null,
      loaner: null,
    },
    snapshot: {
      condition: {
        schema_version: 1,
        tyre_season: 'WINTER',
        exterior_notes: '',
        interior_notes: '',
      },
      damage_markers: [],
      photos: [],
      media: [],
      checklist: [
        { id: 'i1', label_snapshot: 'Prüfpunkt', passed: true, notes: null },
      ],
      items_left: '',
      key_count: 2,
      warning_lights: [],
      odometer: 125010,
      fuel_level: 50,
      signature: {
        signed_by_name: 'pilot customer',
        signed_at: '2026-10-17T12:00:00.000Z',
        acknowledgement_text: 'Bestätigt.',
      },
    } as unknown as WorkshopCheckInProtocolDocument['snapshot'],
    ...overrides,
  };
}

describe('check-in protocol layout (AUT-3907)', () => {
  it('WHEN commitments were frozen THEN request and commitments are printed, escaped', () => {
    const html = buildWorkshopCheckInProtocolHtml(protocolDocument(), escape);

    expect(html).toContain('Bremsen &lt;quietschen&gt;');
    expect(html).toContain('+43 1 234');
    expect(html).not.toContain('INTERNES DOKUMENT');
    expect(html).not.toContain('Prüfpunkt');
  });

  it('WHEN the check-in predates the frozen commitments THEN neither section is printed', () => {
    const html = buildWorkshopCheckInProtocolHtml(
      protocolDocument({ commitmentsRecorded: false }),
      escape,
    );

    expect(html).not.toContain('quietschen');
    expect(html).not.toContain('+43 1 234');
    expect(html).toContain('pilot customer');
  });

  it('WHEN the customer language is English THEN the document is English', () => {
    const html = buildWorkshopCheckInProtocolHtml(
      protocolDocument({ documentLocale: 'en' }),
      escape,
    );

    expect(html).toContain('<html lang="en">');
    expect(html).not.toContain('Annahmeprotokoll');
  });
});
