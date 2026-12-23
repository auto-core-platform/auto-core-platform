import { escapeHtml as escape } from '../common/pdf/pdf-layout.js';
import {
  buildWorkshopCheckInProtocolHtml,
  type WorkshopCheckInProtocolDocument,
} from './workshop-check-in-protocol.layout.js';
import {
  buildWorkshopPdfFixtureCheckInSnapshot,
  CHECK_IN_PHOTO_DATA_URL,
  CHECK_IN_SIGNATURE_DATA_URL,
} from './workshop-pdf.fixture.js';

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

  it('WHEN damages have photos THEN each photo and the signature are printed once', () => {
    const snapshot = buildWorkshopPdfFixtureCheckInSnapshot();
    const unattachedUrl = 'data:image/jpeg;base64,dW5hdHRhY2hlZA==';
    snapshot.media.push({ ...snapshot.media[0], id: 'photo-2' });

    const html = buildWorkshopCheckInProtocolHtml(
      protocolDocument({
        snapshot,
        embedded: {
          photoDataUrls: {
            'photo-1': CHECK_IN_PHOTO_DATA_URL,
            'photo-2': unattachedUrl,
          },
          signatureDataUrl: CHECK_IN_SIGNATURE_DATA_URL,
        },
      }),
      escape,
    );

    expect(html).toContain('Light scratch');
    for (const url of [
      CHECK_IN_PHOTO_DATA_URL,
      unattachedUrl,
      CHECK_IN_SIGNATURE_DATA_URL,
    ]) {
      expect(html.split(url)).toHaveLength(2);
    }
  });

  it('WHEN the company is known THEN its name and address head the document', () => {
    const { facts } = protocolDocument();
    const html = buildWorkshopCheckInProtocolHtml(
      protocolDocument({
        facts: {
          ...facts,
          company: {
            name: 'Werkstatt Nord GmbH',
            address_street: 'Gasse 2',
            address_zip: '1020',
            address_city: 'Wien',
            phone: null,
            email: 'werkstatt@example.com',
          },
        },
      }),
      escape,
    );

    for (const expected of [
      'Werkstatt Nord GmbH',
      'Gasse 2',
      '1020 Wien',
      'werkstatt@example.com',
    ]) {
      expect(html).toContain(expected);
    }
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
